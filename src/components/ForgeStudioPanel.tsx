import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Presentation,
  Network,
  FileText,
  Layers,
  BarChart3,
  BookOpen,
  Check,
  Download,
  AlertCircle,
  Settings as SettingsIcon,
  Wand2
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import type { ForgeArtifact, ForgeKind } from '../../worker/tools/studyForge';
import type { QuestionRecord } from '../db/database';
import { db, getDecryptedOpenRouterApiKey } from '../db/database';
import { addBankCost } from '../lib/bankStats';
import { safeFetchJson } from '../lib/utils';
import { DEFAULT_MODEL_ID } from '../lib/aiPricing';
import { Button, LogoLoader, ModelPicker, useAsyncLoading } from './ui';
import { ForgeArtifactView } from './ForgeArtifactViews';
import { getDisplayLang, scriptAttrs } from '../lib/lang';
import { downloadTextFile } from '../lib/download';
import { loadArtifact, saveArtifact } from '../lib/artifactStore';
import {
  downloadBlob,
  openSlideDeckPrint,
  slideDeckFileBase,
  slideDeckToPptx
} from '../lib/slideExport';
import { enumLabel } from '../lib/labels';

interface ForgeStudioPanelProps {
  bankId: string;
  bankTitle: string;
  subject?: string;
  questions: QuestionRecord[];
  onClose?: () => void;
  /** When embedded in the Study workspace the outer page already supplies the frame. */
  embedded?: boolean;
}

const KINDS: Array<{
  id: ForgeKind;
  label: string;
  blurb: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'slide_deck',
    label: 'Slide Deck',
    blurb: 'A presentable deck: 6–12 slides with speaker notes.',
    icon: Presentation
  },
  {
    id: 'mind_map',
    label: 'Mind Map',
    blurb: 'Topic graph you can trace from the central idea outward.',
    icon: Network
  },
  {
    id: 'report',
    label: 'Report',
    blurb: 'A written study report with worked examples and a checklist.',
    icon: FileText
  },
  {
    id: 'flashcards',
    label: 'Flashcards',
    blurb: 'Atomic prompt/answer pairs for quick recall.',
    icon: Layers
  },
  {
    id: 'infographic',
    label: 'Infographic',
    blurb: 'Key numbers and short sections laid out as a one-pager.',
    icon: BarChart3
  },
  {
    id: 'lesson',
    label: 'Interactive Lesson',
    blurb: 'A guided lesson with embedded quizzes — answers update your real progress.',
    icon: BookOpen
  }
];

/** Serialises an artefact to Markdown so any kind can leave the app. */
export function artifactToMarkdown(artifact: ForgeArtifact): string {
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
    case 'lesson':
      return [
        `# ${artifact.title}`,
        '',
        ...artifact.sections.flatMap((sec) => [
          `## ${sec.title}`,
          '',
          // The pe:quiz fences ride along so the exported Markdown keeps its practice blocks.
          sec.markdown,
          ''
        ])
      ].join('\n');
    default:
      return '';
  }
}

