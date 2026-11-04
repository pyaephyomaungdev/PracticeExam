import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Layers,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  Maximize2,
  Shuffle,
  RotateCcw,
  Download,
  AlertCircle,
  Settings as SettingsIcon,
  MessageCircle,
  Wand2,
  Presentation,
  Network,
  FileText,
  BarChart3,
  StickyNote,
  Rotate3d,
  Check,
  PanelLeftClose,
  PanelLeftOpen,
  MessagesSquare,
  X
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { FlashcardRecord, QuestionBankRecord, QuestionRecord } from '../db/database';
import { db, getDecryptedOpenRouterApiKey } from '../db/database';
import { addBankCost } from '../lib/bankStats';
import type { ForgeArtifact, ForgeKind } from '../../worker/tools/studyForge';
import {
  buildLocalFlashcards,
  flashcardsToAnkiTsv,
  groupByTopic,
  type LocalFlashcard
} from '../lib/flashcards';
import { migrateLegacyChatFlashcards } from '../lib/flashcardSchedule';
import { FlashcardReview } from './FlashcardReview';
import { useLiveQuery } from 'dexie-react-hooks';

import { loadArtifact, saveArtifact } from '../lib/artifactStore';
import { formatMasteryForPrompt, summarizeMastery } from '../lib/mastery';
import { cn, safeFetchJson } from '../lib/utils';
import { downloadTextFile } from '../lib/download';
import {
  downloadBlob,
  openSlideDeckPrint,
  slideDeckFileBase,
  slideDeckToPptx
} from '../lib/slideExport';
import { DEFAULT_MODEL_ID } from '../lib/aiPricing';
import { getDisplayLang } from '../lib/lang';
import { ForgeArtifactView } from './ForgeArtifactViews';
import { MathText } from './MathText';
import { Button, CustomSelect, EmptyNote, LogoLoader, ModelPicker, useAsyncLoading } from './ui';
import { StudyChatPanel } from './StudyChatPanel';
import { StudyChatThreadsRail } from './StudyChatThreadsRail';
import { ScrollArea } from '@/components/ui/scroll-area';

interface StudyWorkspaceProps {
  bank: QuestionBankRecord;
  questions: QuestionRecord[];
  onBack: () => void;
}

type StudyTool = 'flashcards' | 'make' | 'tutor';

interface ToolDefinition {
  id: StudyTool;
  label: string;
  blurb: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'recall' | 'make' | 'ask';
}

/**
 * Three jobs, one page: recall (flashcards), make (any generated artifact), ask (tutor).
 * The six former "make" destinations were one button with different kinds — the kind now
 * lives in a picker inside the pane, not in six competing rail entries.
 */
const TOOLS: ToolDefinition[] = [
  {
    id: 'flashcards',
    label: 'Flashcards',
    blurb: 'Flip-card recall, built from your own questions.',
    icon: Layers,
    group: 'recall'
  },
  {
    id: 'make',
    label: 'Make',
    blurb: 'Generate a guide, notes, slides, mind map, report or infographic.',
    icon: Wand2,
    group: 'make'
  },
  {
    id: 'tutor',
    label: 'Tutor',
    blurb: 'Ask about this bank in your own words.',
    icon: MessageCircle,
    group: 'ask'
  }
];

const GROUP_LABEL: Record<ToolDefinition['group'], string> = {
  recall: 'Recall',
  make: 'Make',
  ask: 'Ask'
};

/* -------------------------------------------------------------------------- */
/* Flashcards: a real flip card                                               */
/* -------------------------------------------------------------------------- */

