import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Layers,
  BookOpen,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Shuffle,
  RotateCcw,
  Download,
  Loader2,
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
import { buildLocalFlashcards, flashcardsToAnkiTsv, groupByTopic } from '../lib/flashcards';
import { loadArtifact, saveArtifact } from '../lib/artifactStore';
import { formatMasteryForPrompt, summarizeMastery } from '../lib/mastery';
import { safeFetchJson } from '../lib/utils';
import { downloadTextFile } from '../lib/download';
import { DEFAULT_MODEL_ID } from '../lib/aiPricing';
import { getDisplayLang } from '../lib/lang';
import { ForgeArtifactView } from './ForgeArtifactViews';
import { MathText } from './MathText';
import { ModelPicker } from './ui/ModelPicker';
import { StudyChatPanel } from './StudyChatPanel';
import { StudyChatThreadsRail } from './StudyChatThreadsRail';
import { ScrollArea } from '@/components/ui/scroll-area';

interface StudyWorkspaceProps {
  bank: QuestionBankRecord;
  questions: QuestionRecord[];
  onBack: () => void;
}

type StudyTool =
  | 'flashcards'
  | 'guide'
  | 'notes'
  | 'slide_deck'
  | 'mind_map'
  | 'report'
  | 'infographic'
  | 'tutor';

interface ToolDefinition {
  id: StudyTool;
  label: string;
  blurb: string;
  icon: React.ComponentType<{ className?: string }>;
  group: 'recall' | 'guides' | 'artefacts' | 'ask';
}

/**
 * Each Forge artefact is its own destination rather than a choice inside one panel: students
 * think "make me a mind map", not "open the forge, then pick mind map".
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
    id: 'guide',
    label: 'Study Guide',
    blurb: 'A structured revision guide for this bank.',
    icon: BookOpen,
    group: 'guides'
  },
  {
    id: 'notes',
    label: 'Important Notes',
    blurb: 'The formulas and traps that cost marks.',
    icon: AlertTriangle,
    group: 'guides'
  },
  {
    id: 'slide_deck',
    label: 'Slide Deck',
    blurb: 'A presentable deck with speaker notes.',
    icon: Presentation,
    group: 'artefacts'
  },
  {
    id: 'mind_map',
    label: 'Mind Map',
    blurb: 'The topic graph, from the centre outward.',
    icon: Network,
    group: 'artefacts'
  },
  {
    id: 'report',
    label: 'Report',
    blurb: 'A written study report with a checklist.',
    icon: FileText,
    group: 'artefacts'
  },
  {
    id: 'infographic',
    label: 'Infographic',
    blurb: 'Key numbers on a one-pager.',
    icon: BarChart3,
    group: 'artefacts'
  },
  {
    id: 'tutor',
    label: 'Ask Tutor Q',
    blurb: 'Ask about this bank in your own words.',
    icon: MessageCircle,
    group: 'ask'
  }
];

const GROUP_LABEL: Record<ToolDefinition['group'], string> = {
  recall: 'Recall',
  guides: 'Revision',
  artefacts: 'Make',
  ask: 'Ask'
};

/* -------------------------------------------------------------------------- */
/* Flashcards: a real flip card                                               */
/* -------------------------------------------------------------------------- */

