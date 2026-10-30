import { stripHtmlTags, type YouTubeTranscriptSegment } from './types';

export function extractSingleYouTubeId(input: string): string | null {
  const clean = (input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(clean)) return clean;
  const match = clean.match(
    /(?:youtube(?:-nocookie)?\.com\/(?:[^/\n\s]+\/\S+\/|(?:v|e(?:mbed)?|shorts|live)\/|\S*?[?&]v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i
  );
  return match?.[1] || null;
}

export function extractYouTubePlaylistId(input: string): string | null {
  const clean = (input || '').trim();
  const match = clean.match(/[?&]list=([a-zA-Z0-9_-]{10,})/i);
  return match?.[1] || null;
}

export async function runYouTubePlaylistTool(playlistInput: string) {
  const listId = extractYouTubePlaylistId(playlistInput);
  if (!listId) {
    throw new Error('Invalid YouTube Playlist URL.');
  }

  const playlistUrl = `https://www.youtube.com/playlist?list=${listId}`;
  const html = await fetch(playlistUrl, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept-Language': 'en-US,en;q=0.9'
    },
    signal: AbortSignal.timeout(7000)
  })
    .then((r) => (r.ok ? r.text() : ''))
    .catch(() => '');

  const videoIds = new Set<string>();
  const regex = /"playlistVideoRenderer":\{"videoId":"([a-zA-Z0-9_-]{11})"/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    if (match[1]) {
      videoIds.add(match[1]);
    }
    if (videoIds.size >= 25) break;
  }

  // Fallback if playlistVideoRenderer wasn't matched (e.g. watch page with list param)
  if (videoIds.size === 0) {
    const fallbackRegex = /"videoId":"([a-zA-Z0-9_-]{11})"/g;
    while ((match = fallbackRegex.exec(html)) !== null) {
      if (match[1]) {
        videoIds.add(match[1]);
      }
      if (videoIds.size >= 20) break;
    }
  }

  const singleFromUrl = extractSingleYouTubeId(playlistInput);
  if (singleFromUrl) {
    videoIds.add(singleFromUrl);
  }

  const titleMatch = html.match(/<title>([\s\S]*?)<\/title>/i);
  const playlistTitle = titleMatch
    ? stripHtmlTags(titleMatch[1]).replace(/\s*-\s*YouTube$/i, '').trim()
    : `YouTube Playlist (${listId})`;

  return {
    playlistId: listId,
    playlistTitle,
    videoIds: Array.from(videoIds)
  };
}

