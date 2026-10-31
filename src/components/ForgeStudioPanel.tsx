import React, { useEffect, useMemo, useState } from 'react';
import {
  Presentation,
  Network,
  FileText,
  Layers,
  BarChart3,
  Loader2,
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
import { ModelPicker } from './ui/ModelPicker';
import { ForgeArtifactView } from './ForgeArtifactViews';
import { getDisplayLang } from '../lib/lang';
import { downloadTextFile } from '../lib/download';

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
  const [isRunning, setIsRunning] = useState(false);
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
    setIsRunning(true);
    setArtifact(null);
    try {
      const apiKey = await getDecryptedOpenRouterApiKey();
      if (!apiKey) {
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
      setArtifact(data.artifact);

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
      setError(err instanceof Error ? err.message : 'Study Forge failed.');
    } finally {
      setIsRunning(false);
    }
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
          : 'border border-[#18181B] bg-white flex flex-col'
      }
    >
      {!embedded && (
        <div className="px-4 py-3 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Wand2 className="w-4 h-4 text-[#F472B6] shrink-0" />
            <div className="min-w-0">
              <div className="font-mono-code text-xs font-bold">STUDY FORGE</div>
              <div className="font-mono-code text-[10px] text-[#A1A1AA] truncate">
                {usableQuestions.length} questions from {bankTitle}
              </div>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="font-mono-code text-[11px] text-[#E4E4E7] hover:text-white underline cursor-pointer shrink-0"
            >
              Close
            </button>
          )}
        </div>
      )}

      <div className="p-4 space-y-4">
        {/* Artefact picker */}
        <div className="space-y-2">
          <span className="font-mono-code text-[11px] font-bold text-[#18181B] block">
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
                      className={`font-mono-code text-[11px] font-bold ${
                        active ? 'text-[#BE185D]' : 'text-[#18181B]'
                      }`}
                    >
                      {k.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#3F3F46] leading-snug">{k.blurb}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Model + focus */}
        <div className="space-y-2">
          <span className="font-mono-code text-[11px] font-bold text-[#18181B] block">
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
            <div className="text-[11px] text-[#18181B] leading-relaxed">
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
          <button
            type="button"
            onClick={() => void handleGenerate()}
            disabled={isRunning || usableQuestions.length === 0}
            className="px-4 py-2 bg-[#BE185D] hover:bg-[#9D174D] disabled:opacity-40 disabled:cursor-not-allowed text-white font-mono-code text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            {isRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            {isRunning ? 'Generating…' : `Generate ${KINDS.find((k) => k.id === kind)?.label}`}
          </button>

          {artifact && (
            <button
              type="button"
              onClick={handleDownload}
              className="px-3 py-2 bg-white border border-[#18181B] hover:bg-[#F4F4F6] font-mono-code text-xs font-bold text-[#18181B] flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download as Markdown
            </button>
          )}
        </div>

        {error && (
          <div className="p-3 bg-[#FEF2F2] border border-[#B91C1C] text-[11px] text-[#18181B] leading-relaxed flex items-start gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-[#B91C1C] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {artifact && (
          <div className="space-y-2 pt-1 border-t border-[#D4D4D8]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-serif-exam text-sm font-bold text-[#18181B]">
                {artifact.title}
              </span>
              <span className="font-mono-code text-[9px] px-1.5 py-0.5 bg-[#F0FDF4] border border-[#15803D] text-[#15803D] font-bold uppercase">
                {artifact.kind.replace('_', ' ')}
              </span>
            </div>
            <ForgeArtifactView artifact={artifact} />
          </div>
        )}
      </div>
    </div>
  );
};
