import React, { createContext, useContext } from 'react';
import { Maximize2, X } from 'lucide-react';
import type { ChatVisual } from '../lib/chatVisuals';
import type { QuestionRecord } from '../db/database';
import { ChatFlashcards } from './ChatFlashcards';
import { ChatCheckpoint } from './ChatCheckpoint';
import { InteractivePlaygroundCanvas } from '../tools/interactivePlayground';
import { QuestionDiagram } from '../tools/diagramGenerator';
import { StepDiagramCard } from '../tools/stepDiagram';
import { Eli5IntuitionCard } from '../tools/eli5Intuition';
import { CodeRunnerSandboxCard } from '../tools/codeRunnerSandbox';
import { FormulaCheatSheetPanel } from '../tools/formulaCheatSheet';
import { LessonQuiz } from '../tools/lessonQuiz';
import { HtmlArtifactCard, EmbedArtifactCard } from '../tools/htmlArtifacts';
import { recordLessonAnswer } from '../lib/lessonProgress';
import { scriptAttrs } from '../lib/lang';
import { ModalDialog } from './ui/ModalDialog';

/**
 * Canvas-style artifact preview.
 *
 * Every widget in a tutor reply can be popped out into a large, focused surface: a right-hand
 * split pane in the full-page chat, a modal over the docked panel. The preview renders the SAME
 * component as the inline card, just bigger — what you preview is exactly what you got inline;
 * nothing is re-implemented.
 *
 * The owning panel holds the state (it knows whether it is docked or full-page and mounts the
 * right surface); this module only supplies the context, the affordance wrapper, and the
 * two surface renderers.
 */

export interface ArtifactPreviewState {
  visual: ChatVisual;
  title: string;
}

export interface ArtifactPreviewContextValue {
  artifact: ArtifactPreviewState | null;
  openArtifact: (visual: ChatVisual, title: string) => void;
  closeArtifact: () => void;
}

export const ArtifactPreviewContext = createContext<ArtifactPreviewContextValue | null>(null);

export function useArtifactPreview(): ArtifactPreviewContextValue | null {
  return useContext(ArtifactPreviewContext);
}

/**
 * Wraps an inline widget with the "open in preview" affordance. Renders children bare when
 * no provider is mounted (e.g. the same widgets reused outside chat).
 */
export const ArtifactCardWrapper: React.FC<{
  visual: ChatVisual;
  title: string;
  children: React.ReactNode;
}> = ({ visual, title, children }) => {
  const preview = useArtifactPreview();
  if (!preview) return <>{children}</>;
  // A labelled chip in normal flow under the card. The old hover-only overlay was invisible on
  // touch screens (no hover) yet still caught taps in each card's top-right corner, and on
  // desktop it covered the cards' own counters ("1 / N", "N/M answered").
  return (
    <div>
      {children}
      <div className="mt-1 flex justify-end">
        <button
          type="button"
          onClick={() => preview.openArtifact(visual, title)}
          title="Open a larger view"
          aria-label={`Expand ${title || 'this card'}`}
          className="min-h-6 px-1.5 inline-flex items-center gap-1 bg-sheet border border-ink shadow-tack hover:bg-magenta-tint text-ink font-mono-code text-xs font-bold cursor-pointer transition-colors"
        >
          <Maximize2 className="w-3 h-3 text-magenta" aria-hidden />
          Expand
        </button>
      </div>
    </div>
  );
};

/** The visual → component mapping shared by inline cards and both preview surfaces. */
export const ArtifactSurface: React.FC<{
  visual: ChatVisual;
  bankQuestions?: QuestionRecord[];
  bankId?: string;
  previewHeight?: number;
  /** Set when rendered inside the modal, whose header already shows the title. */
  inModal?: boolean;
}> = ({ visual, bankQuestions, bankId, previewHeight = 340, inModal = false }) => {
  switch (visual.kind) {
    case 'playground':
      return <InteractivePlaygroundCanvas spec={visual.spec} />;
    case 'diagram':
      return <QuestionDiagram spec={visual.spec} />;
    case 'steps':
      return <StepDiagramCard spec={visual.spec} />;
    case 'eli5':
      return <Eli5IntuitionCard spec={visual.spec} />;
    case 'formulas':
      return <FormulaCheatSheetPanel formulas={visual.formulas} defaultOpen />;
    case 'code_runner':
      return <CodeRunnerSandboxCard spec={visual.spec} />;
    case 'flashcards':
      return <ChatFlashcards cards={visual.cards} bankId={bankId ?? ''} bankTitle="" />;
    case 'checkpoint':
      return (
        <ChatCheckpoint title={visual.title} questions={visual.questions} hideTitle={inModal} />
      );
    case 'quiz':
      return (
        <LessonQuiz
          title={visual.title}
          questions={visual.questions}
          onAnswered={(q, correct) => {
            if (bankId) void recordLessonAnswer(bankId, q.serialCode, correct, bankQuestions ?? []);
          }}
        />
      );
    case 'html':
      return <HtmlArtifactCard title={visual.title} html={visual.html} height={previewHeight} />;
    case 'embed':
      return <EmbedArtifactCard title={visual.title} url={visual.url} height={previewHeight} />;
    default:
      return null;
  }
};

/** Modal surface — used over the docked panel, and under md in the full-page chat. */
export const ArtifactPreviewModal: React.FC<{
  artifact: ArtifactPreviewState;
  onClose: () => void;
  bankQuestions?: QuestionRecord[];
  bankId?: string;
}> = ({ artifact, onClose, bankQuestions, bankId }) => (
  <ModalDialog open onClose={onClose} title={artifact.title}>
    <div className="max-h-[70vh] overflow-auto">
      <ArtifactSurface
        visual={artifact.visual}
        bankQuestions={bankQuestions}
        bankId={bankId}
        previewHeight={480}
        inModal
      />
    </div>
  </ModalDialog>
);

/** Right-hand split pane — used from md up in the full-page chat. */
export const ArtifactPreviewSplitPane: React.FC<{
  artifact: ArtifactPreviewState;
  onClose: () => void;
  bankQuestions?: QuestionRecord[];
  bankId?: string;
}> = ({ artifact, onClose, bankQuestions, bankId }) => (
  <aside
    aria-label={`Preview: ${artifact.title || 'card'}`}
    className="hidden md:flex md:flex-col w-[44%] min-w-[340px] max-w-[640px] shrink-0 border-l-2 border-ink bg-sheet"
  >
    <div className="shrink-0 px-3 py-2 bg-ink text-booklet flex items-start justify-between gap-2">
      {/* Titles are often Myanmar: wrap instead of truncating. */}
      <h2
        {...scriptAttrs(artifact.title)}
        className="min-w-0 break-words font-mono-code text-xs font-bold pt-1"
      >
        {artifact.title}
      </h2>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close preview"
        className="min-h-6 min-w-6 inline-flex items-center justify-center p-1 hover:bg-pencil cursor-pointer shrink-0"
      >
        <X className="w-4 h-4" aria-hidden />
      </button>
    </div>
    <div className="flex-1 min-h-0 overflow-auto p-3">
      <ArtifactSurface
        visual={artifact.visual}
        bankQuestions={bankQuestions}
        bankId={bankId}
        previewHeight={520}
      />
    </div>
  </aside>
);