function formatTimestamp(seconds: number): string {
  const totalSec = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export async function runYouTubeTranscribeTool(videoInput: string) {
  const videoId = extractSingleYouTubeId(videoInput || '');
  if (!videoId) {
    throw new Error('Invalid YouTube URL or Video ID.');
  }

  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;

  const [watchHtml, oembedData] = await Promise.all([
    fetch(watchUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9'
      },
      signal: AbortSignal.timeout(6000)
    })
      .then((r) => (r.ok ? r.text() : ''))
      .catch(() => ''),
    fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`, {
      signal: AbortSignal.timeout(4000)
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null) as Promise<{ title?: string; author_name?: string } | null>
  ]);

  const ctxMatch = watchHtml.match(
    /"INNERTUBE_CONTEXT":(\{.*?\}),"INNERTUBE_CONTEXT_CLIENT_NAME"/
  );
  let visitorData = '';
  if (ctxMatch) {
    try {
      const parsedCtx = JSON.parse(ctxMatch[1]);
      visitorData = parsedCtx?.client?.visitorData || '';
    } catch {
      // Ignore parse error
    }
  }

  const playerResp = (await fetch(
    'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
        ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {})
      },
      body: JSON.stringify({
        context: {
          client: {
            clientName: 'ANDROID',
            clientVersion: '20.10.38',
            androidSdkVersion: 34,
            hl: 'en',
            gl: 'US',
            ...(visitorData ? { visitorData } : {})
          }
        },
        videoId
      }),
      signal: AbortSignal.timeout(6000)
    }
  )
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)) as any;

  const videoDetails = playerResp?.videoDetails || {};
  const title =
    videoDetails.title || oembedData?.title || `YouTube Lecture (${videoId})`;
  const author =
    videoDetails.author || oembedData?.author_name || 'YouTube Educator';
  const shortDescription = videoDetails.shortDescription || '';
  const lengthSeconds = Number(videoDetails.lengthSeconds || 0);

  const captionTracks: Array<{
    baseUrl: string;
    languageCode: string;
    name?: { simpleText?: string; runs?: Array<{ text?: string }> };
  }> =
    playerResp?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];

  const selectedTrack =
    captionTracks.find((t) => t.languageCode === 'en') ||
    captionTracks.find((t) => t.languageCode?.startsWith('en')) ||
    captionTracks[0];

  const rawSegments: Array<{ startSec: number; text: string }> = [];
  let languageLabel = 'English';

  if (selectedTrack?.baseUrl) {
    languageLabel =
      selectedTrack.name?.simpleText ||
      selectedTrack.name?.runs?.[0]?.text ||
      selectedTrack.languageCode ||
      'English';

    const xmlText = await fetch(selectedTrack.baseUrl, {
      headers: {
        'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip'
      },
      signal: AbortSignal.timeout(6000)
    })
      .then((r) => (r.ok ? r.text() : ''))
      .catch(() => '');

    const pRegex = /<p\s+t="(\d+)"(?:\s+d="\d+")?[^>]*>([\s\S]*?)<\/p>/gi;
    let match: RegExpExecArray | null;
    while ((match = pRegex.exec(xmlText)) !== null) {
      const startSec = Number(match[1]) / 1000;
      const text = stripHtmlTags(match[2]);
      if (text) {
        rawSegments.push({ startSec, text });
      }
    }

    if (rawSegments.length === 0) {
      const textRegex = /<text\s+start="([\d.]+)"[^>]*>([\s\S]*?)<\/text>/gi;
      while ((match = textRegex.exec(xmlText)) !== null) {
        const startSec = Number(match[1]);
        const text = stripHtmlTags(match[2]);
        if (text) {
          rawSegments.push({ startSec, text });
        }
      }
    }
  }

  const groupedSegments: YouTubeTranscriptSegment[] = [];
  if (rawSegments.length > 0) {
    let bucketStart = rawSegments[0].startSec;
    let bucketLines: string[] = [];

    for (const seg of rawSegments) {
      if (seg.startSec - bucketStart >= 25 && bucketLines.length > 0) {
        groupedSegments.push({
          startSec: Math.floor(bucketStart),
          timestamp: formatTimestamp(bucketStart),
          text: bucketLines.join(' ')
        });
        bucketStart = seg.startSec;
        bucketLines = [seg.text];
      } else {
        bucketLines.push(seg.text);
      }
    }
    if (bucketLines.length > 0) {
      groupedSegments.push({
        startSec: Math.floor(bucketStart),
        timestamp: formatTimestamp(bucketStart),
        text: bucketLines.join(' ')
      });
    }
  } else if (shortDescription) {
    groupedSegments.push({
      startSec: 0,
      timestamp: '00:00',
      text: `[Video Description & Lecture Summary]: ${shortDescription}`
    });
    languageLabel = 'Description Summary (Captions Disabled)';
  }

  const fullTranscript =
    groupedSegments.length > 0
      ? `[YouTube Lecture: "${title}" by ${author} (${watchUrl})]\n` +
        groupedSegments.map((s) => `[${s.timestamp}] ${s.text}`).join('\n')
      : `[YouTube Lecture: "${title}" by ${author} (${watchUrl})]\n${shortDescription}`;

  return {
    videoId,
    url: watchUrl,
    title,
    author,
    lengthSeconds,
    language: languageLabel,
    segmentCount: groupedSegments.length,
    segments: groupedSegments,
    fullTranscript,
    charCount: fullTranscript.length
  };
}
