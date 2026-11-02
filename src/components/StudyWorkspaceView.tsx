import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Layers,
  BookOpen,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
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
import type { QuestionBankRecord, QuestionRecord } from '../db/database';
import { db, getDecryptedOpenRouterApiKey } from '../db/database';
import type { ForgeArtifact, ForgeKind } from '../../worker/tools/studyForge';
import {
  buildLocalFlashcards,
  flashcardsToAnkiTsv,
  groupByTopic,
  loadSavedChatFlashcards
} from '../lib/flashcards';

import { loadArtifact, saveArtifact } from '../lib/artifactStore';
import { formatMasteryForPrompt, summarizeMastery } from '../lib/mastery';
import { cn, safeFetchJson } from '../lib/utils';
import { downloadTextFile } from '../lib/download';
import { downloadBlob, openSlideDeckPrint, slideDeckFileBase, slideDeckToPptx } from '../lib/slideExport';
import { DEFAULT_MODEL_ID } from '../lib/aiPricing';
import { getDisplayLang } from '../lib/lang';
import { ForgeArtifactView } from './ForgeArtifactViews';
import { MathText } from './MathText';
import { Button, CustomSelect, LogoLoader, ModelPicker, useAsyncLoading } from './ui';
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
  const [savedChatCards, setSavedChatCards] = useState(() => loadSavedChatFlashcards(bankId));
  useEffect(() => {
    setSavedChatCards(loadSavedChatFlashcards(bankId));
    const onSaved = () => setSavedChatCards(loadSavedChatFlashcards(bankId));
    window.addEventListener('study-chat-flashcards-saved', onSaved);
    return () => window.removeEventListener('study-chat-flashcards-saved', onSaved);
  }, [bankId]);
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
      <div className="p-6 bg-[#F8F8FA] h-full flex items-center justify-center">
        <div className="max-w-md w-full bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] p-6 text-center space-y-2">
          <div className="w-10 h-10 mx-auto bg-[#FDF2F8] border border-[#18181B] shadow-[2px_2px_0px_#18181B] flex items-center justify-center text-[#BE185D]">
            <Layers className="w-5 h-5" />
          </div>
          <div className="font-serif-exam font-bold text-base text-[#18181B]">
            No flashcards available yet
          </div>
          <p className="text-xs text-[#52525B] leading-relaxed">
            This bank has no questions that can be turned into flashcards yet.
          </p>
        </div>
      </div>
    );
  }

  const progressPct = visible.length > 0 ? Math.round(((position + 1) / visible.length) * 100) : 0;

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#F8F8FA]">
      {/* Toolbar — uses CustomSelect for topic filtering so topic names are never cut off */}
      <div className="px-3 sm:px-6 py-2.5 border-b-2 border-[#18181B] shrink-0 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex items-center h-8 px-2.5 bg-[#18181B] border border-[#18181B] shadow-[2px_2px_0px_#BE185D] text-white font-mono-code text-[11px] font-bold uppercase tracking-wider shrink-0">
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
                className="h-8 px-2.5 bg-[#FDF2F8] hover:bg-[#FCE7F3] border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-mono-code text-xs font-bold text-[#BE185D] inline-flex items-center gap-1 shrink-0 cursor-pointer transition-all"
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
              className="h-11 sm:h-8 px-3 sm:px-2.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] hover:bg-[#FDF2F8] font-mono-code text-xs font-bold text-[#18181B] flex items-center gap-1.5 cursor-pointer transition-all"
            >
              <Shuffle className="w-3.5 h-3.5 text-[#BE185D]" />
              <span className="hidden sm:inline">Shuffle</span>
            </button>
            <button
              type="button"
              onClick={reset}
              aria-label="Reset progress"
              title="Reset progress"
              className="h-11 sm:h-8 px-3 sm:px-2.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] hover:bg-[#FDF2F8] font-mono-code text-xs font-bold text-[#18181B] flex items-center gap-1.5 cursor-pointer transition-all"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#52525B]" />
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
              className="h-11 sm:h-8 px-3 sm:px-2.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] hover:bg-[#FDF2F8] font-mono-code text-xs font-bold text-[#18181B] flex items-center gap-1.5 cursor-pointer transition-all"
            >
              <Download className="w-3.5 h-3.5 text-[#15803D]" />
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
                  <span className="px-2.5 py-1 bg-[#FDF2F8] border border-[#18181B] shadow-[2px_2px_0px_#18181B] text-[#BE185D] font-bold uppercase truncate max-w-[60%]">
                    {current.topic}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] text-[#18181B] font-bold tabular-nums">
                      {position + 1} / {visible.length}
                    </span>
                    <span className="px-2 py-0.5 bg-[#DCFCE7] border border-[#18181B] shadow-[2px_2px_0px_#18181B] text-[#15803D] font-bold tabular-nums">
                      ✓ {known.size}
                    </span>
                  </div>
                </div>
                <div className="w-full h-2 bg-white border border-[#18181B] overflow-hidden">
                  <div
                    className="h-full bg-[#BE185D] transition-all duration-300"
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
                  className="relative block w-full h-[min(52vh,350px)] min-h-[240px] cursor-pointer text-left [transform-style:preserve-3d] transition-transform duration-500 ease-out motion-reduce:transition-none outline-none"
                  style={{ transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)' }}
                >
                  {/* Front — prompt */}
                  <div
                    className="absolute inset-0 bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] flex flex-col [backface-visibility:hidden] overflow-hidden"
                    aria-hidden={flipped}
                  >
                    <div className="px-5 py-2.5 bg-[#F4F4F6] border-b-2 border-[#18181B] flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 bg-[#BE185D] border border-[#18181B] text-white flex items-center justify-center">
                          <Layers className="w-3 h-3" />
                        </span>
                        <span className="font-mono-code text-[11px] font-bold text-[#18181B] tracking-wider uppercase">
                          {current.kind === 'answer' ? 'RECALL THE ANSWER' : 'RECALL THE REASONING'}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 bg-white border border-[#18181B] font-mono-code text-[11px] font-bold text-[#BE185D] inline-flex items-center gap-1">
                        <Rotate3d className="w-3 h-3" /> FLIP
                      </span>
                    </div>

                    <ScrollArea className="flex-1 min-h-0 px-5 sm:px-7 py-4">
                      <div className="font-serif-exam text-base sm:text-base leading-relaxed text-[#18181B]">
                        <MathText text={current.front} />
                      </div>
                    </ScrollArea>

                    <div className="px-5 py-2.5 bg-[#FAFAFA] border-t border-[#D4D4D8] flex items-center justify-between font-mono-code text-[11px] text-[#52525B] shrink-0">
                      <span>Tap card or press <kbd className="px-1.5 py-0.5 bg-white border border-[#18181B] font-bold text-[#18181B]">Space</kbd> to flip</span>
                      <span className="hidden sm:inline">Use <kbd className="px-1 py-0.5 bg-white border border-[#18181B] font-bold text-[#18181B]">←</kbd> <kbd className="px-1 py-0.5 bg-white border border-[#18181B] font-bold text-[#18181B]">→</kbd> keys</span>
                    </div>
                  </div>

                  {/* Back — answer */}
                  <div
                    className="absolute inset-0 bg-[#F0FDF4] border-2 border-[#18181B] shadow-[4px_4px_0px_#15803D] flex flex-col [backface-visibility:hidden] [transform:rotateY(180deg)] overflow-hidden"
                    aria-hidden={!flipped}
                  >
                    <div className="px-5 py-2.5 bg-[#DCFCE7] border-b-2 border-[#18181B] flex items-center justify-between gap-2 shrink-0">
                      <div className="flex items-center gap-2 font-mono-code text-[11px] font-bold text-[#15803D] uppercase tracking-wider">
                        <span className="w-5 h-5 bg-[#15803D] border border-[#18181B] text-white flex items-center justify-center">
                          <Check className="w-3 h-3" />
                        </span>
                        VERIFIED ANSWER
                      </div>
                      <span className="px-2 py-0.5 bg-white border border-[#18181B] font-mono-code text-[11px] font-bold text-[#15803D] inline-flex items-center gap-1">
                        <Rotate3d className="w-3 h-3" /> QUESTION
                      </span>
                    </div>

                    <ScrollArea className="flex-1 min-h-0 px-5 sm:px-7 py-4">
                      <div className="text-sm sm:text-base leading-relaxed text-[#18181B]">
                        <MathText text={current.back} />
                      </div>
                    </ScrollArea>

                    <div className="px-5 py-2.5 bg-[#DCFCE7]/60 border-t border-[#15803D]/30 font-mono-code text-[11px] text-[#15803D] font-semibold shrink-0">
                      Did you recall this accurately? Mark it below to track your session progress.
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
                  className="h-11 lg:h-10 px-4 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] hover:bg-[#FDF2F8] font-mono-code text-xs font-bold text-[#18181B] flex items-center gap-1.5 cursor-pointer shrink-0 transition-all"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span className="hidden sm:inline">Back</span>
                </button>

                <button
                  type="button"
                  onClick={markKnown}
                  className="flex-1 h-11 lg:h-10 px-4 bg-[#15803D] hover:bg-[#166534] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                >
                  <Check className="w-4 h-4" /> I knew this
                </button>

                <button
                  type="button"
                  onClick={() => goTo(position + 1)}
                  aria-label="Next card"
                  className="h-11 lg:h-10 px-4 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer shrink-0 transition-all"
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
  );
};

/* -------------------------------------------------------------------------- */
/* AI-generated material                                                      */
/* -------------------------------------------------------------------------- */

const MAKE_KINDS: Array<{ kind: ForgeKind; label: string; button: string; hint: string }> = [
  { kind: 'study_guide', label: 'Study Guide', button: 'Generate study guide', hint: 'Add questions to this bank to generate a study guide.' },
  { kind: 'important_notes', label: 'Important Notes', button: 'Generate notes', hint: 'Add questions to this bank to generate important notes.' },
  { kind: 'slide_deck', label: 'Slide Deck', button: 'Generate slides', hint: 'Add questions to this bank to generate a slide deck.' },
  { kind: 'mind_map', label: 'Mind Map', button: 'Generate mind map', hint: 'Add questions to this bank to generate a mind map.' },
  { kind: 'report', label: 'Report', button: 'Generate report', hint: 'Add questions to this bank to generate a report.' },
  { kind: 'infographic', label: 'Infographic', button: 'Generate infographic', hint: 'Add questions to this bank to generate an infographic.' },
  { kind: 'lesson', label: 'Interactive Lesson', button: 'Generate lesson', hint: 'Add questions to this bank to generate an interactive lesson with embedded quizzes.' }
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
  onArtifact: (kind: ForgeKind, artifact: ForgeArtifact, meta: { modelUsed?: string; repairNotice?: string | null }) => void;
}> = ({ bankId, bankTitle, subject, questions, artifacts, onArtifact }) => {
  const [kind, setKind] = useState<ForgeKind>('study_guide');
  const current = MAKE_KINDS.find((k) => k.kind === kind) ?? MAKE_KINDS[0];

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#F8F8FA]">
      <div className="shrink-0 px-3 sm:px-6 py-2.5 border-b-2 border-[#18181B] bg-white">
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
                className={`shrink-0 h-9 px-3 border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${active
                  ? 'bg-[#18181B] text-white'
                  : 'bg-white text-[#18181B] hover:bg-[#FDF2F8] hover:text-[#BE185D]'
                  }`}
              >
                <KindIcon className={`w-3.5 h-3.5 ${active ? 'text-[#F472B6]' : 'text-[#BE185D]'}`} />
                {label}
                {artifacts[k] && <Check className={`w-3 h-3 ${active ? 'text-[#4ADE80]' : 'text-[#15803D]'}`} aria-label="Saved" />}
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
  onArtifact: (artifact: ForgeArtifact, meta: { modelUsed?: string; repairNotice?: string | null }) => void;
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
          const { ok, data, error: err } = await safeFetchJson<{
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
            const bank = await db.questionBanks.get(bankId);
            if (bank) {
              await db.questionBanks.put({
                ...bank,
                actualCostUsd: (bank.actualCostUsd || 0) + data.costUsd,
                updatedAt: Date.now()
              });
            }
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
        <div className="p-6 bg-[#F8F8FA] h-full flex items-center justify-center">
          <div className="max-w-md w-full bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] p-6 text-center space-y-2">
            <div className="w-10 h-10 mx-auto bg-[#FDF2F8] border border-[#18181B] shadow-[2px_2px_0px_#18181B] flex items-center justify-center text-[#BE185D]">
              <Wand2 className="w-5 h-5" />
            </div>
            <p className="text-xs text-[#52525B] leading-relaxed">{emptyHint}</p>
          </div>
        </div>
      );
    }

    const KindIcon = MAKE_KIND_ICONS[kind] ?? Wand2;
    const kindLabel = MAKE_KINDS.find((k) => k.kind === kind)?.label ?? 'Study Material';

    return (
      <div className="flex flex-col h-full min-h-0 bg-[#F8F8FA]">
        <div className="px-4 sm:px-6 py-3 border-b border-[#D4D4D8] flex flex-wrap items-center gap-2 shrink-0 bg-white justify-between">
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
              title={hasKey === false ? 'Add your OpenRouter key first — the link below explains how.' : undefined}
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
                    if (!openSlideDeckPrint(artifact)) {
                      window.alert('Allow pop-ups for this site to save the deck as PDF.');
                    }
                  }}
                  className="px-2.5 py-2"
                >
                  PDF
                </Button>
              </>
            )}
          </div>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="p-4 sm:p-6 space-y-4">
            {hasKey === false && (
              <div className="p-3.5 bg-[#FFFBEB] border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] flex items-start gap-2.5">
                <span className="w-6 h-6 bg-[#B45309] border border-[#18181B] text-white flex items-center justify-center shrink-0">
                  <AlertCircle className="w-3.5 h-3.5" />
                </span>
                <div className="text-xs text-[#18181B] leading-relaxed">
                  Generated material uses your own OpenRouter key.{' '}
                  <button
                    type="button"
                    onClick={() => navigate('/settings')}
                    className="underline font-bold text-[#B45309] cursor-pointer inline-flex items-center gap-1"
                  >
                    <SettingsIcon className="w-3 h-3" /> Add a key
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div className="p-3.5 bg-[#FEF2F2] border-2 border-[#18181B] shadow-[3px_3px_0px_#B91C1C] text-xs text-[#18181B] leading-relaxed flex items-start gap-2.5">
                <span className="w-6 h-6 bg-[#B91C1C] border border-[#18181B] text-white flex items-center justify-center shrink-0">
                  <AlertCircle className="w-3.5 h-3.5" />
                </span>
                <span>{error}</span>
              </div>
            )}

            {!artifact && !loading && !error && (
              <div className="bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] p-6 max-w-xl">
                <div className="flex items-start gap-3">
                  <span className="w-9 h-9 bg-[#FDF2F8] border border-[#18181B] shadow-[2px_2px_0px_#18181B] text-[#BE185D] flex items-center justify-center shrink-0">
                    <KindIcon className="w-4 h-4" />
                  </span>
                  <div className="space-y-1.5 min-w-0">
                    <div className="font-serif-exam font-bold text-base text-[#18181B]">
                      {kindLabel}
                    </div>
                    <p className="text-xs text-[#52525B] leading-relaxed">
                      Generates a grounded {kindLabel.toLowerCase()} directly from the{' '}
                      <strong className="text-[#18181B]">{usable.length} questions</strong> in this
                      bank. You only spend tokens when you press Generate, and the result is saved
                      locally in this browser.
                    </p>
                  </div>
                </div>
              </div>
            )}

            {loading && (
              <div className="border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white">
                <LogoLoader
                  size={40}
                  label={`Forging ${MAKE_KINDS.find((k) => k.kind === kind)?.label ?? 'material'}`}
                  sublabel="Synthesizing grounded study material from your question bank…"
                />
              </div>
            )}

            {repairNotice && (
              <div className="p-3 bg-[#FFFBEB] border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] text-xs text-[#18181B] leading-relaxed flex items-start justify-between gap-2">
                <span className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-[#B45309] shrink-0 mt-0.5" />
                  <span>{repairNotice}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setRepairNotice(null)}
                  className="font-mono-code text-[11px] font-bold px-2 py-0.5 bg-white border border-[#18181B] shadow-[1px_1px_0px_#18181B] shrink-0 cursor-pointer"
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
        ...artifact.stats.map((s) => `- **${s.label}:** ${s.value}${s.detail ? ` — ${s.detail}` : ''}`),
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

export const StudyWorkspaceView: React.FC<StudyWorkspaceProps> = ({
  bank,
  questions,
  onBack
}) => {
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
  const [artifactNotices, setArtifactNotices] = useState<Record<string, string | null>>({});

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

  useEffect(() => {
    // The chat panel is the only place that knows which transcript is open, so it announces the
    // active thread (with its title) on every switch and every save. Reading the event detail
    // avoids a redundant IndexedDB round-trip per message.
    const onActive = (event: Event) => {
      const detail = (
        event as CustomEvent<{ threadId?: string | null; title?: string | null }>
      ).detail;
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
    (kind: ForgeKind, artifact: ForgeArtifact, meta: { modelUsed?: string; repairNotice?: string | null }) => {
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
    setRailWidth(
      Math.min(RAIL_MAX, Math.max(RAIL_MIN, d.startWidth + (e.clientX - d.startX)))
    );
  };
  const endDrag = () => {
    dragRef.current = null;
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
    const drawer = document.getElementById('mobile-threads-drawer');
    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    const firstFocusable = drawer?.querySelector<HTMLElement>(focusableSelector);
    firstFocusable?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileThreadsOpen(false);
        return;
      }
      if (event.key === 'Tab' && drawer) {
        const focusables = Array.from(
          drawer.querySelectorAll<HTMLElement>(focusableSelector)
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileThreadsOpen]);


  const ActiveHeaderIcon = activeTool.icon;
  const accuracyPct =
    mastery.totals.accuracy !== null ? Math.round(mastery.totals.accuracy * 100) : null;
  const attemptedQuestions = Math.max(0, mastery.totals.questions - mastery.totals.unseen);

  return (
    <div
      className="p-2 sm:p-3 lg:p-5 h-dvh flex flex-col"
      style={{ ['--study-rail' as string]: `${railWidth}px` }}
    >
      <div className="flex-1 min-h-0 flex flex-col bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] overflow-hidden">
        {/* Title bar — the exam booklet's ink header, so both modes read as the same product. */}
        <div className="shrink-0 bg-[#E4E4E7] border-b-2 border-[#18181B]">
          <div className="px-4 sm:px-6 py-3 flex flex-col gap-2.5">
            {/* Row 1 — where am I, plus per-tool actions */}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
                <span className="w-8 h-8 bg-[#BE185D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] text-white inline-flex items-center justify-center shrink-0">
                  <ActiveHeaderIcon className="w-4 h-4" />
                </span>
                <span className="h-8 inline-flex items-center font-mono-code text-xs font-bold px-3 bg-[#18181B] border border-[#18181B] shadow-[2px_2px_0px_#BE185D] text-[#F4F4F6] tabular-nums">
                  STUDY
                </span>
                <div className="flex min-w-0 flex-col leading-tight pl-0.5">
                  <span className="font-serif-exam font-bold text-base text-[#18181B] truncate">
                    {headerTitle}
                  </span>
                  <span className="font-mono-code text-xs text-[#3F3F46] truncate">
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
                      'h-8 px-2.5 border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] bg-white hover:bg-[#FDF2F8] font-mono-code text-xs font-bold text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer transition-all',
                      railHidden ? '' : 'lg:hidden'
                    )}
                  >
                    <MessagesSquare className="w-3.5 h-3.5 text-[#BE185D]" /> Chats
                  </button>
                )}
                <button
                  type="button"
                  onClick={onBack}
                  className="h-8 px-3 border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-all bg-white text-[#18181B] hover:bg-[#FDF2F8]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Bank
                </button>
                <button
                  type="button"
                  onClick={() => setRailHidden((h) => !h)}
                  title={railHidden ? 'Show study tools' : 'Hide study tools'}
                  aria-pressed={railHidden}
                  className="hidden lg:inline-flex h-8 px-3 border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold items-center gap-1.5 whitespace-nowrap cursor-pointer transition-all bg-white text-[#18181B] hover:bg-[#FDF2F8]"
                >
                  {railHidden ? (
                    <PanelLeftOpen className="w-3.5 h-3.5 text-[#BE185D]" />
                  ) : (
                    <PanelLeftClose className="w-3.5 h-3.5 text-[#52525B]" />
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
              className="hidden lg:flex flex-col w-[var(--study-rail)] shrink-0 bg-[#F4F4F6] border-r border-[#18181B] min-h-0"
            >
              {tool === 'tutor' ? (
                // Tutor is open: the tools collapse to one-line rows that always fit, so there is
                // no nested scroll area and the conversation list gets the rest of the rail.
                <div className="shrink-0 p-2.5 space-y-2.5 border-b border-[#D4D4D8]">
                  {grouped.map(({ group, tools }) => (
                    <div key={group} className="space-y-1">
                      <div className="px-1 font-mono-code text-[11px] font-bold text-[#3F3F46] uppercase tracking-wider">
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
                              ? 'bg-[#FDF2F8] border-[#BE185D] text-[#BE185D]'
                              : 'bg-white border-[#18181B] text-[#18181B] hover:bg-[#FDF2F8]'
                              }`}
                          >
                            <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-[#BE185D]' : 'text-[#18181B]'}`} />
                            <span className="font-mono-code text-xs font-bold truncate">{t.label}</span>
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
                      <div className="px-1 flex items-center gap-2 font-mono-code text-[11px] font-bold text-[#3F3F46] uppercase tracking-wider">
                        <span>{GROUP_LABEL[group]}</span>
                        <span className="flex-1 h-px bg-[#D4D4D8]" aria-hidden="true" />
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
                              className={`group w-full text-left border border-l-4 p-2.5 flex items-start gap-2.5 cursor-pointer transition-all ${active
                                ? 'bg-[#FDF2F8] border-[#18181B] border-l-[#BE185D] shadow-[3px_3px_0px_#18181B]'
                                : 'bg-white border-[#18181B] border-l-[#18181B] shadow-[2px_2px_0px_#18181B] hover:bg-[#FDF2F8] hover:border-l-[#BE185D]'
                                }`}
                            >
                              <span
                                className={`w-7 h-7 shrink-0 border border-[#18181B] flex items-center justify-center transition-colors ${active
                                  ? 'bg-[#BE185D] text-white'
                                  : 'bg-[#F4F4F6] text-[#18181B] group-hover:bg-[#BE185D] group-hover:text-white'
                                  }`}
                              >
                                <Icon className="w-3.5 h-3.5" />
                              </span>
                              <span className="min-w-0 flex-1">
                                <span
                                  className={`flex items-center justify-between gap-1 font-mono-code text-xs font-bold ${active ? 'text-[#BE185D]' : 'text-[#18181B]'
                                    }`}
                                >
                                  <span className="truncate">{t.label}</span>
                                  {active && (
                                    <span className="w-2 h-2 bg-[#BE185D] border border-[#18181B] shrink-0" aria-hidden="true" />
                                  )}
                                </span>
                                <span className="block text-xs text-[#3F3F46] leading-snug mt-0.5">
                                  {t.blurb}
                                </span>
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
                <div className="flex-1 min-h-0 border-t-2 border-[#18181B]">
                  <StudyChatThreadsRail
                    bankId={bank.id}
                    bankTitle={bank.title}
                    embedded
                    onOpenThread={() => setMobileThreadsOpen(false)}
                  />
                </div>
              ) : (
                <div className="p-3 border-t border-[#D4D4D8] shrink-0">
                  <div className="bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] p-2.5 space-y-2">
                    <div className="flex items-center justify-between font-mono-code text-[11px] font-bold">
                      <span className="text-[#18181B] uppercase tracking-wider">Bank Progress</span>
                      <span className="px-1.5 py-0.5 bg-[#FDF2F8] border border-[#18181B] text-[#BE185D] tabular-nums">
                        {accuracyPct !== null ? `${accuracyPct}% acc` : 'Not practised'}
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-[#E4E4E7] border border-[#18181B] overflow-hidden">
                      <div
                        className="h-full bg-[#15803D] transition-all"
                        style={{
                          width: `${mastery.totals.questions > 0 ? Math.round((attemptedQuestions / mastery.totals.questions) * 100) : 0}%`
                        }}
                      />
                    </div>
                    <div className="flex items-center justify-between font-mono-code text-[11px] text-[#52525B] tabular-nums">
                      <span>{attemptedQuestions}/{mastery.totals.questions} seen</span>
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
              title="Drag to resize · double-click to reset"
              onPointerDown={startDrag}
              onPointerMove={onDrag}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onDoubleClick={() => setRailWidth(RAIL_DEFAULT)}
              className="hidden lg:block w-1.5 shrink-0 cursor-col-resize bg-[#18181B] hover:bg-[#BE185D] transition-colors touch-none"
            />
          )}

          {/* Right: the active view */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            {/* Mobile tool switcher — uses shadcn ScrollArea */}
            <div className="lg:hidden shrink-0 px-2 py-2 border-b-2 border-[#18181B] bg-[#F4F4F6]">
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
                        className={`shrink-0 h-10 px-3 border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${active
                          ? 'bg-[#18181B] text-white'
                          : 'bg-white text-[#18181B] hover:bg-[#FDF2F8]'
                          }`}
                      >
                        <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#F472B6]' : 'text-[#BE185D]'}`} /> {t.label}
                      </button>
                    );
                  })}
                </div>
              </ScrollArea>
            </div>

            <div className="flex-1 min-h-0">
              {tool === 'flashcards' && (
                <FlashcardsPane
                  questions={liveQuestions}
                  bankTitle={bank.title}
                  bankId={bank.id}
                />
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
            role="dialog"
            aria-modal="true"
            aria-label="Conversations"
            className="w-[85vw] max-w-[320px] h-full bg-[#F4F4F6] border-r-2 border-[#18181B] shadow-[4px_0px_0px_#18181B] flex flex-col min-h-0"
          >
            <div className="shrink-0 h-11 px-3 flex items-center justify-between border-b-2 border-[#18181B] bg-[#18181B] text-white">
              <span className="font-mono-code text-xs font-bold flex items-center gap-2">
                <span className="w-5 h-5 bg-[#BE185D] border border-white/30 flex items-center justify-center">
                  <MessagesSquare className="w-3 h-3" />
                </span>
                Conversations
              </span>
              <button
                type="button"
                onClick={() => setMobileThreadsOpen(false)}
                aria-label="Close conversations"
                className="h-7 w-7 border border-white/30 grid place-items-center text-white hover:bg-[#3F3F46] cursor-pointer"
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
            className="flex-1 bg-[#18181B]/45 cursor-pointer"
          />
        </div>
      )}
    </div>
  );
};

/** Kept for the generated panes that render inside a scroll container. */
export { };
