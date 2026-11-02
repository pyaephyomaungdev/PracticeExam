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
import { safeFetchJson } from '../lib/utils';
import { DEFAULT_MODEL_ID } from '../lib/aiPricing';
import { Button, LogoLoader, ModelPicker, useAsyncLoading } from './ui';
import { ForgeArtifactView } from './ForgeArtifactViews';
import { getDisplayLang } from '../lib/lang';
import { downloadTextFile } from '../lib/download';
import { downloadBlob, openSlideDeckPrint, slideDeckFileBase, slideDeckToPptx } from '../lib/slideExport';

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
        ...artifact.nodes.map(
          (n) => `${'  '.repeat(Math.min(n.level, 3))}- ${n.label}`
        )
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

        const { ok, data, error: err } = await safeFetchJson<{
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
        setArtifact(data.artifact);
      } catch (err) {
        await waitMinDelay();
        setError(err instanceof Error ? err.message : 'Study Forge failed.');
      }
    });
  };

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
          ? 'bg-white flex flex-col'
          : 'border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white flex flex-col'
      }
    >
      {!embedded && (
        <div className="px-4 py-3 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Wand2 className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <div className="font-serif-exam text-sm sm:text-base font-bold">Study Forge</div>
              <div className="font-mono-code text-[11px] text-[#A1A1AA] truncate">
                {usableQuestions.length} questions from {bankTitle}
              </div>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 bg-white text-[#18181B] hover:bg-[#FDF2F8] border border-[#18181B] font-mono-code text-xs font-bold cursor-pointer shrink-0"
            >
              Close
            </button>
          )}
        </div>
      )}

      <div className="p-4 space-y-4">
        {/* Artefact picker */}
        <div className="space-y-2">
          <span className="font-mono-code text-xs font-bold text-[#18181B] block">
            1. WHAT SHOULD WE MAKE?
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {KINDS.map((k) => {
              const Icon = k.icon;
              const active = kind === k.id;
              return (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => {
                    setKind(k.id);
                    setArtifact(null);
                    setError(null);
                  }}
                  className={`p-2.5 border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#FDF2F8] border-[#BE185D]'
                      : 'bg-white border-[#D4D4D8] hover:border-[#18181B]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 mb-1">
                    <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#BE185D]' : 'text-[#52525B]'}`} />
                    <span
                      className={`font-mono-code text-xs font-bold ${
                        active ? 'text-[#BE185D]' : 'text-[#18181B]'
                      }`}
                    >
                      {k.label}
                    </span>
                  </div>
                  <p className="text-xs text-[#3F3F46] leading-snug">{k.blurb}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Model + focus */}
        <div className="space-y-2">
          <span className="font-mono-code text-xs font-bold text-[#18181B] block">
            2. MODEL & FOCUS (OPTIONAL)
          </span>
          <ModelPicker value={model} onChange={(id) => setModel(id)} bordered />
          <input
            type="text"
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            placeholder="e.g. focus on chapter 4, or target a 10-minute presentation"
            className="w-full px-3 py-2 bg-white border border-[#18181B] text-xs text-[#18181B]"
          />
        </div>

        {hasKey === false && (
          <div className="p-3 bg-[#FFFBEB] border border-[#B45309] flex items-start gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-[#B45309] shrink-0 mt-0.5" />
            <div className="text-xs text-[#18181B] leading-relaxed">
              Study Forge uses your own OpenRouter key.{' '}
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

          {artifact && (
            <Button
              variant="secondary"
              tactile={false}
              leftIcon={<Download className="w-3.5 h-3.5" />}
              onClick={handleDownload}
              className="px-3 py-2 hover:bg-[#F4F4F6]"
            >
              Download as Markdown
            </Button>
          )}
          {artifact?.kind === 'slide_deck' && (
            <>
              <Button
                variant="secondary"
                tactile={false}
                leftIcon={<Download className="w-3.5 h-3.5" />}
                onClick={async () => {
                  const blob = await slideDeckToPptx(artifact);
                  downloadBlob(`${slideDeckFileBase(artifact.title)}.pptx`, blob);
                }}
                className="px-3 py-2 hover:bg-[#F4F4F6]"
              >
                Download PPTX
              </Button>
              <Button
                variant="secondary"
                tactile={false}
                leftIcon={<Download className="w-3.5 h-3.5" />}
                onClick={() => {
                  if (!openSlideDeckPrint(artifact)) {
                    window.alert('Allow pop-ups for this site to save the deck as PDF.');
                  }
                }}
                className="px-3 py-2 hover:bg-[#F4F4F6]"
              >
                Save as PDF
              </Button>
            </>
          )}
        </div>

        {error && (
          <div className="p-3 bg-[#FEF2F2] border border-[#B91C1C] text-xs text-[#18181B] leading-relaxed flex items-start gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-[#B91C1C] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {isRunning && !artifact && (
          <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-[#F4F4F6]">
            <LogoLoader
              size={40}
              label={`Forging ${KINDS.find((k) => k.id === kind)?.label ?? 'artefact'}`}
              sublabel="Synthesizing grounded study material from your question bank…"
            />
          </div>
        )}

        {artifact && (
          <div className="space-y-2 pt-1 border-t border-[#D4D4D8]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-serif-exam text-sm font-bold text-[#18181B]">
                {artifact.title}
              </span>
              <span className="font-mono-code text-[11px] px-1.5 py-0.5 bg-[#F0FDF4] border border-[#15803D] text-[#15803D] font-bold uppercase">
                {artifact.kind.replace('_', ' ')}
              </span>
            </div>
            <ForgeArtifactView artifact={artifact} bankId={bankId} bankQuestions={usableQuestions} />
          </div>
        )}
      </div>
    </div>
  );
};
