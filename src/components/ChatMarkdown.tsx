import React from 'react';
import { MathText } from './MathText';
import { CopyButton } from './CopyButton';
import { ScrollArea } from '@/components/ui/scroll-area';
import { parseChatVisuals, splitByVisualMarkers, type ChatVisual } from '../lib/chatVisuals';
import {
  parseInlineSpans,
  parseMarkdownBlocks,
  type InlineSpan
} from '../lib/chatMarkdown';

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
              <strong key={i} className="font-bold text-[#18181B]">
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
                className="font-mono-code text-[0.92em] px-1 py-0.5 bg-[#F4F4F6] border border-[#D4D4D8] text-[#9D174D]"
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
                className="text-[#BE185D] underline underline-offset-2"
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
}> = ({ text, className = '', compact = false, renderVisual }) => {
  // Visual fences are pulled out first: they are structured data, not Markdown, and must not be
  // parsed as a code block.
  const { text: plainText, visuals } = parseChatVisuals(text);
  const segments = renderVisual
    ? splitByVisualMarkers(plainText)
    : [{ type: 'text' as const, value: parseMarkdownBlocks(plainText) && plainText }];

  return (
    <div className={`${compact ? 'space-y-1.5' : 'space-y-2'} ${className}`}>
      {segments.map((segment, segIndex) => {
        if (segment.type === 'visual') {
          const visual = visuals[segment.index];
          if (!visual || !renderVisual) return null;
          return <React.Fragment key={`v-${segIndex}`}>{renderVisual(visual)}</React.Fragment>;
        }
        return <MarkdownBlocks key={`t-${segIndex}`} text={segment.value} compact={compact} />;
      })}
    </div>
  );
};

export const ChatMarkdown = React.memo(ChatMarkdownComponent);

const MarkdownBlocks: React.FC<{ text: string; compact: boolean }> = React.memo(({ text, compact }) => {
  const blocks = parseMarkdownBlocks(text);

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      {blocks.map((block, i) => {
        switch (block.kind) {
          case 'heading': {
            const size = compact
              ? 'text-xs'
              : block.level === 1
                ? 'text-[15px]'
                : block.level === 2
                  ? 'text-sm'
                  : 'text-xs';
            return (
              <div
                key={i}
                className={`font-serif-exam font-bold text-[#18181B] ${size} ${
                  block.level <= 2 && !compact ? 'pt-1' : ''
                }`}
              >
                <Inline text={block.text} />
              </div>
            );
          }
          case 'list':
            return block.ordered ? (
              <ol key={i} className="pl-5 list-decimal space-y-1 marker:text-[#BE185D] marker:font-bold">
                {block.items.map((item, j) => (
                  <li key={j} className="leading-relaxed">
                    <Inline text={item} />
                  </li>
                ))}
              </ol>
            ) : (
              <ul key={i} className="pl-4 list-disc space-y-1 marker:text-[#BE185D]">
                {block.items.map((item, j) => (
                  <li key={j} className="leading-relaxed">
                    <Inline text={item} />
                  </li>
                ))}
              </ul>
            );
          case 'code':
            return (
              <div key={i} className="border border-[#18181B] shadow-[2px_2px_0px_#18181B] bg-[#F4F4F6]">
                <div className="flex items-center justify-between px-2.5 py-1 bg-[#E4E4E7] border-b border-[#18181B]">
                  <span className="font-mono-code text-[10px] font-bold text-[#18181B] uppercase">
                    {block.language || 'code'}
                  </span>
                  <CopyButton text={block.code} label="Copy" title="Copy this code" />
                </div>
                <ScrollArea className="w-full">
                  <pre className="p-2.5 font-mono-code text-[11.5px] leading-relaxed">
                    <code>{block.code}</code>
                  </pre>
                </ScrollArea>
              </div>
            );
          case 'quote':
            return (
              <blockquote
                key={i}
                className="border-l-2 border-[#BE185D] pl-2.5 py-0.5 text-[#3F3F46] italic"
              >
                <Inline text={block.text} />
              </blockquote>
            );
          case 'rule':
            return <hr key={i} className="border-[#E4E4E7]" />;
          default:
            return (
              <p key={i} className="leading-relaxed whitespace-pre-line">
                <Inline text={block.text} />
              </p>
            );
        }
      })}
    </div>
  );
});
