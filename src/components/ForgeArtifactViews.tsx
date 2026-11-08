import React, { useMemo } from 'react';
import { layoutMindMap, LAYOUT_CONSTANTS } from '../lib/mindMapLayout';
import type {
  ForgeArtifact,
  FlashcardArtifact,
  InfographicArtifact,
  LessonArtifact,
  MindMapArtifact,
  ReportArtifact,
  SlideDeckArtifact
} from '../../worker/tools/studyForge';
import { MathText } from './MathText';
import { ChatMarkdown } from './ChatMarkdown';
import { ScrollArea } from '@/components/ui/scroll-area';
import { scriptAttrs } from '../lib/lang';
import type { QuestionRecord } from '../db/database';
import { recordLessonAnswer } from '../lib/lessonProgress';
import { parseChatVisuals, splitByVisualMarkers, type ChatVisual } from '../lib/chatVisuals';
import { LessonQuiz } from '../tools/lessonQuiz';
import { StepDiagramCard } from '../tools/stepDiagram';
import { Eli5IntuitionCard } from '../tools/eli5Intuition';
import { FormulaCheatSheetPanel } from '../tools/formulaCheatSheet';
import { QuestionDiagram } from '../tools/diagramGenerator';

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
      <div key={idx} className="border-2 border-ink shadow-tack-3 bg-white">
        {/* Slide titles are often Myanmar: they wrap instead of being cut off. */}
        <div className="px-3 py-2 bg-panel border-b border-ink flex items-start justify-between gap-2">
          <span className="shrink-0 font-mono-code text-xs font-bold text-muted pt-0.5">
            Slide {idx + 1}
          </span>
          <span
            {...scriptAttrs(slide.title)}
            className="min-w-0 break-words text-right font-serif-exam text-sm font-bold text-ink"
          >
            {slide.title}
          </span>
        </div>
        <div className="px-3 py-2.5 space-y-1.5">
          <ul className="space-y-1 pl-4 list-disc marker:text-magenta">
            {slide.bullets.map((b, i) => (
              <li key={i} className="text-xs text-ink leading-relaxed">
                <ChatMarkdown text={b} compact />
              </li>
            ))}
          </ul>
          {slide.notes && (
            <p className="pt-1.5 border-t border-panel text-xs text-muted italic leading-relaxed">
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
      <div className="border-2 border-ink shadow-tack-3 bg-white p-6 text-sm text-muted">
        This mind map has no nodes.
      </div>
    );
  }

  return (
    <div className="border-2 border-ink shadow-tack-3 bg-white">
      <div className="px-3 py-2 border-b border-hairline bg-booklet font-mono-code text-xs text-muted flex flex-wrap items-center gap-x-3 gap-y-1">
        <span>{layout.nodes.length} nodes</span>
        <span aria-hidden="true">·</span>
        <span>scroll to explore</span>
      </div>
      <ScrollArea
        className="max-h-[min(70vh,640px)] bg-sheet"
        viewportClassName="max-h-[min(70vh,640px)] p-2"
      >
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
              className="stroke-border"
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
                  fill={
                    isRoot
                      ? 'var(--omr-magenta)'
                      : isBranch
                        ? 'var(--omr-magenta-tint)'
                        : 'var(--surface-sheet)'
                  }
                  stroke={
                    isRoot
                      ? 'var(--omr-magenta)'
                      : isBranch
                        ? 'var(--omr-magenta)'
                        : 'var(--rule-hairline)'
                  }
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
                    fill={isRoot ? 'var(--surface-sheet)' : 'var(--ink-primary)'}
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
  <div className="border-2 border-ink shadow-tack-3 bg-white p-4 sm:p-5">
    <ChatMarkdown
      text={artifact.markdown}
      className="text-sm text-ink [&_h1]:border-b [&_h1]:border-hairline [&_h1]:pb-1"
    />
  </div>
);

/* -------------------------------------------------------------------------- */
/* Flashcards                                                                 */
/* -------------------------------------------------------------------------- */

