import { stripHtmlTags } from './types';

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

export async function runUrlWebpageReaderTool(targetUrl: string) {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(targetUrl.trim());
  } catch {
    throw new Error('Please enter a valid http:// or https:// webpage URL.');
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS educational URLs are supported.');
  }

  const resp = await fetch(parsedUrl.toString(), {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8'
    },
    signal: AbortSignal.timeout(7000)
  });

  if (!resp.ok) {
    throw new Error(`Failed to fetch webpage (${resp.status} ${resp.statusText}).`);
  }

  const rawHtml = await resp.text();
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