const FlashcardsPane: React.FC<{
  questions: QuestionRecord[];
  bankTitle: string;
  bankId?: string;
}> = ({ questions, bankTitle, bankId }) => {
  // Chat-saved cards now live in Dexie with their own SM-2 schedule; the legacy localStorage
  // deck is lifted once on mount so nothing a student saved is lost.
  const savedChatRecords = useLiveQuery(
    () =>
      bankId
        ? db.flashcards.where('bankId').equals(bankId).toArray()
        : Promise.resolve([] as FlashcardRecord[]),
    [bankId],
    []
  );
  useEffect(() => {
    if (bankId) void migrateLegacyChatFlashcards(bankId);
  }, [bankId]);
  const savedChatCards = useMemo(
    () =>
      (savedChatRecords ?? [])
        .filter((r) => r.source === 'chat')
        .map((r): LocalFlashcard => ({
          id: r.id,
          topic: r.topic || 'Tutor Q',
          front: r.front,
          back: r.back,
          kind: 'concept',
          difficulty: 'Medium'
        })),
    [savedChatRecords]
  );
  const [showReview, setShowReview] = useState(false);
  const cards = useMemo(
    () => [...savedChatCards, ...buildLocalFlashcards(questions)],
    [savedChatCards, questions]
  );
  const topics = useMemo(() => groupByTopic(cards), [cards]);

  const [topicFilter, setTopicFilter] = useState<string>('all');
  /**
   * Order is derived from the card list, never seeded from it: `questions` arrives from
   * IndexedDB asynchronously, so a `useState(() => cards.map(...))` initialiser would capture an
   * empty array on first render and never update.
   */
  const [customOrder, setCustomOrder] = useState<number[] | null>(null);
  const order = customOrder ?? cards.map((_, i) => i);

  const [position, setPosition] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [known, setKnown] = useState<Set<string>>(new Set());

  const visible = useMemo(
    () =>
      order
        .map((i) => cards[i])
        .filter((c) => c && (topicFilter === 'all' || c.topic === topicFilter)),
    [order, cards, topicFilter]
  );

  const current = visible[Math.min(position, Math.max(visible.length - 1, 0))];

  const goTo = useCallback(
    (next: number) => {
      if (visible.length === 0) return;
      setFlipped(false);
      // Wrap around so a study session never dead-ends.
      const wrapped = (next + visible.length) % visible.length;
      setPosition(wrapped);
    },
    [visible.length]
  );

  // Keyboard: space flips, arrows move. Ignored while typing or operating toolbar controls.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.isContentEditable ||
          el.closest('button, [role="listbox"], [aria-haspopup="listbox"]'))
      ) {
        return;
      }
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goTo(position + 1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goTo(position - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [position, goTo]);

  const topicOptions = useMemo(
    () => [
      { value: 'all', label: 'All topics', badge: `${cards.length}` },
      ...topics.map((t) => {
        const count =
          'cards' in t && Array.isArray((t as any).cards)
            ? (t as any).cards.length
            : (t as any).cards;
        return {
          value: t.topic,
          label: t.topic,
          badge: `${count}`
        };
      })
    ],
    [cards.length, topics]
  );

  const shuffle = () => {
    const next = [...cards.keys()];
    for (let i = next.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [next[i], next[j]] = [next[j], next[i]];
    }
    setCustomOrder(next);
    setPosition(0);
    setFlipped(false);
  };

  const reset = () => {
    setCustomOrder(null);
    setPosition(0);
    setFlipped(false);
    setKnown(new Set());
  };

  const markKnown = () => {
    if (!current) return;
    setKnown((prev) => new Set(prev).add(current.id));
    goTo(position + 1);
  };

  if (cards.length === 0) {
    return (
      <div className="p-6 bg-sheet h-full flex items-center justify-center">
        <div className="max-w-md w-full bg-white border-2 border-ink shadow-lift p-6 text-center space-y-2">
          <div className="w-10 h-10 mx-auto bg-magenta-tint border border-ink shadow-tack flex items-center justify-center text-magenta">
            <Layers className="w-5 h-5" />
          </div>
          <div className="font-serif-exam font-bold text-base text-ink">
            No flashcards available yet
          </div>
        </div>
      </div>
    );
  }

  const progressPct = visible.length > 0 ? Math.round(((position + 1) / visible.length) * 100) : 0;

  const dueNow = (savedChatRecords ?? []).filter((c) => c.dueAt <= Date.now()).length;

  return (
    <div className="h-full flex flex-col">
      <div className="shrink-0 px-3 sm:px-5 pt-3 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setShowReview((v) => !v)}
          className={`px-2.5 py-1.5 border font-mono-code text-xs font-bold cursor-pointer transition-colors inline-flex items-center gap-1.5 ${showReview
            ? 'bg-ink text-white border-ink'
            : 'bg-white border-ink shadow-tack hover:bg-magenta-tint text-ink'
            }`}
        >
          Review due cards
          <span
            className={`px-1.5 py-0.5 text-micro font-bold ${dueNow > 0 ? 'bg-magenta text-white' : 'bg-booklet text-muted'}`}
          >
            {dueNow}
          </span>
        </button>
      </div>
      {showReview && <FlashcardReview records={savedChatRecords ?? []} />}
      <div className={showReview ? 'hidden flex-1 min-h-0' : 'flex-1 min-h-0 flex flex-col'}>
        <div className="flex flex-col h-full min-h-0 bg-sheet">
          {/* Toolbar — uses CustomSelect for topic filtering so topic names are never cut off */}
          <div className="px-3 sm:px-5 py-2.5 border-b-2 border-ink shrink-0 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline-flex items-center h-8 px-2.5 bg-ink border border-ink shadow-[2px_2px_0px_#BE185D] text-white font-mono-code text-caption font-bold uppercase tracking-wider shrink-0">
                  Topic
                </span>
                <CustomSelect
                  size="sm"
                  align="left"
                  value={topicFilter}
                  options={topicOptions}
                  onChange={(val) => {
                    setTopicFilter(val);
                    setPosition(0);
                    setFlipped(false);
                  }}
                  className="shrink-0"
                  panelClassName="w-[320px] sm:w-[350px]"
                />
                {topicFilter !== 'all' && (
                  <button
                    type="button"
                    onClick={() => {
                      setTopicFilter('all');
                      setPosition(0);
                      setFlipped(false);
                    }}
                    title="Show all topics"
                    className="h-8 px-2.5 bg-magenta-tint hover:bg-magenta-tint-deep border border-ink shadow-tack font-mono-code text-xs font-bold text-magenta inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                  >
                    <X className="w-3.5 h-3.5" /> All
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={shuffle}
                  aria-label="Shuffle cards"
                  title="Shuffle cards"
                  className="h-11 sm:h-8 px-3 sm:px-2.5 bg-white border border-ink shadow-tack press-tack hover:bg-magenta-tint-deep font-mono-code text-xs font-bold text-ink flex items-center gap-1.5 cursor-pointer"
                >
                  <Shuffle className="w-3.5 h-3.5 text-magenta" />
                  <span className="hidden sm:inline">Shuffle</span>
                </button>
                <button
                  type="button"
                  onClick={reset}
                  aria-label="Reset progress"
                  title="Reset progress"
                  className="h-11 sm:h-8 px-3 sm:px-2.5 bg-white border border-ink shadow-tack press-tack hover:bg-magenta-tint-deep font-mono-code text-xs font-bold text-ink flex items-center gap-1.5 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-muted" />
                  <span className="hidden sm:inline">Reset</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadTextFile(
                      `${bankTitle.replace(/[^\w-]+/g, '-')}-flashcards.tsv`,
                      flashcardsToAnkiTsv(cards)
                    )
                  }
                  aria-label="Export flashcards to Anki"
                  title="Export flashcards to Anki"
                  className="h-11 sm:h-8 px-3 sm:px-2.5 bg-white border border-ink shadow-tack press-tack hover:bg-magenta-tint-deep font-mono-code text-xs font-bold text-ink flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-emerald" />
                  <span className="hidden sm:inline">Anki</span>
                </button>
              </div>
            </div>
          </div>

          {/* Card stage — wrapped in shadcn ScrollArea */}
          <ScrollArea className="flex-1 min-h-0" viewportClassName="h-full">
            <div className="min-h-full flex flex-col items-center justify-center p-4 sm:p-8 gap-3.5 sm:gap-4">
              {current && (
                <>
                  {/* Card metadata & progress bar */}
                  <div className="w-full max-w-xl space-y-2 shrink-0">
                    <div className="flex items-center justify-between gap-2 font-mono-code text-xs">
                      <span className="px-2.5 py-1 bg-magenta-tint border border-ink shadow-tack text-magenta font-bold uppercase truncate max-w-[60%]">
                        {current.topic}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 bg-white border border-ink shadow-tack text-ink font-bold tabular-nums">
                          {position + 1} / {visible.length}
                        </span>
                        <span className="px-2 py-0.5 bg-emerald-tint border border-ink shadow-tack text-emerald font-bold tabular-nums">
                          ✓ {known.size}
                        </span>
                      </div>
                    </div>
                    <div className="w-full h-2 bg-white border border-ink overflow-hidden">
                      <div
                        className="h-full bg-magenta transition-[width] duration-300"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  </div>

                  {/* The flip card itself: two faces on a shared 3D axis. */}
                  <div className="w-full max-w-xl [perspective:1600px] shrink-0">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => setFlipped((f) => !f)}
                      onKeyDown={(e) => {
                        if (e.key === ' ' || e.key === 'Enter') {
                          e.preventDefault();
                          setFlipped((f) => !f);
                        }
                      }}
                      aria-label={flipped ? 'Show the prompt again' : 'Flip to reveal the answer'}
                      className="relative block w-full h-[min(52vh,350px)] min-h-[240px] cursor-pointer text-left [transform-style:preserve-3d] transition-transform duration-500 ease-out motion-reduce:transition-none"
                      style={{ transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)' }}
                    >
                      {/* Front — prompt */}
                      <div
                        className="absolute inset-0 bg-white border-2 border-ink shadow-lift flex flex-col [backface-visibility:hidden] overflow-hidden"
                        aria-hidden={flipped}
                      >
                        <div className="px-5 py-2.5 bg-booklet border-b-2 border-ink flex items-center justify-between gap-2 shrink-0">
                          <div className="flex items-center gap-2">
                            <span className="w-5 h-5 bg-magenta border border-ink text-white flex items-center justify-center">
                              <Layers className="w-3 h-3" />
                            </span>
                            <span className="font-mono-code text-caption font-bold text-ink tracking-wider uppercase">
                              {current.kind === 'answer'
                                ? 'RECALL THE ANSWER'
                                : 'RECALL THE REASONING'}
                            </span>
                          </div>
                          <span className="px-2 py-0.5 bg-white border border-ink font-mono-code text-caption font-bold text-magenta inline-flex items-center gap-1">
                            <Rotate3d className="w-3 h-3" /> FLIP
                          </span>
                        </div>

                        <ScrollArea className="flex-1 min-h-0 px-5 sm:px-7 py-4">
                          <div className="font-serif-exam text-base sm:text-base leading-relaxed text-ink">
                            <MathText text={current.front} />
                          </div>
                        </ScrollArea>

                        <div className="px-5 py-2.5 bg-sheet border-t border-hairline flex items-center justify-between font-mono-code text-caption text-muted shrink-0">
                          <span>
                            Tap card or press{' '}
                            <kbd className="px-1.5 py-0.5 bg-white border border-ink font-bold text-ink">
                              Space
                            </kbd>{' '}
                            to flip
                          </span>
                          <span className="hidden sm:inline">
                            Use{' '}
                            <kbd className="px-1 py-0.5 bg-white border border-ink font-bold text-ink">
                              ←
                            </kbd>{' '}
                            <kbd className="px-1 py-0.5 bg-white border border-ink font-bold text-ink">
                              →
                            </kbd>{' '}
                            keys
                          </span>
                        </div>
                      </div>

                      {/* Back — answer */}
                      <div
                        className="absolute inset-0 bg-emerald-tint border-2 border-ink shadow-[4px_4px_0px_#15803D] flex flex-col [backface-visibility:hidden] [transform:rotateY(180deg)] overflow-hidden"
                        aria-hidden={!flipped}
                      >
                        <div className="px-5 py-2.5 bg-emerald-tint border-b-2 border-ink flex items-center justify-between gap-2 shrink-0">
                          <div className="flex items-center gap-2 font-mono-code text-caption font-bold text-emerald uppercase tracking-wider">
                            <span className="w-5 h-5 bg-emerald border border-ink text-white flex items-center justify-center">
                              <Check className="w-3 h-3" />
                            </span>
                            VERIFIED ANSWER
                          </div>
                          <span className="px-2 py-0.5 bg-white border border-ink font-mono-code text-caption font-bold text-emerald inline-flex items-center gap-1">
                            <Rotate3d className="w-3 h-3" /> QUESTION
                          </span>
                        </div>

                        <ScrollArea className="flex-1 min-h-0 px-5 sm:px-7 py-4">
                          <div className="text-sm sm:text-base leading-relaxed text-ink">
                            <MathText text={current.back} />
                          </div>
                        </ScrollArea>

                        <div className="px-5 py-2.5 bg-emerald-tint/60 border-t border-emerald/30 font-mono-code text-caption text-emerald font-semibold shrink-0">
                          Did you recall this accurately? Mark it below to track your session
                          progress.
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Controls — 44px tall on touch so they are easy to hit with a thumb. */}
                  <div className="w-full max-w-xl flex items-center justify-between gap-2.5 shrink-0 pt-1">
                    <button
                      type="button"
                      onClick={() => goTo(position - 1)}
                      aria-label="Previous card"
                      className="h-11 lg:h-10 px-4 bg-white border border-ink shadow-tack press-tack hover:bg-magenta-tint-deep font-mono-code text-xs font-bold text-ink flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span className="hidden sm:inline">Back</span>
                    </button>

                    <button
                      type="button"
                      onClick={markKnown}
                      className="flex-1 h-11 lg:h-10 px-4 bg-emerald hover:bg-emerald-deep border border-ink shadow-tack press-tack text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4" /> I knew this
                    </button>

                    <button
                      type="button"
                      onClick={() => goTo(position + 1)}
                      aria-label="Next card"
                      className="h-11 lg:h-10 px-4 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack press-tack text-white font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <span className="hidden sm:inline">Next</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </>
              )}
            </div>
          </ScrollArea>
        </div>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* AI-generated material                                                      */
/* -------------------------------------------------------------------------- */

const MAKE_KINDS: Array<{ kind: ForgeKind; label: string; button: string; hint: string }> = [
  {
    kind: 'study_guide',
    label: 'Study Guide',
    button: 'Generate study guide',
    hint: 'Add questions to this bank to generate a study guide.'
  },
  {
    kind: 'important_notes',
    label: 'Important Notes',
    button: 'Generate notes',
    hint: 'Add questions to this bank to generate important notes.'
  },
  {
    kind: 'slide_deck',
    label: 'Slide Deck',
    button: 'Generate slides',
    hint: 'Add questions to this bank to generate a slide deck.'
  },
  {
    kind: 'mind_map',
    label: 'Mind Map',
    button: 'Generate mind map',
    hint: 'Add questions to this bank to generate a mind map.'
  },
  {
    kind: 'report',
    label: 'Report',
    button: 'Generate report',
    hint: 'Add questions to this bank to generate a report.'
  },
  {
    kind: 'infographic',
    label: 'Infographic',
    button: 'Generate infographic',
    hint: 'Add questions to this bank to generate an infographic.'
  },
  {
    kind: 'lesson',
    label: 'Interactive Lesson',
    button: 'Generate lesson',
    hint: 'Add questions to this bank to generate an interactive lesson with embedded quizzes.'
  }
];

const MAKE_KIND_ICONS: Record<ForgeKind, React.ComponentType<{ className?: string }>> = {
  lesson: GraduationCap,
  study_guide: BookOpen,
  important_notes: StickyNote,
  slide_deck: Presentation,
  mind_map: Network,
  report: FileText,
  infographic: BarChart3,
  flashcards: Layers
};

/**
 * One "Make" destination with a kind picker, instead of six cloned rail entries: the six
 * artefacts were the same button with a different kind, so the choice belongs in the pane.
 * Cached artefacts are still kept per kind, so switching kinds never discards paid work.
 */
const MakePane: React.FC<{
  bankId: string;
  bankTitle: string;
  subject?: string;
  questions: QuestionRecord[];
  artifacts: Record<string, ForgeArtifact>;
  onArtifact: (
    kind: ForgeKind,
    artifact: ForgeArtifact,
    meta: { modelUsed?: string; repairNotice?: string | null }
  ) => void;
}> = ({ bankId, bankTitle, subject, questions, artifacts, onArtifact }) => {
  const [kind, setKind] = useState<ForgeKind>('study_guide');
  const current = MAKE_KINDS.find((k) => k.kind === kind) ?? MAKE_KINDS[0];

  return (
    <div className="flex flex-col h-full min-h-0 bg-sheet">
      <div className="shrink-0 px-3 sm:px-6 py-2.5 border-b-2 border-ink bg-white">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="What to make">
          {MAKE_KINDS.map(({ kind: k, label }) => {
            const active = kind === k;
            const KindIcon = MAKE_KIND_ICONS[k] ?? Wand2;
            return (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setKind(k)}
                className={`shrink-0 h-9 px-3 border border-ink shadow-tack press-tack font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer ${active
                  ? 'bg-ink text-white'
                  : 'bg-white text-ink hover:bg-magenta-tint hover:text-magenta'
                  }`}
              >
                <KindIcon
                  className={`w-3.5 h-3.5 ${active ? 'text-magenta-bright' : 'text-magenta'}`}
                />
                {label}
                {artifacts[k] && (
                  <Check
                    className={`w-3 h-3 ${active ? 'text-emerald-bright' : 'text-emerald'}`}
                    aria-label="Saved"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>
      <GeneratedPane
        key={kind}
        kind={kind}
        bankId={bankId}
        bankTitle={bankTitle}
        subject={subject}
        questions={questions}
        emptyHint={current.hint}
        buttonLabel={current.button}
        artifact={artifacts[kind] ?? null}
        onArtifact={(artifact, meta) => onArtifact(kind, artifact, meta)}
      />
    </div>
  );
};

const GeneratedPane: React.FC<{
  kind: ForgeKind;
  bankId: string;
  bankTitle: string;
  subject?: string;
  questions: QuestionRecord[];
  emptyHint: string;
  buttonLabel: string;
  /** Cached artefact for this bank+kind, owned by the workspace so it survives tool switches. */
  artifact: ForgeArtifact | null;
  onArtifact: (
    artifact: ForgeArtifact,
    meta: { modelUsed?: string; repairNotice?: string | null }
  ) => void;
}> = ({
  kind,
  bankId,
  bankTitle,
  subject,
  questions,
  emptyHint,
  buttonLabel,
  artifact,
  onArtifact
}) => {
    const [pdfNotice, setPdfNotice] = useState<string | null>(null);
    const navigate = useNavigate();
    const [repairNotice, setRepairNotice] = useState<string | null>(null);
    const { isLoading: loading, runWithLoading } = useAsyncLoading();
    const [error, setError] = useState<string | null>(null);
    const [hasKey, setHasKey] = useState<boolean | null>(null);
    const [model, setModel] = useState(DEFAULT_MODEL_ID);

    useEffect(() => {
      let cancelled = false;
      (async () => {
        const settings = await db.settings.get('default');
        if (!cancelled && settings?.preferredModel) setModel(settings.preferredModel);
        const key = await getDecryptedOpenRouterApiKey();
        if (!cancelled) setHasKey(Boolean(key));
      })();
      return () => {
        cancelled = true;
      };
    }, []);

    const usable = useMemo(
      () => questions.filter((q) => q.questionText && q.questionText.trim().length > 10),
      [questions]
    );

    const generate = async () => {
      setError(null);
      await runWithLoading(async (waitMinDelay) => {
        try {
          const apiKey = await getDecryptedOpenRouterApiKey();
          if (!apiKey) {
            await waitMinDelay();
            setHasKey(false);
            setError('This needs your own OpenRouter API key. Add one in Settings.');
            return;
          }
          const {
            ok,
            data,
            error: err
          } = await safeFetchJson<{
            artifact?: ForgeArtifact;
            costUsd?: number;
            modelUsed?: string;
            repaired?: boolean;
            repairStrategy?: string;
            degraded?: boolean;
          }>('/api/study-forge', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'X-OpenRouter-Key': apiKey },
            body: JSON.stringify({
              kind,
              model,
              bankTitle,
              subject,
              outputLanguage: getDisplayLang() === 'both' ? 'both' : getDisplayLang(),
              questions: usable.slice(0, 40).map((q) => ({
                topic: q.topic,
                difficulty: q.difficulty,
                serialCode: q.serialCode,
                questionText: q.questionText,
                correctAnswer: q.correctAnswer,
                formula: q.steps?.find((s) => s.formula)?.formula,
                steps: q.steps?.map((s) => ({ title: s.title, explanation: s.explanation })),
                eli5: q.eli5Spec?.analogyBody,
                commonTrap: q.eli5Spec?.commonTrap
              }))
            })
          });
          if (!ok || !data?.artifact) throw new Error(err || 'The model returned nothing usable.');

          if (data.costUsd && data.costUsd > 0) {
            await addBankCost(bankId, data.costUsd);
          }

          await waitMinDelay();
          // A salvaged reply is usually truncated, so the artefact may be missing its tail.
          const notice =
            data.repaired && data.repairStrategy === 'truncated'
              ? 'The model stopped early, so this may be incomplete. Regenerate for the full version.'
              : null;
          setRepairNotice(notice);
          onArtifact(data.artifact, {
            modelUsed: data.modelUsed,
            repairNotice: notice
          });
        } catch (err) {
          await waitMinDelay();
          setError(err instanceof Error ? err.message : 'Generation failed.');
        }
      });
    };

    if (usable.length === 0) {
      return (
        <div className="p-6 bg-sheet h-full flex items-center justify-center">
          <div className="max-w-md w-full bg-white border-2 border-ink shadow-lift p-6 text-center space-y-2">
            <div className="w-10 h-10 mx-auto bg-magenta-tint border border-ink shadow-tack flex items-center justify-center text-magenta">
              <Wand2 className="w-5 h-5" />
            </div>
            <EmptyNote className="text-xs leading-relaxed">{emptyHint}</EmptyNote>
          </div>
        </div>
      );
    }

    const KindIcon = MAKE_KIND_ICONS[kind] ?? Wand2;
    const kindLabel = MAKE_KINDS.find((k) => k.kind === kind)?.label ?? 'Study Material';

    return (
      <div className="flex flex-col h-full min-h-0 bg-sheet">
        <div className="px-4 sm:px-6 py-3 border-b border-hairline flex flex-wrap items-center gap-2 shrink-0 bg-white justify-between">
          <div>
            <ModelPicker value={model} onChange={(id) => setModel(id)} variant="compact" bordered />
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="primary"
              size="sm"
              loading={loading}
              loadingText="Generating…"
              leftIcon={<Wand2 className="w-3.5 h-3.5" />}
              disabled={hasKey === false}
              title={
                hasKey === false
                  ? 'Add your OpenRouter key first — the link below explains how.'
                  : undefined
              }
              onClick={() => void generate()}
              className="px-3.5 py-2"
            >
              {artifact ? 'Regenerate' : buttonLabel}
            </Button>
            <Button
              variant="secondary"
              size="xs"
              leftIcon={<Download className="w-3 h-3" />}
              disabled={!artifact}
              onClick={() =>
                artifact &&
                downloadTextFile(
                  `${bankTitle.replace(/[^\w-]+/g, '-')}-${kind}.md`,
                  artifactToMarkdown(artifact),
                  'text/markdown;charset=utf-8'
                )
              }
              className="px-2.5 py-2"
            >
              Markdown
            </Button>
            {artifact?.kind === 'slide_deck' && (
              <>
                <Button
                  variant="secondary"
                  size="xs"
                  leftIcon={<Download className="w-3 h-3" />}
                  onClick={async () => {
                    const blob = await slideDeckToPptx(artifact);
                    downloadBlob(`${slideDeckFileBase(artifact.title)}.pptx`, blob);
                  }}
                  className="px-2.5 py-2"
                >
                  PPTX
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  leftIcon={<Download className="w-3 h-3" />}
                  onClick={() => {
                    setPdfNotice(
                      openSlideDeckPrint(artifact)
                        ? null
                        : 'Pop-ups are blocked. Allow pop-ups for this site, then try PDF again.'
                    );
                  }}
                  className="px-2.5 py-2"
                >
                  PDF
                </Button>
              </>
            )}
          </div>
          {pdfNotice && (
            <p role="alert" className="px-4 sm:px-5 pb-2.5 text-xs font-semibold text-crimson">
              {pdfNotice}
            </p>
          )}
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="p-4 sm:p-6 space-y-4">
            {hasKey === false && (
              <div className="p-3.5 bg-amber-tint border-2 border-ink shadow-[3px_3px_0px_#18181B] flex items-start gap-2.5">
                <span className="w-6 h-6 bg-amber border border-ink text-white flex items-center justify-center shrink-0">
                  <AlertCircle className="w-3.5 h-3.5" />
                </span>
                <div className="text-xs text-ink leading-relaxed">
                  Generated material uses your own OpenRouter key.{' '}
                  <button
                    type="button"
                    onClick={() => navigate('/settings')}
                    className="underline font-bold text-amber cursor-pointer inline-flex items-center gap-1"
                  >
                    <SettingsIcon className="w-3 h-3" /> Add a key
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div className="p-3.5 bg-crimson-tint border-2 border-ink shadow-[3px_3px_0px_#B91C1C] text-xs text-ink leading-relaxed flex items-start gap-2.5">
                <span className="w-6 h-6 bg-crimson border border-ink text-white flex items-center justify-center shrink-0">
                  <AlertCircle className="w-3.5 h-3.5" />
                </span>
                <span>{error}</span>
              </div>
            )}

            {!artifact && !loading && !error && (
              <div className="bg-white border-2 border-ink shadow-lift p-6 max-w-xl">
                <div className="flex items-start gap-3">
                  <span className="w-9 h-9 bg-magenta-tint border border-ink shadow-tack text-magenta flex items-center justify-center shrink-0">
                    <KindIcon className="w-4 h-4" />
                  </span>
                  <div className="space-y-1.5 min-w-0">
                    <div className="font-serif-exam font-bold text-base text-ink">{kindLabel}</div>
                    <p className="text-xs text-muted leading-relaxed">
                      Generated from the{' '}
                      <strong className="text-ink">{usable.length} questions</strong> in this bank.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {loading && (
              <div className="border-2 border-ink shadow-lift bg-white">
                <LogoLoader
                  size={40}
                  label={`Forging ${MAKE_KINDS.find((k) => k.kind === kind)?.label ?? 'material'}`}
                />
              </div>
            )}

            {repairNotice && (
              <div className="p-3 bg-amber-tint border-2 border-ink shadow-[3px_3px_0px_#18181B] text-xs text-ink leading-relaxed flex items-start justify-between gap-2">
                <span className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber shrink-0 mt-0.5" />
                  <span>{repairNotice}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setRepairNotice(null)}
                  className="min-h-6 inline-flex items-center font-mono-code text-caption font-bold px-2 py-0.5 bg-white border border-ink shadow-press shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {!loading && artifact && (
              <ForgeArtifactView artifact={artifact} bankId={bankId} bankQuestions={questions} />
            )}
          </div>
        </ScrollArea>
      </div>
    );
  };

/** Markdown serialiser shared by the generated panes. */
function artifactToMarkdown(artifact: ForgeArtifact): string {
  switch (artifact.kind) {
    case 'slide_deck':
      return [
        `# ${artifact.title}`,
        '',
        ...artifact.slides.flatMap((s, i) => [
          `## Slide ${i + 1}: ${s.title}`,
          ...s.bullets.map((b) => `- ${b}`),
          s.notes ? `\n_Notes: ${s.notes}_` : '',
          ''
        ])
      ].join('\n');
    case 'mind_map':
      return [
        `# ${artifact.title}`,
        '',
        ...artifact.nodes.map((n) => `${'  '.repeat(Math.min(n.level, 3))}- ${n.label}`)
      ].join('\n');
    case 'report':
    case 'study_guide':
      return `# ${artifact.title}\n\n${artifact.markdown}`;
    case 'flashcards':
      return [
        `# ${artifact.title}`,
        '',
        ...artifact.cards.flatMap((c, i) => [
          `### Card ${i + 1}${c.topic ? ` — ${c.topic}` : ''}`,
          `**Q:** ${c.front}`,
          '',
          `**A:** ${c.back}`,
          ''
        ])
      ].join('\n');
    case 'infographic':
    case 'important_notes':
      return [
        `# ${artifact.title}`,
        '',
        '## Key figures',
        ...artifact.stats.map(
          (s) => `- **${s.label}:** ${s.value}${s.detail ? ` — ${s.detail}` : ''}`
        ),
        '',
        ...artifact.sections.flatMap((s) => [`## ${s.heading}`, s.body, ''])
      ].join('\n');
    default:
      return '';
  }
}

/* -------------------------------------------------------------------------- */
/* Workspace                                                                  */
/* -------------------------------------------------------------------------- */

const RAIL_MIN = 240;
const RAIL_MAX = 380;
const RAIL_DEFAULT = 280;

export const StudyWorkspaceView: React.FC<StudyWorkspaceProps> = ({ bank, questions, onBack }) => {
  const navigate = useNavigate();
  const [tool, setTool] = useState<StudyTool>('flashcards');
  /** The tutor's "close" returns to whatever tool the student came from, not a hard-coded one. */
  const lastToolRef = useRef<StudyTool>('flashcards');
  const openTool = useCallback((next: StudyTool) => {
    setTool((current) => {
      if (current !== 'tutor' && next === 'tutor') lastToolRef.current = current;
      return next;
    });
  }, []);
  /**
   * Generated artefacts live here, not inside each pane: switching tools unmounted the pane and
   * threw the result away, so the student paid for a generation that then vanished.
   */
  const [artifacts, setArtifacts] = useState<Record<string, ForgeArtifact>>({});
  const [, setArtifactNotices] = useState<Record<string, string | null>>({});

  /**
   * Title of the tutor conversation currently open, shown in the section header.
   *
   * The chat panel and its rail live in separate columns, so the title travels via the same
   * `study-chat-open-thread` event that switches the transcript.
   */
  const [activeThreadTitle, setActiveThreadTitle] = useState<string | null>(null);
  /**
   * Mobile conversation drawer.
   *
   * On lg+ the conversation list is the left rail, but that rail is `hidden lg:flex` — on a phone
   * there was no way to see or switch conversations at all. This drawer is the mobile equivalent.
   */
  const [mobileThreadsOpen, setMobileThreadsOpen] = useState(false);
  /** The drawer dialog element itself; it receives focus when the drawer opens. */
  const mobileThreadsDrawerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The chat panel is the only place that knows which transcript is open, so it announces the
    // active thread (with its title) on every switch and every save. Reading the event detail
    // avoids a redundant IndexedDB round-trip per message.
    const onActive = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId?: string | null; title?: string | null }>)
        .detail;
      setActiveThreadTitle(detail?.threadId ? (detail.title ?? null) : null);
    };

    window.addEventListener('study-chat-active-thread', onActive);
    return () => window.removeEventListener('study-chat-active-thread', onActive);
  }, []);

  // Load anything already generated for this bank when the workspace opens.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const kinds: ForgeKind[] = [
        'study_guide',
        'important_notes',
        'slide_deck',
        'mind_map',
        'report',
        'infographic'
      ];
      const loaded: Record<string, ForgeArtifact> = {};
      await Promise.all(
        kinds.map(async (kind) => {
          const record = await loadArtifact(bank.id, kind);
          if (record?.artifact) loaded[kind] = record.artifact;
        })
      );
      if (!cancelled && Object.keys(loaded).length > 0) {
        setArtifacts((prev) => ({ ...loaded, ...prev }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bank.id]);

  const handleArtifact = useCallback(
    (
      kind: ForgeKind,
      artifact: ForgeArtifact,
      meta: { modelUsed?: string; repairNotice?: string | null }
    ) => {
      setArtifacts((prev) => ({ ...prev, [kind]: artifact }));
      setArtifactNotices((prev) => ({ ...prev, [kind]: meta.repairNotice ?? null }));
      // Persist so reopening the tab does not require (or pay for) another generation.
      void saveArtifact({ bankId: bank.id, kind, artifact, modelUsed: meta.modelUsed });
    },
    [bank.id]
  );
  const [railWidth, setRailWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem('study-rail-width'));
    return saved >= RAIL_MIN && saved <= RAIL_MAX ? saved : RAIL_DEFAULT;
  });
  const [railHidden, setRailHidden] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    localStorage.setItem('study-rail-width', String(railWidth));
  }, [railWidth]);

  const startDrag = (e: React.PointerEvent) => {
    dragRef.current = { startX: e.clientX, startWidth: railWidth };
    (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    setRailWidth(Math.min(RAIL_MAX, Math.max(RAIL_MIN, d.startWidth + (e.clientX - d.startX))));
  };
  const endDrag = () => {
    dragRef.current = null;
  };

  /**
   * Keyboard alternative to dragging the tools-rail handle: ArrowLeft/ArrowRight nudge the rail
   * ±16px (right widens, matching the pointer drag direction), Home/End jump to the min/max.
   * stopPropagation keeps the flashcards' global ←/→ card navigation from also firing while the
   * handle has focus.
   */
  const handleRailKeyDown = (e: React.KeyboardEvent) => {
    const clamp = (w: number) => Math.min(RAIL_MAX, Math.max(RAIL_MIN, w));
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      setRailWidth((w) => clamp(w - 16));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      setRailWidth((w) => clamp(w + 16));
    } else if (e.key === 'Home') {
      e.preventDefault();
      e.stopPropagation();
      setRailWidth(RAIL_MIN);
    } else if (e.key === 'End') {
      e.preventDefault();
      e.stopPropagation();
      setRailWidth(RAIL_MAX);
    }
  };

  const activeTool = TOOLS.find((t) => t.id === tool) ?? TOOLS[0];
  const [liveQuestions, setLiveQuestions] = useState<QuestionRecord[]>(questions);
  useEffect(() => {
    setLiveQuestions(questions);
  }, [questions]);
  useEffect(() => {
    const onMasteryUpdated = () => {
      void db.questions
        .where('bankId')
        .equals(bank.id)
        .toArray()
        .then((rows) => {
          if (rows && rows.length > 0) setLiveQuestions(rows);
        })
        .catch(() => { });
    };
    window.addEventListener('study-chat-mastery-updated', onMasteryUpdated);
    return () => window.removeEventListener('study-chat-mastery-updated', onMasteryUpdated);
  }, [bank.id]);

  const topics = Array.from(new Set(liveQuestions.map((q) => q.topic).filter(Boolean)));

  /**
   * The tutor is given the student's real attempt history, not an empty list. Before this, the
   * context always said `recentWrongTopics: []`, so "which topics am I weakest at?" was answered
   * from guesswork even though every question already stores timesSeen/timesWrong.
   */
  const mastery = useMemo(() => summarizeMastery(liveQuestions), [liveQuestions]);
  const masterySummary = useMemo(() => formatMasteryForPrompt(mastery), [mastery]);
  const recentWrongTopics = useMemo(() => mastery.weakestTopics, [mastery]);
  const grouped = (['recall', 'make', 'ask'] as const).map((g) => ({
    group: g,
    tools: TOOLS.filter((t) => t.group === g)
  }));

  /**
   * What the section header shows.
   *
   * A conversation that has no generated name yet must not surface the "New conversation"
   * placeholder in a heading — the tool label reads better until the title arrives.
   */
  const headerTitle =
    tool === 'tutor' && activeThreadTitle && activeThreadTitle !== 'New conversation'
      ? activeThreadTitle
      : activeTool.label;

  /**
   * Closes the mobile drawer when the student switches away from the tutor, and on Escape.
   *
   * Leaving the drawer open over another tool would show a conversation list for a screen that no
   * longer has a transcript.
   */
  useEffect(() => {
    if (tool !== 'tutor') setMobileThreadsOpen(false);
  }, [tool]);

  useEffect(() => {
    if (!mobileThreadsOpen) return;
    const drawer = mobileThreadsDrawerRef.current;
    // The fixed overlay holds both the drawer and its scrim; the Tab trap must cover both,
    // or a Tab from the last control slips out into the page behind the modal.
    const overlay = drawer?.parentElement ?? null;
    // Whatever was focused when the drawer opened is the trigger that opened it (the title
    // bar's Chats button). Keep it so closing can hand focus back if it still exists.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    drawer?.focus();

    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileThreadsOpen(false);
        return;
      }
      if (event.key === 'Tab' && overlay) {
        const focusables = Array.from(
          overlay.querySelectorAll<HTMLElement>(focusableSelector)
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (event.shiftKey && (active === first || active === drawer)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (active === last || active === drawer)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener && opener !== drawer && opener.isConnected) opener.focus();
    };
  }, [mobileThreadsOpen]);

  const ActiveHeaderIcon = activeTool.icon;
  const accuracyPct =
    mastery.totals.accuracy !== null ? Math.round(mastery.totals.accuracy * 100) : null;
  const attemptedQuestions = Math.max(0, mastery.totals.questions - mastery.totals.unseen);

  return (
    <main className="h-dvh flex flex-col" style={{ ['--study-rail' as string]: `${railWidth}px` }}>
      <div className="flex-1 min-h-0 flex flex-col bg-white overflow-hidden">
        {/* Title bar — the exam booklet's ink header, so both modes read as the same product. */}
        <div className="shrink-0 bg-panel border-b-2 border-ink">
          <div className="px-4 sm:px-6 py-3 flex flex-col gap-2.5">
            {/* Row 1 — where am I, plus per-tool actions */}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
                <span className="w-8 h-8 bg-magenta border border-ink shadow-tack text-white inline-flex items-center justify-center shrink-0">
                  <ActiveHeaderIcon className="w-4 h-4" />
                </span>
                <span className="h-8 inline-flex items-center font-mono-code text-xs font-bold px-3 bg-ink border border-ink shadow-[2px_2px_0px_#BE185D] text-booklet tabular-nums">
                  STUDY
                </span>
                <div className="flex min-w-0 flex-col leading-tight pl-0.5">
                  <span className="font-serif-exam font-bold text-base text-ink truncate">
                    {headerTitle}
                  </span>
                  <span className="font-mono-code text-xs text-pencil truncate">
                    {bank.code} · {questions.length} questions · {topics.length} topics
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {tool === 'tutor' && (
                  <button
                    type="button"
                    onClick={() => setMobileThreadsOpen(true)}
                    aria-expanded={mobileThreadsOpen}
                    aria-controls="mobile-threads-drawer"
                    className={cn(
                      'h-8 px-2.5 border border-ink shadow-tack press-tack bg-white hover:bg-magenta-tint-deep font-mono-code text-xs font-bold text-ink inline-flex items-center gap-1.5 cursor-pointer',
                      railHidden ? '' : 'lg:hidden'
                    )}
                  >
                    <MessagesSquare className="w-3.5 h-3.5 text-magenta" /> Chats
                  </button>
                )}
                <button
                  type="button"
                  onClick={onBack}
                  className="h-8 px-3 border border-ink shadow-tack press-tack font-mono-code text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer bg-white text-ink hover:bg-magenta-tint"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Bank
                </button>
                <button
                  type="button"
                  onClick={() => setRailHidden((h) => !h)}
                  title={railHidden ? 'Show study tools' : 'Hide study tools'}
                  aria-pressed={railHidden}
                  className="hidden lg:inline-flex h-8 px-3 border border-ink shadow-tack press-tack font-mono-code text-xs font-bold items-center gap-1.5 whitespace-nowrap cursor-pointer bg-white text-ink hover:bg-magenta-tint"
                >
                  {railHidden ? (
                    <PanelLeftOpen className="w-3.5 h-3.5 text-magenta" />
                  ) : (
                    <PanelLeftClose className="w-3.5 h-3.5 text-muted" />
                  )}
                  {railHidden ? 'Show tools' : 'Hide tools'}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="flex-1 min-h-0 flex">
          {/* Left rail: tools first — always visible, so the tutor never steals the navigation —
              and the conversation list becomes a second section of the same rail while the tutor
              is open. "Hide tools" collapses both; the title bar's Chats button keeps
              conversations reachable in every state. */}
          {!railHidden && (
            <nav
              aria-label="Study tools"
              className="hidden lg:flex flex-col w-[var(--study-rail)] shrink-0 bg-booklet border-r-2 border-ink min-h-0"
            >
              {tool === 'tutor' ? (
                // Tutor is open: the tools collapse to one-line rows that always fit, so there is
                // no nested scroll area and the conversation list gets the rest of the rail.
                <div className="shrink-0 p-2.5 space-y-2.5 border-b border-hairline">
                  {grouped.map(({ group, tools }) => (
                    <div key={group} className="space-y-1">
                      <div className="px-1 font-mono-code text-caption font-bold text-pencil uppercase tracking-wider">
                        {GROUP_LABEL[group]}
                      </div>
                      {tools.map((t) => {
                        const Icon = t.icon;
                        const active = tool === t.id;
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => openTool(t.id)}
                            aria-current={active ? 'true' : undefined}
                            title={t.blurb}
                            className={`w-full h-9 px-2 border flex items-center gap-2 text-left cursor-pointer transition-colors ${active
                              ? 'bg-magenta-tint border-magenta text-magenta'
                              : 'bg-white border-ink text-ink hover:bg-magenta-tint'
                              }`}
                          >
                            <Icon
                              className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-magenta' : 'text-ink'}`}
                            />
                            <span className="font-mono-code text-xs font-bold truncate">
                              {t.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              ) : (
                <ScrollArea className="flex-1 min-h-0">
                  <div className="p-3 space-y-4">
                    {grouped.map(({ group, tools }) => (
                      <div key={group} className="space-y-1.5">
                        <div className="px-1 flex items-center gap-2 font-mono-code text-caption font-bold text-pencil uppercase tracking-wider">
                          <span>{GROUP_LABEL[group]}</span>
                          <span className="flex-1 h-px bg-hairline" aria-hidden="true" />
                        </div>
                        <div className="space-y-2">
                          {tools.map((t) => {
                            const Icon = t.icon;
                            const active = tool === t.id;
                            return (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => openTool(t.id)}
                                aria-current={active ? 'true' : undefined}
                                title={t.blurb}
                                className={`group w-full text-left border p-2.5 flex items-center gap-2.5 cursor-pointer transition-colors ${active
                                  ? 'bg-magenta-tint border-ink border-l-magenta shadow-[3px_3px_0px_#18181B]'
                                  : 'bg-white border-ink border-l-ink shadow-tack hover:bg-magenta-tint hover:border-l-magenta'
                                  }`}
                              >
                                <span
                                  className={`w-7 h-7 shrink-0 border border-ink flex items-center justify-center transition-colors ${active
                                    ? 'bg-magenta text-white'
                                    : 'bg-booklet text-ink group-hover:bg-magenta group-hover:text-white'
                                    }`}
                                >
                                  <Icon className="w-3.5 h-3.5" />
                                </span>
                                <span
                                  className={`flex-1 min-w-0 flex items-center justify-between gap-1 font-mono-code text-xs font-bold ${active ? 'text-magenta' : 'text-ink'
                                    }`}
                                >
                                  <span className="truncate">{t.label}</span>
                                  {active && (
                                    <span
                                      className="w-2 h-2 bg-magenta border border-ink shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}

              {tool === 'tutor' ? (
                <div className="flex-1 min-h-0 border-t border-hairline">
                  <StudyChatThreadsRail
                    bankId={bank.id}
                    bankTitle={bank.title}
                    embedded
                    onOpenThread={() => setMobileThreadsOpen(false)}
                  />
                </div>
              ) : (
                <div className="p-3 border-t border-hairline shrink-0">
                  <div className="bg-white border border-ink shadow-tack p-2.5 space-y-2">
                    {/* <div className="flex items-center justify-end gap-2 font-mono-code text-caption font-bold">
                      <span className="px-1.5 py-0.5 bg-magenta-tint border border-ink text-magenta tabular-nums">
                        {accuracyPct !== null ? `${accuracyPct}% acc` : 'Not practised'}
                      </span>
                    </div> */}
                    <div className="w-full h-1.5 bg-panel border border-ink overflow-hidden">
                      <div
                        className="h-full bg-emerald transition-[width]"
                        style={{
                          width: `${mastery.totals.questions > 0 ? Math.round((attemptedQuestions / mastery.totals.questions) * 100) : 0}%`
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between font-mono-code text-caption text-muted tabular-nums">
                      <span>
                        {attemptedQuestions}/{mastery.totals.questions} seen
                      </span>
                      <span>{Object.keys(artifacts).length}/6 forged</span>
                    </div>
                  </div>
                </div>
              )}
            </nav>
          )}

          {/* Resizer */}
          {!railHidden && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize study tools"
              aria-valuenow={railWidth}
              aria-valuemin={RAIL_MIN}
              aria-valuemax={RAIL_MAX}
              tabIndex={0}
              title="Drag to resize · double-click to reset · Arrow keys to resize, Home/End for min/max"
              onPointerDown={startDrag}
              onPointerMove={onDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onDoubleClick={() => setRailWidth(RAIL_DEFAULT)}
              onKeyDown={handleRailKeyDown}
              className="group relative hidden lg:block w-1.5 shrink-0 cursor-col-resize touch-none before:absolute before:inset-y-0 before:-left-2.5 before:-right-2.5 before:content-[''] after:absolute after:inset-y-0 after:left-[-2px] after:w-[2px] after:bg-transparent hover:after:bg-magenta focus-visible:after:bg-magenta focus-visible:outline-none"
            />
          )}

          {/* Right: the active view */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            {/* Mobile tool switcher — uses shadcn ScrollArea */}
            <div className="lg:hidden shrink-0 px-2 py-2 border-b border-hairline bg-booklet">
              <ScrollArea className="w-full whitespace-nowrap">
                <div className="flex gap-1.5 py-0.5 px-0.5">
                  {TOOLS.map((t) => {
                    const Icon = t.icon;
                    const active = tool === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTool(t.id)}
                        className={`shrink-0 h-10 px-3 border border-ink shadow-tack font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${active ? 'bg-ink text-white' : 'bg-white text-ink hover:bg-magenta-tint'
                          }`}
                      >
                        <Icon
                          className={`w-3.5 h-3.5 ${active ? 'text-magenta-bright' : 'text-magenta'}`}
                        />{' '}
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              </ScrollArea>
            </div>

            <div className="flex-1 min-h-0">
              {tool === 'flashcards' && (
                <FlashcardsPane questions={liveQuestions} bankTitle={bank.title} bankId={bank.id} />
              )}
              {tool === 'make' && (
                <MakePane
                  bankId={bank.id}
                  bankTitle={bank.title}
                  subject={bank.subject}
                  questions={liveQuestions}
                  artifacts={artifacts}
                  onArtifact={handleArtifact}
                />
              )}
              {tool === 'tutor' && (
                <div className="h-full flex flex-col">
                  <div className="shrink-0 px-3 py-1.5 bg-white flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/banks/${bank.id}/chat`)}
                      title="Open the full-page chat"
                      className="min-h-6 px-2 py-1 bg-white border border-ink shadow-tack press-tack font-mono-code text-caption font-bold text-ink hover:bg-magenta-tint inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Maximize2 className="w-3 h-3 text-magenta" /> Full chat
                    </button>
                  </div>
                  <div className="flex-1 min-h-0">
                    <StudyChatPanel
                      item={null}
                      bankId={bank.id}
                      bankTitle={bank.title}
                      subject={bank.subject}
                      topics={topics}
                      recentWrongTopics={recentWrongTopics}
                      masterySummary={masterySummary}
                      displayLanguage={getDisplayLang()}
                      answerRevealed={false}
                      onClose={() => openTool(lastToolRef.current)}
                      hideHeader
                      hideThreadControls
                      bankQuestions={liveQuestions}
                      onPractiseTopic={(topics) => {
                        // Hand the topics to the setup screen through the URL so the flow survives a
                        // reload, and so the student can adjust the exam before starting it.
                        const params = new URLSearchParams();
                        params.set('topics', topics.join('|'));
                        navigate(`/banks/${bank.id}/setup?${params.toString()}`);
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/*
        Mobile conversation drawer.
        Mounted next to the shell rather than inside the rail, because the rail is desktop-only.
        Selecting a thread closes the drawer so the student lands straight in the transcript.
      */}
      {mobileThreadsOpen && tool === 'tutor' && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div
            id="mobile-threads-drawer"
            ref={mobileThreadsDrawerRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Conversations"
            className="w-[85vw] max-w-[320px] h-full bg-booklet border-r-2 border-ink shadow-[4px_0px_0px_#18181B] flex flex-col min-h-0"
          >
            <div className="shrink-0 h-11 px-3 flex items-center justify-between border-b-2 border-ink bg-ink text-white">
              <span className="font-mono-code text-xs font-bold flex items-center gap-2">
                <span className="w-5 h-5 bg-magenta border border-white/30 flex items-center justify-center">
                  <MessagesSquare className="w-3 h-3" />
                </span>
                Conversations
              </span>
              <button
                type="button"
                onClick={() => setMobileThreadsOpen(false)}
                aria-label="Close conversations"
                className="h-7 w-7 border border-white/30 grid place-items-center text-white hover:bg-pencil cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0">
              <StudyChatThreadsRail
                bankId={bank.id}
                bankTitle={bank.title}
                onBack={() => {
                  setMobileThreadsOpen(false);
                  openTool(lastToolRef.current);
                }}
                // Closing on selection is the point of the drawer: pick a chat, read it.
                onOpenThread={() => setMobileThreadsOpen(false)}
              />
            </div>
          </div>

          {/* Scrim. Tapping outside closes, which is the gesture people expect from a drawer. */}
          <button
            type="button"
            aria-label="Close conversations"
            onClick={() => setMobileThreadsOpen(false)}
            className="flex-1 bg-ink/45 cursor-pointer"
          />
        </div>
      )}
    </main>
  );
};

/** Kept for the generated panes that render inside a scroll container. */
export { };
