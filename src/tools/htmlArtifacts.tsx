import React, { useMemo, useState } from 'react';
import { Code2, ExternalLink, Play } from 'lucide-react';
import { scriptAttrs } from '../lib/lang';

/**
 * Renderers for the two "bring your own interface" artifacts:
 *
 *  - pe:html   — a complete HTML document written by the tutor. It runs in a sandboxed iframe
 *                (opaque origin) whose source carries a Content-Security-Policy that blocks
 *                fetch/XHR and remote scripts, styles, images, fonts and media, while inline
 *                CSS/JS stay interactive. CSP cannot stop the frame navigating itself, so this
 *                makes phoning home harder, not impossible.
 *  - pe:embed  — a trusted external interactive (H5P.com app, GeoGebra applet, YouTube lesson)
 *                shown in its own sandboxed iframe.
 *
 * Both are ChatGPT-canvas-style artifacts: small inline card in the chat, full render in the
 * artifact preview pane.
 */

const ARTIFACT_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:;";

// The tag name must end at whitespace or `>`: a bare `<head[^>]*>` also matches `<header>`,
// which put the meta inside <body>, where browsers ignore it.
const HEAD_TAG = /<head(?=[\s>])[^>]*>/i;
const HTML_TAG = /<html(?=[\s>])[^>]*>/i;

/**
 * Prepends the CSP <meta> to the artifact document. If the model omitted <head>, one is
 * created — without the meta the browser would allow the document's scripts to fetch.
 */
export function withArtifactCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_CSP}">`;
  if (HEAD_TAG.test(html)) {
    return html.replace(HEAD_TAG, (head) => `${head}\n${meta}`);
  }
  if (HTML_TAG.test(html)) {
    return html.replace(HTML_TAG, (htmlTag) => `${htmlTag}\n<head>${meta}</head>`);
  }
  return `<!DOCTYPE html><html><head>${meta}</head><body>${html}</body></html>`;
}

export const HtmlArtifactCard: React.FC<{
  title: string;
  html: string;
  /** Rendered height of the preview iframe; the preview pane passes a taller value. */
  height?: number;
  /** Hides the Code/Preview toggle (preview pane has no room for it). */
  allowCodeView?: boolean;
}> = ({ title, html, height = 340, allowCodeView = true }) => {
  const [showCode, setShowCode] = useState(false);
  const doc = useMemo(() => withArtifactCsp(html), [html]);

  return (
    <div className="border-2 border-ink shadow-tack-3 bg-sheet overflow-hidden">
      <div className="px-3 py-2 bg-ink text-booklet flex flex-wrap items-center justify-between gap-2">
        {/* Titles are often Myanmar: wrap instead of truncating. */}
        <span
          {...scriptAttrs(title)}
          className="min-w-0 break-words font-mono-code text-xs font-bold tracking-wide"
        >
          {title}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {allowCodeView && (
            <button
              type="button"
              onClick={() => setShowCode((v) => !v)}
              className="min-h-6 px-2 py-0.5 bg-pencil hover:bg-muted font-mono-code text-xs font-bold text-sheet inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              {showCode ? (
                <Play className="w-3 h-3" aria-hidden />
              ) : (
                <Code2 className="w-3 h-3" aria-hidden />
              )}
              {showCode ? 'Preview' : 'Code'}
            </button>
          )}
        </div>
      </div>

      {showCode ? (
        <pre className="p-3 overflow-auto text-xs leading-relaxed font-mono-code text-pencil bg-booklet max-h-[420px]">
          {html}
        </pre>
      ) : (
        <iframe
          title={title}
          srcDoc={doc}
          sandbox="allow-scripts"
          style={{ height, width: '100%', border: '0', background: 'var(--surface-sheet)' }}
          loading="lazy"
        />
      )}
    </div>
  );
};

export const EmbedArtifactCard: React.FC<{
  title: string;
  url: string;
  height?: number;
}> = ({ title, url, height = 380 }) => (
  <div className="border-2 border-ink shadow-tack-3 bg-sheet overflow-hidden">
    <div className="px-3 py-2 bg-ink text-booklet flex items-start justify-between gap-2">
      <span
        {...scriptAttrs(title)}
        className="min-w-0 break-words font-mono-code text-xs font-bold tracking-wide pt-1"
      >
        {title}
      </span>
      <a
        href={url}
        target="_blank"
        rel="noreferrer noopener"
        title="Open in a new tab"
        aria-label={`Open ${title || 'this page'} in a new tab`}
        className="shrink-0 min-h-6 min-w-6 inline-flex items-center justify-center p-1 hover:bg-pencil text-booklet cursor-pointer"
      >
        <ExternalLink className="w-3.5 h-3.5" aria-hidden />
      </a>
    </div>
    {/*
      isSafeEmbedUrl only admits cross-origin player hosts, so allow-same-origin gives the player
      its own origin, never ours. The players need it, and YouTube will not play without a referrer.
    */}
    <iframe
      title={title}
      src={url}
      sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
      referrerPolicy="strict-origin-when-cross-origin"
      allow="fullscreen; picture-in-picture; encrypted-media"
      style={{ height, width: '100%', border: '0', background: 'var(--surface-sheet)' }}
      loading="lazy"
    />
  </div>
);