const FlashcardsPane: React.FC<{ questions: QuestionRecord[]; bankTitle: string }> = ({
  questions,
  bankTitle
}) => {
  const cards = useMemo(() => buildLocalFlashcards(questions), [questions]);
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

  // Keyboard: space flips, arrows move. Ignored while typing anywhere else.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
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
      <div className="p-6 text-sm text-[#52525B]">
        This bank has no questions that can be turned into flashcards yet.
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Toolbar — on phones the topic chips become one scrollable row and the action buttons
          drop to icons, so the card and its controls stay above the fold. */}
      <div className="px-3 sm:px-6 py-2 sm:py-3 border-b border-[#D4D4D8] shrink-0 bg-white">
        <div className="flex items-center justify-between gap-2">
          <div className="-mx-1 px-1 flex-1 min-w-0 overflow-x-auto">
            <div className="flex items-center gap-1.5 font-mono-code text-[11px] w-max">
              {[{ topic: 'all', cards }, ...topics].slice(0, 6).map((t) => {
                const key = t.topic;
                const active = topicFilter === key;
                const count =
                  'cards' in t && Array.isArray((t as any).cards)
                    ? (t as any).cards.length
                    : (t as any).cards;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setTopicFilter(key);
                      setPosition(0);
                      setFlipped(false);
                    }}
                    className={`shrink-0 px-2.5 py-1.5 border font-bold cursor-pointer max-w-[170px] truncate ${active
                        ? 'bg-[#18181B] text-white border-[#18181B]'
                        : 'bg-white border-[#D4D4D8] text-[#3F3F46] hover:border-[#18181B]'
                      }`}
                  >
                    {key === 'all' ? 'All' : key} ({count})
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={shuffle}
              aria-label="Shuffle cards"
              title="Shuffle cards"
              className="h-8 px-2 bg-white border border-[#D4D4D8] hover:border-[#18181B] font-mono-code text-[11px] font-bold text-[#3F3F46] flex items-center gap-1 cursor-pointer"
            >
              <Shuffle className="w-3 h-3" />
              <span className="hidden sm:inline">Shuffle</span>
            </button>
            <button
              type="button"
              onClick={reset}
              aria-label="Reset progress"
              title="Reset progress"
              className="h-8 px-2 bg-white border border-[#D4D4D8] hover:border-[#18181B] font-mono-code text-[11px] font-bold text-[#3F3F46] flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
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
              className="h-8 px-2 bg-white border border-[#D4D4D8] hover:border-[#18181B] font-mono-code text-[11px] font-bold text-[#3F3F46] flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span className="hidden sm:inline">Anki</span>
            </button>
          </div>
        </div>
      </div>

      {/* Card stage */}
      <div className="flex-1 min-h-0 flex flex-col items-center justify-center p-3 sm:p-8 gap-3 sm:gap-4 overflow-y-auto">
        {current && (
          <>
            <div className="w-full max-w-xl flex items-center justify-between font-mono-code text-[10px] text-[#71717A] shrink-0">
              <span className="px-1.5 py-0.5 bg-[#FDF2F8] border border-[#BE185D] text-[#BE185D] font-bold uppercase truncate max-w-[60%]">
                {current.topic}
              </span>
              <span className="tabular-nums">
                {position + 1} / {visible.length} · {known.size} known
              </span>
            </div>

            {/* The flip card itself: two faces on a shared 3D axis. */}
            <div className="w-full max-w-xl [perspective:1600px] shrink-0">
              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                aria-label={flipped ? 'Show the prompt again' : 'Flip to reveal the answer'}
                className="relative block w-full h-[min(52vh,340px)] min-h-[220px] cursor-pointer text-left [transform-style:preserve-3d] transition-transform duration-500 ease-out motion-reduce:transition-none"
                style={{ transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)' }}
              >
                {/* Front — prompt */}
                <div
                  className="absolute inset-0 bg-white border-2 border-[#18181B] p-5 sm:p-7 flex flex-col [backface-visibility:hidden]"
                  aria-hidden={flipped}
                >
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="font-mono-code text-[10px] font-bold text-[#52525B]">
                      {current.kind === 'answer' ? 'RECALL THE ANSWER' : 'RECALL THE REASONING'}
                    </span>
                    <Rotate3d className="w-3.5 h-3.5 text-[#BE185D]" />
                  </div>
                  <div className="flex-1 overflow-y-auto font-serif-exam text-[15px] sm:text-base leading-relaxed text-[#18181B]">
                    <MathText text={current.front} />
                  </div>
                  <div className="pt-3 border-t border-[#E4E4E7] font-mono-code text-[10px] text-[#71717A]">
                    Click, or press Space, to flip
                  </div>
                </div>

                {/* Back — answer */}
                <div
                  className="absolute inset-0 bg-[#F0FDF4] border-2 border-[#15803D] p-5 sm:p-7 flex flex-col [backface-visibility:hidden] [transform:rotateY(180deg)]"
                  aria-hidden={!flipped}
                >
                  <div className="flex items-center gap-1.5 mb-3 font-mono-code text-[10px] font-bold text-[#15803D]">
                    <Check className="w-3.5 h-3.5" /> ANSWER
                  </div>
                  <div className="flex-1 overflow-y-auto text-[14px] sm:text-[15px] leading-relaxed text-[#18181B]">
                    <MathText text={current.back} />
                  </div>
                  <div className="pt-3 border-t border-[#15803D]/30 font-mono-code text-[10px] text-[#15803D]">
                    Did you get it? Use the buttons below.
                  </div>
                </div>
              </button>
            </div>

            {/* Controls — 44px tall on touch so they are easy to hit with a thumb. */}
            <div className="w-full max-w-xl flex items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => goTo(position - 1)}
                aria-label="Previous card"
                className="h-11 lg:h-9 px-3 bg-white border border-[#18181B] hover:bg-[#F4F4F6] font-mono-code text-xs font-bold text-[#18181B] flex items-center gap-1 cursor-pointer shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
                <span className="hidden sm:inline">Back</span>
              </button>

              <button
                type="button"
                onClick={markKnown}
                className="flex-1 h-11 lg:h-9 px-3 bg-[#15803D] hover:bg-[#166534] text-white font-mono-code text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4" /> I knew this
              </button>

              <button
                type="button"
                onClick={() => goTo(position + 1)}
                aria-label="Next card"
                className="h-11 lg:h-9 px-3 bg-[#BE185D] hover:bg-[#9D174D] text-white font-mono-code text-xs font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <span className="hidden sm:inline">Next</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/* AI-generated material                                                      */
/* -------------------------------------------------------------------------- */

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
    const [loading, setLoading] = useState(false);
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
      setLoading(true);
      try {
        const apiKey = await getDecryptedOpenRouterApiKey();
        if (!apiKey) {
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
        // A salvaged reply is usually truncated, so the artefact may be missing its tail.
        setRepairNotice(
          data.repaired && data.repairStrategy === 'truncated'
            ? 'The model stopped early, so this may be incomplete. Regenerate for the full version.'
            : null
        );
        onArtifact(data.artifact, {
          modelUsed: data.modelUsed,
          repairNotice:
            data.repaired && data.repairStrategy === 'truncated'
              ? 'The model stopped early, so this may be incomplete. Regenerate for the full version.'
              : null
        });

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
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Generation failed.');
      } finally {
        setLoading(false);
      }
    };

    if (usable.length === 0) {
      return <div className="p-6 text-sm text-[#52525B]">{emptyHint}</div>;
    }

    return (
      <div className="flex flex-col h-full min-h-0">
        <div className="px-4 sm:px-6 py-3 border-b border-[#D4D4D8] flex flex-wrap items-center gap-2 shrink-0 bg-white justify-between">
          <div className="flex-1 min-w-[200px] max-w-[280px]">
            <ModelPicker value={model} onChange={(id) => setModel(id)} variant="compact" bordered />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void generate()}
              disabled={loading}
              className="px-3 py-2 bg-[#BE185D] hover:bg-[#9D174D] disabled:opacity-50 text-white font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Wand2 className="w-3.5 h-3.5" />
              )}
              {artifact ? 'Regenerate' : buttonLabel}
            </button>
            <button
              type="button"
              onClick={() => artifact && downloadTextFile(`${bankTitle.replace(/[^\w-]+/g, '-')}-${kind}.md`, artifactToMarkdown(artifact), 'text/markdown;charset=utf-8')}
              disabled={!artifact}
              className="px-2 py-2 bg-white border border-[#D4D4D8] hover:border-[#18181B] disabled:opacity-40 font-mono-code text-[11px] font-bold text-[#3F3F46] flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3" /> Markdown
            </button>
          </div>
        </div>

        <ScrollArea className="flex-1 min-h-0">
          <div className="p-4 sm:p-6 space-y-3">
            {hasKey === false && (
              <div className="p-3 bg-[#FFFBEB] border border-[#B45309] flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-[#B45309] shrink-0 mt-0.5" />
                <div className="text-[11px] text-[#18181B] leading-relaxed">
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
              <div className="p-3 bg-[#FEF2F2] border border-[#B91C1C] text-[11px] text-[#18181B] leading-relaxed flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 text-[#B91C1C] shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {!artifact && !loading && !error && (
              <p className="text-xs text-[#52525B] leading-relaxed max-w-[60ch]">
                Generates from the {usable.length} questions in this bank. Nothing is generated
                until you press the button, so no tokens are spent by opening this page.
              </p>
            )}

            {repairNotice && (
              <div className="p-2.5 bg-[#FFFBEB] border border-[#B45309] text-[11px] text-[#18181B] leading-relaxed flex items-start justify-between gap-2">
                <span className="flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 text-[#B45309] shrink-0 mt-0.5" />
                  <span>{repairNotice}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setRepairNotice(null)}
                  className="font-mono-code text-[10px] underline shrink-0 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {artifact && <ForgeArtifactView artifact={artifact} />}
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
  const topics = Array.from(new Set(questions.map((q) => q.topic).filter(Boolean)));

  /**
   * The tutor is given the student's real attempt history, not an empty list. Before this, the
   * context always said `recentWrongTopics: []`, so "which topics am I weakest at?" was answered
   * from guesswork even though every question already stores timesSeen/timesWrong.
   */
  const mastery = useMemo(() => summarizeMastery(questions), [questions]);
  const masterySummary = useMemo(() => formatMasteryForPrompt(mastery), [mastery]);
  const recentWrongTopics = useMemo(() => mastery.weakestTopics, [mastery]);
  const grouped = (['recall', 'guides', 'artefacts', 'ask'] as const).map((g) => ({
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
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileThreadsOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileThreadsOpen]);

  return (
    <div
      className="p-2 sm:p-3 lg:p-5 h-screen flex flex-col"
      style={{ ['--study-rail' as string]: `${railWidth}px` }}
    >
      <div className="flex-1 min-h-0 flex flex-col bg-white border border-[#18181B] overflow-hidden">
        {/* Title bar — the exam booklet's ink header, so both modes read as the same product. */}
        <div className="shrink-0 bg-[#E4E4E7] border-b border-[#18181B]">
          <div className="px-4 sm:px-6 py-3 flex flex-col gap-2.5">
            {/* Row 1 — where am I, plus per-tool actions */}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
                <span className="h-8 inline-flex items-center font-mono-code text-xs font-bold px-3 bg-[#18181B] text-[#F4F4F6] tabular-nums">
                  STUDY
                </span>
                <div className="flex min-w-0 flex-col leading-tight">
                  <span className="font-serif-exam font-bold text-base text-[#18181B] truncate">
                    {activeTool.label}
                  </span>
                  <span className="font-mono-code text-[11px] text-[#71717A] truncate">
                    {bank.code} · {questions.length} questions
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onBack}
                  className="h-8 px-3 border font-mono-code text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors bg-white border-[#18181B] text-[#18181B] hover:bg-[#FDF2F8]"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Bank
                </button>
                <button
                  type="button"
                  onClick={() => setRailHidden((h) => !h)}
                  title={railHidden ? 'Show study tools' : 'Hide study tools'}
                  aria-pressed={railHidden}
                  className="hidden lg:inline-flex h-8 px-3 border font-mono-code text-xs font-semibold items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors bg-white border-[#18181B] text-[#18181B] hover:bg-[#FDF2F8]"
                >
                  {railHidden ? (
                    <PanelLeftOpen className="w-3.5 h-3.5" />
                  ) : (
                    <PanelLeftClose className="w-3.5 h-3.5" />
                  )}
                  {railHidden ? 'Show tools' : 'Hide tools'}
                </button>
              </div>
            </div>

          </div>
        </div>

        <div className="flex-1 min-h-0 flex">
          {/* Left rail: tools — replaced by the conversation list while the tutor is open, so the
              student can read the answer and switch conversations in the same column. */}
          {!railHidden && (
            <nav
              aria-label="Study tools"
              className="hidden lg:flex flex-col w-[var(--study-rail)] shrink-0 bg-[#F4F4F6] border-r border-[#18181B] min-h-0"
            >
              {tool === 'tutor' ? (
                <StudyChatThreadsRail
                  bankId={bank.id}
                  bankTitle={bank.title}
                  onBack={() => setTool('flashcards')}
                />
              ) : (<ScrollArea className="flex-1 min-h-0">
                <div className="p-2 space-y-3">
                  {grouped.map(({ group, tools }) => (
                    <div key={group}>
                      <div className="px-2 pb-1 font-mono-code text-[9px] font-bold text-[#71717A] uppercase tracking-wider">
                        {GROUP_LABEL[group]}
                      </div>
                      <div className="space-y-1">
                        {tools.map((t) => {
                          const Icon = t.icon;
                          const active = tool === t.id;
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => setTool(t.id)}
                              aria-current={active ? 'true' : undefined}
                              className={`w-full text-left border-l-2 pl-2.5 pr-2 py-2 flex items-start gap-2 cursor-pointer transition-colors ${active
                                ? 'bg-[#FDF2F8] border-l-[#BE185D] text-[#BE185D]'
                                : 'bg-transparent border-l-transparent hover:bg-white hover:border-l-[#D4D4D8]'
                                }`}
                            >
                              <Icon
                                className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${active ? 'text-[#BE185D]' : 'text-[#52525B]'
                                  }`}
                              />
                              <span className="min-w-0 flex-1">
                                <span
                                  className={`flex items-center justify-between gap-1 font-mono-code text-[11px] font-bold ${active ? 'text-[#BE185D]' : 'text-[#18181B]'
                                    }`}
                                >
                                  <span className="truncate">{t.label}</span>
                                  {active && (
                                    <span className="w-1.5 h-1.5 bg-[#BE185D] shrink-0" aria-hidden="true" />
                                  )}
                                </span>
                                <span className="block text-[10px] text-[#52525B] leading-snug mt-0.5">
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
            {/* Mobile tool switcher */}
            <div className="lg:hidden shrink-0 px-2 py-2 border-b border-[#D4D4D8] bg-[#F4F4F6] overflow-x-auto">
              <div className="flex gap-1.5">
                {TOOLS.map((t) => {
                  const Icon = t.icon;
                  const active = tool === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTool(t.id)}
                      className={`shrink-0 h-11 px-2.5 border font-mono-code text-[10px] font-bold flex items-center gap-1 cursor-pointer ${active
                        ? 'bg-[#18181B] text-white border-[#18181B]'
                        : 'bg-white border-[#D4D4D8] text-[#3F3F46]'
                        }`}
                    >
                      <Icon className="w-3.5 h-3.5" /> {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Section header — mirrors the exam's question subheader strip. While the tutor is
                open it shows the conversation title, so the student knows which thread is active.
                A conversation still waiting for its generated name keeps the tool's own label
                rather than flashing the "New conversation" placeholder here. */}
            <div className="shrink-0 px-4 sm:px-6 py-2.5 border-b border-[#D4D4D8] bg-white flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h1 className="font-serif-exam text-base sm:text-lg font-bold text-[#18181B] truncate">
                  {headerTitle}
                </h1>
                <p className="text-[11px] text-[#52525B] mt-0.5">
                  {tool === 'tutor' && headerTitle !== activeTool.label
                    ? activeTool.label
                    : activeTool.blurb}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {/* Mobile-only: the conversation list lives in a drawer, because the left rail is
                    desktop-only. Without this trigger a phone could read a transcript but never
                    switch to another one. */}
                {tool === 'tutor' && (
                  <button
                    type="button"
                    onClick={() => setMobileThreadsOpen(true)}
                    aria-expanded={mobileThreadsOpen}
                    aria-controls="mobile-threads-drawer"
                    className="lg:hidden h-8 px-2.5 border border-[#18181B] bg-white hover:bg-[#FDF2F8] font-mono-code text-[11px] font-bold text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <MessagesSquare className="w-3.5 h-3.5" />
                    Chats
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 min-h-0">
              {tool === 'flashcards' && (
                <FlashcardsPane questions={questions} bankTitle={bank.title} />
              )}
              {tool === 'guide' && (
                <GeneratedPane
                  kind="study_guide"
                  bankId={bank.id}
                  bankTitle={bank.title}
                  subject={bank.subject}
                  questions={questions}
                  emptyHint="Add questions to this bank to generate a study guide."
                  buttonLabel="Generate study guide"
                  artifact={artifacts["study_guide"] ?? null}
                  onArtifact={(_a, meta) => handleArtifact("study_guide", _a, meta)}
                />
              )}
              {tool === 'notes' && (
                <GeneratedPane
                  kind="important_notes"
                  bankId={bank.id}
                  bankTitle={bank.title}
                  subject={bank.subject}
                  questions={questions}
                  emptyHint="Add questions to this bank to generate important notes."
                  buttonLabel="Generate notes"
                  artifact={artifacts["important_notes"] ?? null}
                  onArtifact={(_a, meta) => handleArtifact("important_notes", _a, meta)}
                />
              )}
              {tool === 'slide_deck' && (
                <GeneratedPane
                  kind="slide_deck"
                  bankId={bank.id}
                  bankTitle={bank.title}
                  subject={bank.subject}
                  questions={questions}
                  emptyHint="Add questions to this bank to generate a slide deck."
                  buttonLabel="Generate slide deck"
                  artifact={artifacts["slide_deck"] ?? null}
                  onArtifact={(_a, meta) => handleArtifact("slide_deck", _a, meta)}
                />
              )}
              {tool === 'mind_map' && (
                <GeneratedPane
                  kind="mind_map"
                  bankId={bank.id}
                  bankTitle={bank.title}
                  subject={bank.subject}
                  questions={questions}
                  emptyHint="Add questions to this bank to generate a mind map."
                  buttonLabel="Generate mind map"
                  artifact={artifacts["mind_map"] ?? null}
                  onArtifact={(_a, meta) => handleArtifact("mind_map", _a, meta)}
                />
              )}
              {tool === 'report' && (
                <GeneratedPane
                  kind="report"
                  bankId={bank.id}
                  bankTitle={bank.title}
                  subject={bank.subject}
                  questions={questions}
                  emptyHint="Add questions to this bank to generate a report."
                  buttonLabel="Generate report"
                  artifact={artifacts["report"] ?? null}
                  onArtifact={(_a, meta) => handleArtifact("report", _a, meta)}
                />
              )}
              {tool === 'infographic' && (
                <GeneratedPane
                  kind="infographic"
                  bankId={bank.id}
                  bankTitle={bank.title}
                  subject={bank.subject}
                  questions={questions}
                  emptyHint="Add questions to this bank to generate an infographic."
                  buttonLabel="Generate infographic"
                  artifact={artifacts["infographic"] ?? null}
                  onArtifact={(_a, meta) => handleArtifact("infographic", _a, meta)}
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
                  onClose={() => setTool('flashcards')}
                  hideHeader
                  hideThreadControls
                  bankQuestions={questions}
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

        {/* Footer strip — the exam's ink bar, so both modes close the same way */}
        <div className="shrink-0 px-4 sm:px-5 py-2.5 bg-[#E4E4E7] border-t border-[#18181B] flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono-code text-[11px] text-[#3F3F46]">
            {activeTool.label}
            <span className="mx-1.5 text-[#A1A1AA]">·</span>
            <span className="text-[#52525B]">{questions.length} questions in this bank</span>
          </span>
          <button
            type="button"
            onClick={onBack}
            className="h-8 px-3 bg-white border border-[#18181B] hover:bg-[#F4F4F6] font-mono-code text-xs font-semibold text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to bank
          </button>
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
            className="w-[85vw] max-w-[320px] h-full bg-[#F4F4F6] border-r border-[#18181B] flex flex-col min-h-0"
          >
            <div className="shrink-0 h-11 px-2 flex items-center justify-between border-b border-[#18181B] bg-white">
              <span className="font-mono-code text-[11px] font-bold text-[#18181B]">
                Conversations
              </span>
              <button
                type="button"
                onClick={() => setMobileThreadsOpen(false)}
                aria-label="Close conversations"
                className="h-9 w-9 grid place-items-center text-[#18181B] hover:bg-[#FDF2F8] cursor-pointer"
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
                  setTool('flashcards');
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