export const ForgeStudioPanel: React.FC<ForgeStudioPanelProps> = ({
  bankId,
  bankTitle,
  subject,
  questions,
  onClose,
  embedded = false
}) => {
  const navigate = useNavigate();
  const [kind, setKind] = useState<ForgeKind>('slide_deck');
  const [model, setModel] = useState(DEFAULT_MODEL_ID);
  const [focus, setFocus] = useState('');
  const { isLoading: isRunning, runWithLoading } = useAsyncLoading();
  /**
   * One artefact per kind, saved on this device (the same store and keys as the Study
   * workspace's Make pane). Generations from the bank page used to live only in this state, so
   * closing the panel threw away work the student had paid for.
   */
  const [artifacts, setArtifacts] = useState<Partial<Record<ForgeKind, ForgeArtifact>>>({});
  const artifact = artifacts[kind] ?? null;
  /** The kind being generated right now (the student may look at another tile meanwhile). */
  const [runningKind, setRunningKind] = useState<ForgeKind | null>(null);
  /** Set once the student picks a tile, so restoring saved work never overrides their choice. */
  const pickedKindRef = useRef(false);
  /** Kinds whose artefact is really stored on this device (loaded, or saved successfully). */
  const [savedKinds, setSavedKinds] = useState<ReadonlySet<ForgeKind>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [hasKey, setHasKey] = useState<boolean | null>(null);

  // Reopening the panel lists what was already made for this bank and opens the newest one.
  useEffect(() => {
    if (!bankId) return;
    let cancelled = false;
    void (async () => {
      const loaded: Partial<Record<ForgeKind, ForgeArtifact>> = {};
      let newest: { kind: ForgeKind; at: number } | null = null;
      await Promise.all(
        KINDS.map(async ({ id }) => {
          const record = await loadArtifact(bankId, id);
          if (!record?.artifact || record.artifact.kind !== id) return;
          loaded[id] = record.artifact;
          if (!newest || record.createdAt > newest.at) newest = { kind: id, at: record.createdAt };
        })
      );
      if (cancelled) return;
      setArtifacts((prev) => ({ ...loaded, ...prev }));
      setSavedKinds((prev) => new Set([...prev, ...(Object.keys(loaded) as ForgeKind[])]));
      const latest = newest as { kind: ForgeKind; at: number } | null;
      if (latest && !pickedKindRef.current) setKind(latest.kind);
    })();
    return () => {
      cancelled = true;
    };
  }, [bankId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const settings = await db.settings.get('default');
      if (!cancelled && settings?.preferredModel) setModel(settings.preferredModel);
      // An undecryptable saved key counts as no key, instead of an unhandled rejection.
      const key = await getDecryptedOpenRouterApiKey().catch(() => '');
      if (!cancelled) setHasKey(Boolean(key));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Only questions that can actually ground an artefact.
  const usableQuestions = useMemo(
    () => questions.filter((q) => q.questionText && q.questionText.trim().length > 10),
    [questions]
  );

  const handleGenerate = async () => {
    setError(null);
    // Offline, the request fails with a bare "Failed to fetch"; say what is wrong instead.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setError(
        "You're offline. Connect to the internet to make new material — anything already saved still opens offline."
      );
      return;
    }
    // The previous result stays on screen (and saved) until the new one arrives, so a failed
    // regeneration no longer erases work that was already paid for.
    const requestedKind = kind;
    setRunningKind(requestedKind);
    await runWithLoading(async (waitMinDelay) => {
      try {
        const apiKey = await getDecryptedOpenRouterApiKey().catch(() => '');
        if (!apiKey) {
          await waitMinDelay();
          setHasKey(false);
          setError('Study Forge needs your own OpenRouter API key. Add one in Settings.');
          return;
        }

        const {
          ok,
          status,
          data,
          error: err
        } = await safeFetchJson<{
          artifact?: ForgeArtifact;
          costUsd?: number;
          modelUsed?: string;
        }>('/api/study-forge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-OpenRouter-Key': apiKey },
          body: JSON.stringify({
            kind: requestedKind,
            model,
            bankTitle,
            subject,
            outputLanguage: getDisplayLang() === 'both' ? 'both' : getDisplayLang(),
            focus: focus.trim() || undefined,
            questions: usableQuestions.slice(0, 40).map((q) => ({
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

        if (!ok || !data?.artifact) {
          // status 0 is a dropped connection: the browser's "Failed to fetch" says nothing.
          throw new Error(
            status === 0
              ? "Couldn't reach the server. Check your internet connection, then try again."
              : err || 'The model did not return a usable artefact.'
          );
        }

        if (data.costUsd && data.costUsd > 0) {
          await addBankCost(bankId, data.costUsd);
        }

        await waitMinDelay();
        const made = data.artifact;
        setArtifacts((prev) => ({ ...prev, [requestedKind]: made }));
        // Saved per bank + kind, so reopening the panel (or the Study workspace) shows it again
        // without paying for another generation. Failures are logged by the store, never thrown.
        if (bankId) {
          void saveArtifact({
            bankId,
            kind: requestedKind,
            artifact: made,
            modelUsed: data.modelUsed
          }).then((stored) => {
            setSavedKinds((prev) => {
              const next = new Set(prev);
              if (stored) next.add(requestedKind);
              else next.delete(requestedKind);
              return next;
            });
          });
        }
      } catch (err) {
        await waitMinDelay();
        setError(err instanceof Error ? err.message : 'Study Forge failed.');
      } finally {
        setRunningKind(null);
      }
    });
  };

  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const [pptxBusy, setPptxBusy] = useState(false);

  const handleDownload = () => {
    if (!artifact) return;
    downloadTextFile(
      `${bankTitle.replace(/[^\w-]+/g, '-').toLowerCase()}-${artifact.kind}.md`,
      artifactToMarkdown(artifact),
      'text/markdown;charset=utf-8'
    );
  };

  return (
    <div
      className={
        embedded
          ? 'bg-sheet flex flex-col'
          : 'border-2 border-ink shadow-lift bg-sheet flex flex-col'
      }
    >
      {!embedded && (
        <div className="px-5 py-3.5 bg-ink text-booklet flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Wand2 className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-serif-exam text-sm sm:text-base font-bold">Study Forge</h2>
              <div className="font-mono-code text-xs text-border min-w-0 break-words">
                {usableQuestions.length} questions from{' '}
                <span {...scriptAttrs(bankTitle)}>{bankTitle}</span>
              </div>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 bg-sheet text-ink hover:bg-magenta-tint border border-ink font-mono-code text-xs font-bold cursor-pointer shrink-0"
            >
              Close
            </button>
          )}
        </div>
      )}

      <div className="p-4 space-y-4">
        {/* Artefact picker. A tile with saved work says so, and opening it shows that work. */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {KINDS.map((k) => {
            const Icon = k.icon;
            const active = kind === k.id;
            const saved = savedKinds.has(k.id) && Boolean(artifacts[k.id]);
            return (
              <button
                key={k.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  // Picking a tile never clears a result: each kind keeps its own saved
                  // artefact, and handleGenerate replaces it only when a new one arrives.
                  pickedKindRef.current = true;
                  setKind(k.id);
                  setError(null);
                }}
                className={`p-2.5 border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-magenta-tint border-magenta'
                    : 'bg-sheet border-hairline hover:border-ink'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <Icon
                    className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-magenta' : 'text-muted'}`}
                    aria-hidden
                  />
                  <span
                    className={`font-mono-code text-xs font-bold ${
                      active ? 'text-magenta' : 'text-ink'
                    }`}
                  >
                    {k.label}
                  </span>
                  {saved && (
                    <span className="ml-auto shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 bg-white border border-hairline font-mono-code text-xs font-bold text-pencil">
                      <Check className="w-3 h-3" aria-hidden /> Saved
                    </span>
                  )}
                </div>
                {/* Visible on every device (it was a hover-only title tooltip). */}
                <p className="mt-1 text-xs text-muted leading-relaxed">{k.blurb}</p>
              </button>
            );
          })}
        </div>

        {/* Model + focus */}
        <div className="space-y-2">
          <ModelPicker value={model} onChange={(id) => setModel(id)} bordered />
          <label htmlFor="forge-focus-input" className="block text-sm font-bold text-ink">
            Focus (optional)
          </label>
          <input
            id="forge-focus-input"
            type="text"
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            placeholder="e.g. focus on chapter 4, or target a 10-minute presentation"
            {...scriptAttrs(focus)}
            className="w-full px-3 py-2 bg-sheet border border-ink text-base sm:text-sm text-ink"
          />
        </div>

        {hasKey === false && (
          <div className="p-3 bg-amber-tint border border-amber flex items-start gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-amber shrink-0 mt-0.5" aria-hidden />
            <div className="text-xs text-ink leading-relaxed">
              Study Forge uses your own OpenRouter key.{' '}
              <button
                type="button"
                onClick={() => navigate('/settings')}
                className="min-h-6 underline font-bold text-amber-deep cursor-pointer inline-flex items-center gap-1"
              >
                <SettingsIcon className="w-3 h-3" aria-hidden /> Add a key in Settings
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="primary"
            tactile={false}
            loading={isRunning}
            loadingText="Generating…"
            leftIcon={<Wand2 className="w-3.5 h-3.5" />}
            disabled={usableQuestions.length === 0}
            aria-describedby={usableQuestions.length === 0 ? 'forge-needs-questions' : undefined}
            onClick={() => void handleGenerate()}
            className="min-h-11 sm:min-h-0"
          >
            {`${artifact ? 'Regenerate' : 'Generate'} ${KINDS.find((k) => k.id === kind)?.label}`}
          </Button>
          {usableQuestions.length === 0 && (
            <span id="forge-needs-questions" className="text-xs text-muted">
              Needs at least one question with text in this bank.
            </span>
          )}

          {artifact && (
            <Button
              variant="secondary"
              tactile={false}
              leftIcon={<Download className="w-3.5 h-3.5" />}
              onClick={handleDownload}
              className="px-3 py-2 hover:bg-booklet"
            >
              Markdown
            </Button>
          )}
          {artifact?.kind === 'slide_deck' && (
            <>
              <Button
                variant="secondary"
                tactile={false}
                leftIcon={<Download className="w-3.5 h-3.5" />}
                loading={pptxBusy}
                loadingText="Building PPTX…"
                onClick={async () => {
                  // Busy state + visible failure: the lazy PPTX chunk can fail offline or
                  // after a redeploy, which used to be a silent unhandled rejection.
                  setPptxBusy(true);
                  try {
                    const blob = await slideDeckToPptx(artifact);
                    downloadBlob(`${slideDeckFileBase(artifact.title)}.pptx`, blob);
                    setPdfNotice(null);
                  } catch {
                    setPdfNotice('Could not build the PPTX — check your connection and try again.');
                  } finally {
                    setPptxBusy(false);
                  }
                }}
                className="px-3 py-2 hover:bg-booklet"
              >
                PPTX
              </Button>
              <Button
                variant="secondary"
                tactile={false}
                leftIcon={<Download className="w-3.5 h-3.5" />}
                onClick={() => {
                  setPdfNotice(
                    openSlideDeckPrint(artifact)
                      ? null
                      : 'Pop-ups are blocked. Allow pop-ups for this site, then try PDF again.'
                  );
                }}
                className="px-3 py-2 hover:bg-booklet"
              >
                PDF
              </Button>
            </>
          )}
        </div>

        {pdfNotice && (
          <p role="alert" className="text-xs font-semibold text-crimson">
            {pdfNotice}
          </p>
        )}
        {error && (
          <div
            role="alert"
            className="p-3 bg-crimson-tint border border-crimson text-xs text-ink leading-relaxed flex items-start gap-2"
          >
            <AlertCircle className="w-3.5 h-3.5 text-crimson shrink-0 mt-0.5" aria-hidden />
            <span>{error}</span>
          </div>
        )}

        {isRunning && runningKind === kind && (
          <div className="border-2 border-ink shadow-tack-3 bg-booklet">
            <LogoLoader
              size={40}
              label={`Making your ${(KINDS.find((k) => k.id === kind)?.label ?? 'material').toLowerCase()}`}
            />
          </div>
        )}

        {artifact && !(isRunning && runningKind === kind) && (
          <div className="space-y-2 pt-1 border-t border-hairline">
            <div className="flex flex-wrap items-start justify-between gap-2">
              {/* Titles are often Myanmar: wrap them. The kind badge is neutral — emerald is
                  for verified answers, not for "this is a slide deck". */}
              <h3
                {...scriptAttrs(artifact.title)}
                className="min-w-0 break-words font-serif-exam text-sm font-bold text-ink"
              >
                {artifact.title}
              </h3>
              <span className="shrink-0 font-mono-code text-xs px-1.5 py-0.5 bg-booklet border border-hairline text-pencil font-bold">
                {enumLabel(artifact.kind)}
                {savedKinds.has(kind) ? ' · saved on this device' : ''}
              </span>
            </div>
            <ForgeArtifactView
              artifact={artifact}
              bankId={bankId}
              bankQuestions={usableQuestions}
            />
          </div>
        )}
      </div>
    </div>
  );
};
