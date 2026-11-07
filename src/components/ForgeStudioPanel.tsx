import React, { useEffect, useMemo, useState } from 'react';
import {
  Presentation,
  Network,
  FileText,
  Layers,
  BarChart3,
  BookOpen,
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
import { getDisplayLang } from '../lib/lang';
import { downloadTextFile } from '../lib/download';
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
  const [artifact, setArtifact] = useState<ForgeArtifact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hasKey, setHasKey] = useState<boolean | null>(null);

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

  // Only questions that can actually ground an artefact.
  const usableQuestions = useMemo(
    () => questions.filter((q) => q.questionText && q.questionText.trim().length > 10),
    [questions]
  );

  const handleGenerate = async () => {
    setError(null);
    setArtifact(null);
    await runWithLoading(async (waitMinDelay) => {
      try {
        const apiKey = await getDecryptedOpenRouterApiKey();
        if (!apiKey) {
          await waitMinDelay();
          setHasKey(false);
          setError('Study Forge needs your own OpenRouter API key. Add one in Settings.');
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
        }>('/api/study-forge', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-OpenRouter-Key': apiKey },
          body: JSON.stringify({
            kind,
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
          throw new Error(err || 'The model did not return a usable artefact.');
        }

        if (data.costUsd && data.costUsd > 0) {
          await addBankCost(bankId, data.costUsd);
        }

        await waitMinDelay();
        setArtifact(data.artifact);
      } catch (err) {
        await waitMinDelay();
        setError(err instanceof Error ? err.message : 'Study Forge failed.');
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
              <div className="font-serif-exam text-sm sm:text-base font-bold">Study Forge</div>
              <div className="font-mono-code text-caption text-border truncate">
                {usableQuestions.length} questions from {bankTitle}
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
        {/* Artefact picker */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {KINDS.map((k) => {
            const Icon = k.icon;
            const active = kind === k.id;
            return (
              <button
                key={k.id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  // Picking a tile no longer clears the last result: it existed only in state
                  // and was already paid for, so one exploratory tap used to erase it.
                  // handleGenerate replaces it when a new artifact is made.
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
                    className={`w-3.5 h-3.5 ${active ? 'text-magenta' : 'text-muted'}`}
                    aria-hidden
                  />
                  <span
                    className={`font-mono-code text-xs font-bold ${
                      active ? 'text-magenta' : 'text-ink'
                    }`}
                  >
                    {k.label}
                  </span>
                </div>
                {/* Visible on every device (it was a hover-only title tooltip). */}
                <p className="mt-1 text-caption text-muted leading-snug">{k.blurb}</p>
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
            className="w-full px-3 py-2 bg-sheet border border-ink text-base sm:text-xs text-ink"
          />
        </div>

        {hasKey === false && (
          <div className="p-3 bg-amber-tint border border-amber flex items-start gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-amber shrink-0 mt-0.5" />
            <div className="text-xs text-ink leading-relaxed">
              Study Forge uses your own OpenRouter key.{' '}
              <button
                type="button"
                onClick={() => navigate('/settings')}
                className="min-h-6 underline font-bold text-amber cursor-pointer inline-flex items-center gap-1"
              >
                <SettingsIcon className="w-3 h-3" /> Add a key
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
            onClick={() => void handleGenerate()}
          >
            {`Generate ${KINDS.find((k) => k.id === kind)?.label}`}
          </Button>
          {usableQuestions.length === 0 && (
            <span className="font-mono-code text-caption text-muted">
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
          <div className="p-3 bg-crimson-tint border border-crimson text-xs text-ink leading-relaxed flex items-start gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-crimson shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {isRunning && !artifact && (
          <div className="border-2 border-ink shadow-tack-3 bg-booklet">
            <LogoLoader
              size={40}
              label={`Forging ${KINDS.find((k) => k.id === kind)?.label ?? 'artefact'}`}
            />
          </div>
        )}

        {artifact && (
          <div className="space-y-2 pt-1 border-t border-hairline">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-serif-exam text-sm font-bold text-ink">{artifact.title}</span>
              <span className="font-mono-code text-caption px-1.5 py-0.5 bg-emerald-tint border border-emerald text-emerald font-bold uppercase">
                {enumLabel(artifact.kind)}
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
