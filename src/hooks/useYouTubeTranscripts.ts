import { useState, type Dispatch, type SetStateAction } from 'react';
import {
  extractYouTubePlaylistUrls,
  extractYouTubeVideoIds,
  readWebpageUrl,
  resolveYouTubePlaylist,
  type ParsedSourceMaterial
} from '../tools/documentIngestor';
import { safeFetchJson } from '../lib/utils';

/**
 * YouTube transcript + webpage-reader ingestion cluster, extracted verbatim from
 * GeneratorStudioView (DEBT-04 decomposition). Pure move — no behavior change.
 *
 * Owns the transcript list, the URL input, and the in-flight/progress flags. Exposes
 * `transcribeYouTubeVideoIds` (also called by the file-ingestion path for videos embedded in
 * uploaded files) and the three user-facing handlers. It writes `errorMsg` and (for the webpage
 * reader) `parsedFiles` / `bankTitle`, which still live in the parent and are passed in.
 */
export interface YouTubeTranscript {
  videoId: string;
  url: string;
  title: string;
  author: string;
  language: string;
  charCount: number;
  fullTranscript: string;
  segments: Array<{ startSec: number; timestamp: string; text: string }>;
  detectedFrom?: string;
}

interface UseYouTubeTranscriptsParams {
  /** Read by the "scan pasted notes" handler. */
  pastedText: string;
  /** Lifted in the parent because the compile runner + cost estimate also read it. */
  setParsedFiles: Dispatch<SetStateAction<ParsedSourceMaterial[]>>;
  /** Webpage reader back-fills the bank title when it is still empty. */
  bankTitle: string;
  setBankTitle: Dispatch<SetStateAction<string>>;
  /** Shared one-line error notice owned by the parent. */
  setErrorMsg: Dispatch<SetStateAction<string | null>>;
}

export function useYouTubeTranscripts({
  pastedText,
  setParsedFiles,
  bankTitle,
  setBankTitle,
  setErrorMsg
}: UseYouTubeTranscriptsParams) {
  const [youtubeTranscripts, setYoutubeTranscripts] = useState<YouTubeTranscript[]>([]);
  const [youtubeUrlInput, setYoutubeUrlInput] = useState<string>('');
  const [isTranscribingYt, setIsTranscribingYt] = useState<boolean>(false);
  const [ytProgress, setYtProgress] = useState<{ done: number; total: number } | null>(null);
  const [expandedYtIds, setExpandedYtIds] = useState<Record<string, boolean>>({});

  const transcribeYouTubeVideoIds = async (videoInputs: string[], detectedFromLabel?: string) => {
    const existingIds = new Set(youtubeTranscripts.map((y) => y.videoId));
    const uniqueQueue = Array.from(new Set(videoInputs)).filter((v) => !existingIds.has(v));
    if (uniqueQueue.length === 0) return;

    setIsTranscribingYt(true);
    setYtProgress({ done: 0, total: uniqueQueue.length });
    try {
      const concurrency = 4;
      let completedCount = 0;

      for (let i = 0; i < uniqueQueue.length; i += concurrency) {
        const batch = uniqueQueue.slice(i, i + concurrency);
        await Promise.allSettled(
          batch.map(async (videoInput) => {
            const { ok, data, error } = await safeFetchJson<any>('/api/youtube-transcript', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ videoInput })
            });
            completedCount += 1;
            setYtProgress({ done: completedCount, total: uniqueQueue.length });
            if (!ok) {
              throw new Error(error || `Failed to transcribe YouTube video (${videoInput}).`);
            }
            setYoutubeTranscripts((prev) => {
              if (prev.some((item) => item.videoId === data.videoId)) return prev;
              return [
                ...prev,
                {
                  videoId: data.videoId,
                  url: data.url,
                  title: data.title,
                  author: data.author,
                  language: data.language,
                  charCount: data.charCount || 0,
                  fullTranscript: data.fullTranscript || '',
                  segments: Array.isArray(data.segments) ? data.segments : [],
                  detectedFrom: detectedFromLabel
                }
              ];
            });
          })
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to transcribe YouTube lecture video.'
      );
    } finally {
      setIsTranscribingYt(false);
      setYtProgress(null);
    }
  };

  const handleAddYouTubeUrl = async () => {
    const raw = youtubeUrlInput.trim();
    if (!raw) return;
    setErrorMsg(null);

    // 1. Check if the input contains any YouTube Playlist URLs (?list=PL...)
    const playlistUrls = extractYouTubePlaylistUrls(raw);
    const collectedIds = new Set<string>(extractYouTubeVideoIds(raw));

    if (playlistUrls.length > 0) {
      setIsTranscribingYt(true);
      try {
        for (const plUrl of playlistUrls) {
          const plData = await resolveYouTubePlaylist(plUrl);
          for (const vid of plData.videoIds) {
            collectedIds.add(vid);
          }
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Failed to resolve YouTube playlist.');
      } finally {
        setIsTranscribingYt(false);
      }
    }

    const targets =
      collectedIds.size > 0
        ? Array.from(collectedIds)
        : raw
            .split(/[\s,;\n]+/)
            .map((s) => s.trim())
            .filter(Boolean);

    await transcribeYouTubeVideoIds(
      targets,
      playlistUrls.length > 0 ? 'YouTube Lecture Playlist' : 'Direct YouTube Link'
    );
    setYoutubeUrlInput('');
  };

  const handleScanPastedForYouTube = async () => {
    const ids = extractYouTubeVideoIds(pastedText);
    if (ids.length === 0) {
      setErrorMsg('No YouTube video links were found in the pasted notes.');
      return;
    }
    setErrorMsg(null);
    await transcribeYouTubeVideoIds(ids, 'Pasted Notes');
  };

  const [webpageUrlInput, setWebpageUrlInput] = useState<string>('');
  const [isReadingWebpage, setIsReadingWebpage] = useState<boolean>(false);

  const handleReadWebpageUrl = async () => {
    const rawUrl = webpageUrlInput.trim();
    if (!rawUrl) return;
    setErrorMsg(null);
    setIsReadingWebpage(true);
    try {
      const res = await readWebpageUrl(rawUrl);
      const item: ParsedSourceMaterial = {
        id: `web-${Date.now()}`,
        fileName: `${res.title} (${res.url})`,
        fileType: 'html',
        extractedText: res.extractedText,
        charCount: res.charCount,
        youtubeVideoIds: res.youtubeVideoIds
      };
      setParsedFiles((prev) => [...prev, item]);
      if (!bankTitle.trim() && res.title) {
        setBankTitle(`${res.title} — Final Exam Bank`);
      }
      setWebpageUrlInput('');
      if (res.youtubeVideoIds && res.youtubeVideoIds.length > 0) {
        await transcribeYouTubeVideoIds(res.youtubeVideoIds, res.title);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to extract content from webpage URL.'
      );
    } finally {
      setIsReadingWebpage(false);
    }
  };

  return {
    youtubeTranscripts,
    setYoutubeTranscripts,
    youtubeUrlInput,
    setYoutubeUrlInput,
    isTranscribingYt,
    setIsTranscribingYt,
    ytProgress,
    expandedYtIds,
    setExpandedYtIds,
    transcribeYouTubeVideoIds,
    handleAddYouTubeUrl,
    handleScanPastedForYouTube,
    webpageUrlInput,
    setWebpageUrlInput,
    isReadingWebpage,
    handleReadWebpageUrl
  };
}
