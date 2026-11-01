import React, { useMemo } from 'react';
import { layoutMindMap, LAYOUT_CONSTANTS } from '../lib/mindMapLayout';
import type {
  ForgeArtifact,
  FlashcardArtifact,
  InfographicArtifact,
  MindMapArtifact,
  ReportArtifact,
  SlideDeckArtifact
} from '../../worker/tools/studyForge';
import { MathText } from './MathText';
import { ChatMarkdown } from './ChatMarkdown';
import { ScrollArea } from '@/components/ui/scroll-area';

/**
 * Renders a Study Forge artefact.
 *
 * Everything here is structured data drawn with React — no innerHTML, no model-supplied SVG —
 * so a bad model response can produce an empty card but never inject markup.
 */

/* -------------------------------------------------------------------------- */
/* Slide deck                                                                 */
/* -------------------------------------------------------------------------- */

export const SlideDeckView: React.FC<{ artifact: SlideDeckArtifact }> = ({ artifact }) => (
  <div className="space-y-3">
    {artifact.slides.map((slide, idx) => (
      <div key={idx} className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white">
        <div className="px-3 py-2 bg-[#E4E4E7] border-b border-[#18181B] flex items-center justify-between gap-2">
          <span className="font-mono-code text-[10px] font-bold text-[#52525B]">
            SLIDE {idx + 1}
          </span>
          <span className="font-serif-exam text-sm font-bold text-[#18181B] truncate">
            {slide.title}
          </span>
        </div>
        <div className="px-3 py-2.5 space-y-1.5">
          <ul className="space-y-1 pl-4 list-disc marker:text-[#BE185D]">
            {slide.bullets.map((b, i) => (
              <li key={i} className="text-xs text-[#18181B] leading-relaxed">
                <ChatMarkdown text={b} compact />
              </li>
            ))}
          </ul>
          {slide.notes && (
            <p className="pt-1.5 border-t border-[#E4E4E7] text-[11px] text-[#52525B] italic leading-relaxed">
              <ChatMarkdown text={slide.notes} compact />
            </p>
          )}
        </div>
      </div>
    ))}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Mind map                                                                   */
/* -------------------------------------------------------------------------- */

export const MindMapView: React.FC<{ artifact: MindMapArtifact }> = ({ artifact }) => {
  // Layout is computed by a tidy-tree algorithm: no overlaps, labels wrapped, canvas grows to fit.
  const layout = useMemo(
    () =>
      layoutMindMap(
        artifact.nodes.map((n) => ({ id: n.id, label: n.label, level: n.level })),
        artifact.edges
      ),
    [artifact]
  );

  if (layout.nodes.length === 0) {
    return (
      <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white p-6 text-sm text-[#52525B]">
        This mind map has no nodes.
      </div>
    );
  }

  return (
    <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white">
      <div className="px-3 py-2 border-b border-[#D4D4D8] bg-[#F4F4F6] font-mono-code text-[10px] text-[#52525B] flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{layout.nodes.length} nodes</span>
        <span aria-hidden="true">·</span>
        <span>scroll to explore</span>
      </div>
      <ScrollArea className="max-h-[min(70vh,640px)] bg-[#FCFCFD]" viewportClassName="max-h-[min(70vh,640px)] p-2">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          /*
           * Render at natural size (never shrink below the intrinsic width) and centre it.
           * Squeezing the SVG into the pane made the text illegible; here the container scrolls
           * instead, and `min-width` keeps every label at its laid-out size.
           */
          width={layout.width}
          height={layout.height}
          role="img"
          aria-label={`Mind map: ${artifact.title}`}
          style={{ display: 'block', margin: '0 auto', maxWidth: 'none' }}
        >
          {layout.edges.map((e, i) => (
            <path
              key={`e-${i}`}
              d={e.path}
              fill="none"
              stroke="#A1A1AA"
              strokeWidth={1.5}
            />
          ))}

          {layout.nodes.map((n) => {
            const isRoot = n.level === 0;
            const isBranch = n.level === 1;
            const fontSize = isRoot
              ? LAYOUT_CONSTANTS.rootFontSize
              : isBranch
                ? LAYOUT_CONSTANTS.branchFontSize
                : LAYOUT_CONSTANTS.leafFontSize;
            const lineHeight = fontSize * LAYOUT_CONSTANTS.lineHeight;
            const left = n.x - n.width / 2;
            const top = n.y - n.height / 2;
            // Vertically centre the text block inside the box.
            const firstLineY = n.y - ((n.lines.length - 1) * lineHeight) / 2 + fontSize * 0.35;

            return (
              <g key={n.id}>
                <rect
                  x={left}
                  y={top}
                  width={n.width}
                  height={n.height}
                  fill={isRoot ? '#BE185D' : isBranch ? '#FDF2F8' : '#FFFFFF'}
                  stroke={isRoot ? '#BE185D' : isBranch ? '#BE185D' : '#D4D4D8'}
                  strokeWidth={1}
                />
                {n.lines.map((line, li) => (
                  <text
                    key={li}
                    x={n.x}
                    y={firstLineY + li * lineHeight}
                    textAnchor="middle"
                    fontSize={fontSize}
                    fontWeight={isRoot || isBranch ? 700 : 400}
                    fill={isRoot ? '#FFFFFF' : '#18181B'}
                    fontFamily="Atkinson Hyperlegible, sans-serif"
                  >
                    {line}
                  </text>
                ))}
              </g>
            );
          })}
        </svg>
      </ScrollArea>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Report (Markdown-lite)                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Renders the small Markdown subset the forge prompt asks for: `##`/`###` headings, bullets,
 * and paragraphs. Unknown syntax is shown as plain text rather than silently dropped.
 */
/**
 * Renders a report / study guide.
 *
 * The previous version hand-split the Markdown, which handled headings and list *lines* but not
 * inline formatting — so students saw literal `**Domain Restrictions:**` in the middle of a
 * numbered list. Delegating to `ChatMarkdown` reuses the one parser that handles bold, italic,
 * code, links, nesting and math consistently across the whole app.
 */
export const ReportView: React.FC<{ artifact: ReportArtifact }> = ({ artifact }) => (
  <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white p-4 sm:p-5">
    <ChatMarkdown
      text={artifact.markdown}
      className="text-sm text-[#18181B] [&_h1]:border-b [&_h1]:border-[#D4D4D8] [&_h1]:pb-1"
    />
  </div>
);

/* -------------------------------------------------------------------------- */
/* Flashcards                                                                 */
/* -------------------------------------------------------------------------- */

export const FlashcardsView: React.FC<{ artifact: FlashcardArtifact }> = ({ artifact }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
    {artifact.cards.map((card, i) => (
      <div key={i} className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white flex flex-col">
        <div className="px-3 py-2 border-b border-[#D4D4D8] bg-[#F4F4F6] space-y-1">
          {card.topic && (
            <span className="font-mono-code text-[10px] font-bold text-[#BE185D] uppercase">
              {card.topic}
            </span>
          )}
          <div className="text-xs font-semibold text-[#18181B] leading-snug">
            <ChatMarkdown text={card.front} compact />
          </div>
        </div>
        <div className="px-3 py-2 flex-1">
          <div className="text-[12px] text-[#3F3F46] leading-relaxed">
            <ChatMarkdown text={card.back} compact />
          </div>
        </div>
      </div>
    ))}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Infographic                                                                */
/* -------------------------------------------------------------------------- */

export const InfographicView: React.FC<{ artifact: InfographicArtifact }> = ({ artifact }) => (
  <div className="space-y-3">
    {artifact.stats.length > 0 && (
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        {artifact.stats.map((stat, i) => (
          <div key={i} className="border-2 border-[#BE185D] shadow-[3px_3px_0px_#BE185D] bg-[#FDF2F8] p-3 space-y-1">
            <div className="font-mono-code text-[10px] font-bold text-[#9D174D] uppercase leading-tight">
              {stat.label}
            </div>
            <div className="font-serif-exam text-lg font-bold text-[#18181B] leading-tight break-words">
              <MathText text={stat.value} />
            </div>
            {stat.detail && (
              <div className="text-[11px] text-[#52525B] leading-snug">
                <ChatMarkdown text={stat.detail} compact />
              </div>
            )}
          </div>
        ))}
      </div>
    )}

    {artifact.sections.length > 0 && (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {artifact.sections.map((sec, i) => (
          <div key={i} className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white p-3 space-y-1">
            <div className="font-serif-exam text-sm font-bold text-[#18181B]">
              <ChatMarkdown text={sec.heading} compact />
            </div>
            <div className="text-[12px] text-[#3F3F46] leading-relaxed">
              <ChatMarkdown text={sec.body} compact />
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Dispatcher                                                                 */
/* -------------------------------------------------------------------------- */

export const ForgeArtifactView: React.FC<{ artifact: ForgeArtifact }> = ({ artifact }) => {
  switch (artifact.kind) {
    case 'slide_deck':
      return <SlideDeckView artifact={artifact} />;
    case 'mind_map':
      return <MindMapView artifact={artifact} />;
    // A study guide is a report with a different prompt, so it shares the Markdown renderer.
    case 'report':
    case 'study_guide':
      return <ReportView artifact={artifact} />;
    case 'flashcards':
      return <FlashcardsView artifact={artifact} />;
    case 'infographic':
      return <InfographicView artifact={artifact} />;
    case 'important_notes':
      return <InfographicView artifact={{ ...artifact, kind: 'infographic' }} />;
    default:
      return null;
  }
};
