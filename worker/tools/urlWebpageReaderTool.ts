import { stripHtmlTags } from './types';
import { assertPublicHttpUrl, HttpError } from './guards';

function extractYouTubeIdsFromHtml(rawHtml: string): string[] {
  const ids = new Set<string>();
  const regex =
    /(?:youtube(?:-nocookie)?\.com\/(?:[^/\n\s]+\/\S+\/|(?:v|e(?:mbed)?|shorts|live)\/|\S*?[?&]v=)|youtu\.be\/)([a-zA-Z0-9_-]{11})/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(rawHtml)) !== null) {
    if (match[1]) ids.add(match[1]);
  }
  return Array.from(ids);
}

const MAX_REDIRECTS = 4;
const FETCH_TIMEOUT_MS = 7000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const ALLOWED_CONTENT_TYPES = [
  'text/html',
  'application/xhtml+xml',
  'text/plain',
  'text/markdown'
];

async function readBodyCapped(resp: Response, maxBytes: number): Promise<string> {
  const contentType = resp.headers.get('content-type') || '';
  const charset = contentType.match(/charset="?([\w-]+)"?/i)?.[1] || 'utf-8';
  let decoder = new TextDecoder('utf-8');
  try {
    decoder = new TextDecoder(charset);
  } catch {
    // Unknown charset label: keep UTF-8
  }

  if (!resp.body) return '';
  const reader = resp.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      chunks.push(value.length > remaining ? value.subarray(0, remaining) : value);
      total += Math.min(value.length, remaining);
    }
  } finally {
    // Stop the download; any bytes beyond the cap are never buffered.
    await reader.cancel().catch(() => {});
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return decoder.decode(merged);
}

export async function runUrlWebpageReaderTool(targetUrl: string) {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL((targetUrl || '').trim());
  } catch {
    throw new HttpError(400, 'Please enter a valid http:// or https:// webpage URL.');
  }
  assertPublicHttpUrl(parsedUrl);

  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let resp: Response;
  let rawHtml: string;
  let currentUrl = parsedUrl;

  try {
    for (let hop = 0; ; hop++) {
      resp = await fetch(currentUrl.toString(), {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8'
        },
        redirect: 'manual',
        signal
      });

      if (resp.status < 300 || resp.status >= 400) break;

      const location = resp.headers.get('location');
      await resp.body?.cancel().catch(() => {});
      if (!location) {
        throw new HttpError(502, `The webpage redirected (${resp.status}) without a destination.`);
      }
      if (hop >= MAX_REDIRECTS) {
        throw new HttpError(400, 'The webpage redirected too many times.');
      }
      let next: URL;
      try {
        next = new URL(location, currentUrl);
      } catch {
        throw new HttpError(502, 'The webpage redirected to an invalid URL.');
      }
      assertPublicHttpUrl(next);
      currentUrl = next;
    }

    if (!resp.ok) {
      await resp.body?.cancel().catch(() => {});
      throw new Error(`Failed to fetch webpage (${resp.status} ${resp.statusText}).`);
    }

    const contentType = (resp.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
      await resp.body?.cancel().catch(() => {});
      throw new HttpError(
        415,
        `Unsupported content type${contentType ? ` (${contentType})` : ''}. Only HTML or plain-text webpages can be read.`
      );
    }

    parsedUrl = currentUrl;
    rawHtml = await readBodyCapped(resp, MAX_BODY_BYTES);
  } catch (err) {
    if (signal.aborted && !(err instanceof HttpError)) {
      throw new HttpError(504, 'The webpage took too long to respond (7s limit).');
    }
    throw err;
  }
  const youtubeVideoIds = extractYouTubeIdsFromHtml(rawHtml);

  const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const pageTitle = titleMatch ? stripHtmlTags(titleMatch[1]) : parsedUrl.hostname + parsedUrl.pathname;

  // Remove script, style, svg, nav, footer, header blocks
  const cleanedHtml = rawHtml
    .replace(/<(script|style|noscript|svg|nav|footer|header|form)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(h1|h2|h3|h4|p|li|tr|div|section|article|br)[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();

  const finalContent = `# ${pageTitle} (${parsedUrl.toString()})\n\n${cleanedHtml.slice(0, 28000)}`;

  return {
    url: parsedUrl.toString(),
    title: pageTitle,
    extractedText: finalContent,
    charCount: finalContent.length,
    youtubeVideoIds
  };
}
