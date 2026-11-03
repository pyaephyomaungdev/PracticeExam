import React, { useMemo, useState } from 'react';
import { Code2, ExternalLink, Play } from 'lucide-react';

/**
 * Renderers for the two "bring your own interface" artifacts:
 *
 *  - pe:html   — a complete HTML document written by the tutor. It runs in a sandboxed iframe
 *                (opaque origin) whose source carries a Content-Security-Policy that blocks all
 *                network access: inline CSS/JS stay fully interactive, but the artifact can
 *                never phone home, exfiltrate, or load remote payloads.
 *  - pe:embed  — a trusted external interactive (H5P.com app, GeoGebra applet, YouTube lesson)
 *                shown in its own sandboxed iframe.
 *
 * Both are ChatGPT-canvas-style artifacts: small inline card in the chat, full render in the
 * artifact preview pane.
 */

const ARTIFACT_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:;";

/**
 * Prepends the CSP <meta> to the artifact document. If the model omitted <head>, one is
 * created — without the meta the browser would allow the document's scripts to fetch.
 */
export function withArtifactCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${ARTIFACT_CSP}">`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (head) => `${head}\n${meta}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html[^>]*>/i, (htmlTag) => `${htmlTag}\n<head>${meta}</head>`);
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
    <div className="border-2 border-ink shadow-[3px_3px_0px_#18181B] bg-sheet overflow-hidden">
      <div className="px-3 py-2 bg-ink text-booklet flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono-code text-xs font-bold uppercase tracking-wide truncate">
          {title}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {allowCodeView && (
            <button
              type="button"
              onClick={() => setShowCode((v) => !v)}
              className="px-2 py-0.5 bg-pencil hover:bg-muted font-mono-code text-caption font-bold text-sheet inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              {showCode ? <Play className="w-3 h-3" /> : <Code2 className="w-3 h-3" />}
              {showCode ? 'Preview' : 'Code'}
            </button>
          )}
        </div>
      </div>

      {showCode ? (
        <pre className="p-3 overflow-auto text-caption leading-snug font-mono-code text-pencil bg-booklet max-h-[420px]">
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
  <div className="border-2 border-ink shadow-[3px_3px_0px_#18181B] bg-sheet overflow-hidden">
    <div className="px-3 py-2 bg-ink text-booklet flex items-center justify-between gap-2">
      <span className="font-mono-code text-xs font-bold uppercase tracking-wide truncate">
        {title}
      </span>
      <a
        href={url}
        target="_blank"
        rel="noreferrer noopener"
        title="Open in a new tab"
        className="shrink-0 p-1 hover:bg-pencil text-booklet cursor-pointer"
      >
        <ExternalLink className="w-3.5 h-3.5" />
      </a>
    </div>
    <iframe
      title={title}
      src={url}
      sandbox="allow-scripts allow-presentation"
      referrerPolicy="no-referrer"
      style={{ height, width: '100%', border: '0', background: 'var(--surface-sheet)' }}
      loading="lazy"
    />
  </div>
);
