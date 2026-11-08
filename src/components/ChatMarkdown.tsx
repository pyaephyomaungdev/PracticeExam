import React from 'react';
import { MathText } from './MathText';
import { CopyButton } from './CopyButton';
import { ScrollArea } from '@/components/ui/scroll-area';
import { parseChatVisuals, splitByVisualMarkers, type ChatVisual } from '../lib/chatVisuals';
import { parseInlineSpans, parseMarkdownBlocks, type InlineSpan } from '../lib/chatMarkdown';

/**
 * Renders tutor chat Markdown.
 *
 * Everything is drawn with React elements — never `dangerouslySetInnerHTML` — so a model reply
 * cannot inject markup. Math spans are handed to `MathText`, which runs its own KaTeX pass.
 */

const Inline: React.FC<{ text: string }> = React.memo(({ text }) => {
  const spans = parseInlineSpans(text);
  return (
    <>
      {spans.map((span: InlineSpan, i) => {
        switch (span.kind) {
          case 'bold':
            return (
              <strong key={i} className="font-bold text-ink">
                <MathText text={span.text} preserveLang />
              </strong>
            );
          case 'italic':
            return (
              <em key={i}>
                <MathText text={span.text} preserveLang />
              </em>
            );
          case 'code':
            return (
              <code
                key={i}
                className="font-mono-code text-[0.92em] px-1 py-0.5 bg-booklet border border-hairline text-magenta-deep"
              >
                {span.text}
              </code>
            );
          case 'link':
            return (
              <a
                key={i}
                href={span.href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-magenta underline underline-offset-2 [overflow-wrap:anywhere]"
              >
                {span.text}
              </a>
            );
          default:
            return (
              <React.Fragment key={i}>
                <MathText text={span.text} preserveLang />
              </React.Fragment>
            );
        }
      })}
    </>
  );
});

const ChatMarkdownComponent: React.FC<{
  text: string;
  className?: string;
  compact?: boolean;
  /** Renders `pe:` visual blocks (playground, diagram, flashcards) inline. */
  renderVisual?: (visual: ChatVisual) => React.ReactNode;
  /**
   * animate-text `soft-blur-in`: each Markdown block fades up out of a soft blur the first
   * time it mounts. Used for tutor replies only — the blocks are appended as the reply
   * streams, so a paragraph animates once and never re-runs on the next token.
   */
  animateBlocks?: boolean;
  /** Shows a blinking caret after the final block while the reply is still arriving. */
  streaming?: boolean;
}> = ({
  text,
  className = '',
  compact = false,
  renderVisual,
  animateBlocks = false,
  streaming = false
}) => {
  // Visual fences are pulled out first: they are structured data, not Markdown, and must not be
  // parsed as a code block.
  const { text: plainText, visuals } = parseChatVisuals(text);
  // Without a renderer, the parsed blocks cannot be drawn — and the stripped text would leave a
  // literal `[[VISUAL:0]]` marker on screen. Fall back to the original Markdown so an unrendered
  // visual stays readable as one code block instead of vanishing.
  const segments = renderVisual
    ? splitByVisualMarkers(plainText)
    : [{ type: 'text' as const, value: text }];

  return (
    <div className={`${compact ? 'space-y-1.5' : 'space-y-2'} ${className}`}>
      {segments.map((segment, segIndex) => {
        if (segment.type === 'visual') {
          const visual = visuals[segment.index];
          if (!visual || !renderVisual) return null;
          return <React.Fragment key={`v-${segIndex}`}>{renderVisual(visual)}</React.Fragment>;
        }
        return (
          <MarkdownBlocks
            key={`t-${segIndex}`}
            text={segment.value}
            compact={compact}
            animateBlocks={animateBlocks}
            /* The caret belongs after the last thing rendered, so only the final segment
               carries it — and only while text is still arriving. */
            streaming={streaming && segIndex === segments.length - 1}
          />
        );
      })}
    </div>
  );
};

export const ChatMarkdown = React.memo(ChatMarkdownComponent);

const MarkdownBlocks: React.FC<{
  text: string;
  compact: boolean;
  animateBlocks: boolean;
  streaming: boolean;
}> = React.memo(({ text, compact, animateBlocks, streaming }) => {
  const blocks = parseMarkdownBlocks(text);

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {blocks.map((block, i) => {
        const isLastBlock = i === blocks.length - 1;
        // animate-text `soft-blur-in`: the block mounts once, so streaming appends to the
        // same element and the reveal never replays mid-answer.
        const entryClass = animateBlocks ? 'chat-block-in' : '';
        const caret =
          streaming && isLastBlock ? <span className="chat-caret" aria-hidden="true" /> : null;

        switch (block.kind) {
          case 'heading': {
            const size = compact
              ? 'text-xs'
              : block.level === 1
                ? 'text-base'
                : block.level === 2
                  ? 'text-sm'
                  : 'text-xs';
            return (
              <div
                key={i}
                className={`font-serif-exam font-bold text-ink ${size} ${
                  block.level <= 2 && !compact ? 'pt-1' : ''
                } ${entryClass}`}
              >
                <Inline text={block.text} />
                {caret}
              </div>
            );
          }
          case 'list':
            return block.ordered ? (
              <ol
                key={i}
                className={`pl-5 list-decimal space-y-1 marker:text-magenta marker:font-bold ${entryClass}`}
              >
                {block.items.map((item, j) => (
                  <li key={j} className="leading-relaxed break-words">
                    <Inline text={item} />
                    {caret && j === block.items.length - 1 ? caret : null}
                  </li>
                ))}
              </ol>
            ) : (
              <ul key={i} className={`pl-4 list-disc space-y-1 marker:text-magenta ${entryClass}`}>
                {block.items.map((item, j) => (
                  <li key={j} className="leading-relaxed break-words">
                    <Inline text={item} />
                    {caret && j === block.items.length - 1 ? caret : null}
                  </li>
                ))}
              </ul>
            );
          case 'code':
            return (
              <div key={i} className={`border border-ink shadow-tack bg-booklet ${entryClass}`}>
                <div className="flex items-center justify-between px-2.5 py-1 bg-panel border-b border-ink">
                  <span className="font-mono-code text-xs font-bold text-ink uppercase">
                    {block.language || 'code'}
                  </span>
                  <CopyButton text={block.code} label="Copy" title="Copy this code" />
                </div>
                {/* The code scrolls inside its own box, so a long line never widens the reply
                    (or the page) on a 360 px phone. */}
                <ScrollArea
                  className="w-full"
                  viewportProps={{
                    tabIndex: 0,
                    role: 'region',
                    'aria-label': 'Code (scrolls sideways)'
                  }}
                >
                  <pre className="p-2.5 font-mono-code text-xs leading-relaxed">
                    <code>{block.code}</code>
                  </pre>
                </ScrollArea>
                {caret}
              </div>
            );
          case 'table':
            return (
              // The table scrolls inside its own box, like a code block, so a wide comparison
              // never widens the reply (or the page) on a phone. Cells wrap, but never below
              // 7rem, so a five-column table scrolls sideways instead of turning into a column of
              // single words.
              <div key={i} className={`border border-ink shadow-tack bg-white ${entryClass}`}>
                <ScrollArea
                  className="w-full"
                  viewportProps={{
                    tabIndex: 0,
                    role: 'region',
                    'aria-label': 'Table (scrolls sideways)'
                  }}
                >
                  <table className="w-full border-collapse text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="bg-booklet">
                        {block.header.map((cell, c) => (
                          <th
                            key={c}
                            scope="col"
                            style={{ textAlign: block.align[c] ?? undefined }}
                            className="min-w-[7rem] px-2.5 py-1.5 align-bottom font-bold text-ink border-b-2 border-ink break-words"
                          >
                            <Inline text={cell} />
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {block.rows.map((row, r) => (
                        <tr key={r} className="border-t border-hairline">
                          {row.map((cell, c) => (
                            <td
                              key={c}
                              style={{ textAlign: block.align[c] ?? undefined }}
                              className="min-w-[7rem] px-2.5 py-1.5 align-top leading-relaxed break-words"
                            >
                              <Inline text={cell} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ScrollArea>
                {caret}
              </div>
            );
          case 'quote':
            return (
              <blockquote
                key={i}
                className={`border-l-2 border-magenta pl-2.5 py-0.5 text-pencil italic ${entryClass}`}
              >
                <Inline text={block.text} />
                {caret}
              </blockquote>
            );
          case 'rule':
            return (
              <div key={i} className={entryClass}>
                <hr className="border-panel" />
                {caret}
              </div>
            );
          default:
            return (
              // Prose measure cap: tutor replies run long, and full-bubble-width lines
              // (~95+ chars) lose the eye between lines. Artifacts (cards/tables) are
              // NOT capped — only paragraphs.
              <p
                key={i}
                className={`leading-relaxed whitespace-pre-line break-words max-w-[62ch] ${entryClass}`}
              >
                <Inline text={block.text} />
                {caret}
              </p>
            );
        }
      })}
    </div>
  );
});
