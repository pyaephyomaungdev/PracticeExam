import { useState, type Dispatch, type SetStateAction } from 'react';
import {
  extractYouTubePlaylistUrls,
  extractYouTubeVideoIds,
  readWebpageUrl,
  resolveYouTubePlaylist,
  type ParsedSourceMaterial
} from '../tools/documentIngestor';
import { safeFetchJson } from '../lib/utils';
import { plainNetworkError } from '../lib/generatorStudioHelpers';

/**
 * YouTube transcript + webpage-reader ingestion cluster, extracted from GeneratorStudioView
 * (DEBT-04 decomposition). Since the move: failed transcriptions are reported instead of
 * vanishing, and the auto-title never overwrites a title typed mid-request.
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
  /** Webpage reader back-fills the bank title when it is still empty (functional update). */
  setBankTitle: Dispatch<SetStateAction<string>>;
  /**
   * One-line error notice owned by the parent. The studio shows it inside the link section,
   * next to the inputs it is about.
   */
  setErrorMsg: Dispatch<SetStateAction<string | null>>;
  /** Transcripts carried over from an earlier studio screen in this tab (never stored). */
  initialTranscripts?: YouTubeTranscript[];
}

export function useYouTubeTranscripts({
  pastedText,
  setParsedFiles,
  setBankTitle,
  setErrorMsg,
  initialTranscripts
}: UseYouTubeTranscriptsParams) {
  const [youtubeTranscripts, setYoutubeTranscripts] = useState<YouTubeTranscript[]>(
    () => initialTranscripts ?? []
  );
  const [youtubeUrlInput, setYoutubeUrlInput] = useState<string>('');
  const [isTranscribingYt, setIsTranscribingYt] = useState<boolean>(false);
  const [ytProgress, setYtProgress] = useState<{ done: number; total: number } | null>(null);
  const [expandedYtIds, setExpandedYtIds] = useState<Record<string, boolean>>({});

  /**
   * Transcribes the queue and resolves to how many videos were added. Failures are reported in
   * the shared notice: Promise.allSettled never rejects, so the catch below never ran and
   * private or caption-less videos vanished without a word.
   */
  const transcribeYouTubeVideoIds = async (
    videoInputs: string[],
    detectedFromLabel?: string
  ): Promise<number> => {
    const existingIds = new Set(youtubeTranscripts.map((y) => y.videoId));
    const uniqueQueue = Array.from(new Set(videoInputs)).filter((v) => !existingIds.has(v));
    if (uniqueQueue.length === 0) return 0;

    setIsTranscribingYt(true);
    setYtProgress({ done: 0, total: uniqueQueue.length });
    let addedCount = 0;
    const failureReasons: string[] = [];
    try {
      const concurrency = 4;
      let completedCount = 0;

      for (let i = 0; i < uniqueQueue.length; i += concurrency) {
        const batch = uniqueQueue.slice(i, i + concurrency);
        const results = await Promise.allSettled(
          batch.map(async (videoInput) => {
            const { ok, data, error } = await safeFetchJson<any>('/api/youtube-transcript', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ videoInput })
            });
            completedCount += 1;
            setYtProgress({ done: completedCount, total: uniqueQueue.length });
            if (!ok) {
              throw new Error(
                plainNetworkError(error) || `Failed to transcribe YouTube video (${videoInput}).`
              );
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
        for (const result of results) {
          if (result.status === 'fulfilled') {
            addedCount += 1;
          } else {
            const reason = result.reason;
            failureReasons.push(
              reason instanceof Error && reason.message ? reason.message : 'unknown error'
            );
          }
        }
      }
      if (failureReasons.length > 0) {
        setErrorMsg(
          `Couldn't transcribe ${failureReasons.length} of ${uniqueQueue.length} video${
            uniqueQueue.length === 1 ? '' : 's'
          }: ${failureReasons[0]}${failureReasons.length > 1 ? ' (and others)' : ''}. Private videos and videos without captions cannot be transcribed.`
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? plainNetworkError(err.message)
          : 'Failed to transcribe YouTube lecture video.'
      );
    } finally {
      setIsTranscribingYt(false);
      setYtProgress(null);
    }
    return addedCount;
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
        setErrorMsg(
          err instanceof Error
            ? plainNetworkError(err.message)
            : 'Failed to resolve YouTube playlist.'
        );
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

    const added = await transcribeYouTubeVideoIds(
      targets,
      playlistUrls.length > 0 ? 'YouTube Lecture Playlist' : 'Direct YouTube Link'
    );
    // Keep the pasted links when nothing came through, so the student can fix and retry
    // instead of retyping them.
    if (added > 0) setYoutubeUrlInput('');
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
      if (res.title) {
        // Latest value, not the one captured when the request started: a title typed while
        // the page was being read must survive.
        const autoTitle = `${res.title} — Final Exam Bank`;
        setBankTitle((prev) => (prev.trim() ? prev : autoTitle));
      }
      setWebpageUrlInput('');
      if (res.youtubeVideoIds && res.youtubeVideoIds.length > 0) {
        await transcribeYouTubeVideoIds(res.youtubeVideoIds, res.title);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? plainNetworkError(err.message) || 'Failed to extract content from webpage URL.'
          : 'Failed to extract content from webpage URL.'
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