export const FlashcardsView: React.FC<{ artifact: FlashcardArtifact }> = ({ artifact }) => (
  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
    {artifact.cards.map((card, i) => (
      <div key={i} className="border-2 border-ink shadow-tack-3 bg-white flex flex-col">
        <div className="px-3 py-2 border-b border-hairline bg-booklet space-y-1">
          {card.topic && (
            <span
              {...scriptAttrs(card.topic)}
              className="block break-words font-mono-code text-xs font-bold text-magenta"
            >
              {card.topic}
            </span>
          )}
          <div className="text-xs font-semibold text-ink break-words">
            <ChatMarkdown text={card.front} compact />
          </div>
        </div>
        <div className="px-3 py-2 flex-1">
          <div className="text-xs text-pencil leading-relaxed">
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
          <div
            key={i}
            className="border-2 border-magenta shadow-tack-3-magenta bg-magenta-tint p-3 space-y-1"
          >
            <div
              {...scriptAttrs(stat.label)}
              className="font-mono-code text-xs font-bold text-magenta-deep break-words"
            >
              {stat.label}
            </div>
            <div className="font-serif-exam text-lg font-bold text-ink break-words">
              <MathText text={stat.value} />
            </div>
            {stat.detail && (
              <div className="text-xs text-muted leading-relaxed break-words">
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
          <div key={i} className="border-2 border-ink shadow-tack-3 bg-white p-3 space-y-1">
            <div className="font-serif-exam text-sm font-bold text-ink">
              <ChatMarkdown text={sec.heading} compact />
            </div>
            <div className="text-xs text-pencil leading-relaxed">
              <ChatMarkdown text={sec.body} compact />
            </div>
          </div>
        ))}
      </div>
    )}
  </div>
);

/* -------------------------------------------------------------------------- */
/* Interactive lesson                                                         */
/* -------------------------------------------------------------------------- */

/** The visuals a lesson supports, mapped to their widgets. Unknown kinds render nothing. */
const LessonVisual: React.FC<{
  visual: ChatVisual;
  bankId: string;
  questions: QuestionRecord[];
}> = ({ visual, bankId, questions }) => {
  switch (visual.kind) {
    case 'quiz':
      return (
        <LessonQuiz
          title={visual.title}
          questions={visual.questions}
          onAnswered={(q, correct) => {
            void recordLessonAnswer(bankId, q.serialCode, correct, questions);
          }}
        />
      );
    case 'eli5':
      return <Eli5IntuitionCard spec={visual.spec} />;
    case 'steps':
      return <StepDiagramCard spec={visual.spec} />;
    case 'diagram':
      return <QuestionDiagram spec={visual.spec} />;
    case 'formulas':
      return <FormulaCheatSheetPanel formulas={visual.formulas} defaultOpen />;
    default:
      return null;
  }
};

export const LessonView: React.FC<{
  artifact: LessonArtifact;
  bankId: string;
  questions: QuestionRecord[];
}> = ({ artifact, bankId, questions }) => {
  const sections = useMemo(
    () =>
      artifact.sections.map((section) => ({
        title: section.title,
        parsed: parseChatVisuals(section.markdown)
      })),
    [artifact]
  );

  return (
    <div className="space-y-3">
      {sections.length > 1 && (
        <div className="flex flex-wrap gap-1.5 border-2 border-ink shadow-tack-3 bg-white p-2.5">
          {sections.map((section, i) => (
            <button
              key={i}
              type="button"
              onClick={() =>
                document
                  .getElementById(`lesson-section-${i}`)
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }
              {...scriptAttrs(section.title)}
              className="min-h-6 max-w-full px-2 py-1 bg-white border border-hairline hover:border-ink font-mono-code text-xs font-bold text-ink cursor-pointer transition-colors text-left break-words"
            >
              {i + 1}. {section.title}
            </button>
          ))}
        </div>
      )}

      {sections.map((section, i) => (
        <section
          key={i}
          id={`lesson-section-${i}`}
          className="border-2 border-ink shadow-tack-3 bg-white p-4 sm:p-5 space-y-3 scroll-mt-4"
        >
          <h3 className="font-serif-exam text-base font-bold text-ink border-b border-hairline pb-1.5">
            {i + 1}. <MathText text={section.title} />
          </h3>
          {splitByVisualMarkers(section.parsed.text).map((part, pi) =>
            part.type === 'text' ? (
              <ChatMarkdown key={pi} text={part.value} className="text-sm text-ink" />
            ) : (
              <LessonVisual
                key={pi}
                visual={section.parsed.visuals[part.index]}
                bankId={bankId}
                questions={questions}
              />
            )
          )}
        </section>
      ))}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* Dispatcher                                                                 */
/* -------------------------------------------------------------------------- */

export const ForgeArtifactView: React.FC<{
  artifact: ForgeArtifact;
  /** Context for interactive lessons: real questions back the pe:quiz serialCodes. */
  bankId?: string;
  bankQuestions?: QuestionRecord[];
}> = ({ artifact, bankId, bankQuestions }) => {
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
    case 'lesson':
      return bankId && bankQuestions ? (
        <LessonView artifact={artifact} bankId={bankId} questions={bankQuestions} />
      ) : (
        // Without bank context the lesson still reads — the quizzes just can't score.
        <LessonView artifact={artifact} bankId="" questions={[]} />
      );
    default:
      return null;
  }
};
