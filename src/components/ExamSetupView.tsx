import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import {
  db,
  type ExamBlueprint,
  type ExamSectionSpec,
  type ExamSessionRecord,
  type QuestionBankRecord,
  type QuestionRecord,
  type SelectionStrategy
} from '../db/database';
import { selectQuestionsForExam } from '../lib/parametricEngine';
import { enumLabel } from '../lib/labels';
import { CustomSelect } from './ui/CustomSelect';
import {
  BLUEPRINT_PRESETS,
  blueprintFillGaps,
  clampBlueprintToBank,
  cloneBlueprint,
  deriveBlueprint,
  withTotalMarks
} from '../lib/examBlueprints';
import { formatMarks } from '../lib/examScoring';

interface ExamSetupViewProps {
  bank: QuestionBankRecord;
  onBack: () => void;
  onStart: (s: ExamSessionRecord) => void;
}

type BlueprintChoice = 'auto' | 'standard_100' | 'quick_30' | 'full_mock' | 'custom';

/** One-tap duration presets; the free-number input stays for anything else. */
const MINUTE_PRESETS = [10, 15, 30, 45, 60, 90] as const;

export const ExamSetupView: React.FC<ExamSetupViewProps> = ({ bank, onBack, onStart }) => {
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [mode, setMode] = useState<'timed' | 'practice'>('timed');
  const [minutes, setMinutes] = useState(30);
  const [count, setCount] = useState(10);
  const [strategy, setStrategy] = useState<SelectionStrategy>('random');
  const [blueprintChoice, setBlueprintChoice] = useState<BlueprintChoice>('auto');
  const [blueprint, setBlueprint] = useState<ExamBlueprint>(() =>
    withTotalMarks({
      id: 'auto',
      name: 'From this bank',
      negativeMarking: false,
      partialCredit: true,
      sections: [
        {
          id: 'A',
          label: 'Paper',
          title: 'Mixed questions',
          questionTypes: ['mcq_single'],
          questionCount: 10,
          marksPerQuestion: 1
        }
      ]
    })
  );

  const [searchParams] = useSearchParams();
  const [topics, setTopics] = useState<string[]>(() =>
    (searchParams.get('topics') ?? '')
      .split('|')
      .map((t) => t.trim())
      .filter(Boolean)
  );

  useEffect(() => {
    db.questions
      .where('bankId')
      .equals(bank.id)
      .toArray()
      .then((l) => {
        setQuestions(l);
        setCount(Math.min(10, Math.max(l.length, 1)));
      });
  }, [bank.id]);

  const scoped = useMemo(
    () => (topics.length > 0 ? questions.filter((q) => topics.includes(q.topic)) : questions),
    [questions, topics]
  );

  useEffect(() => {
    if (scoped.length === 0) return;
    if (blueprintChoice === 'auto') {
      setBlueprint(deriveBlueprint(scoped));
    } else if (blueprintChoice === 'custom') {
      setBlueprint((prev) => clampBlueprintToBank(prev, scoped));
    } else {
      const preset = BLUEPRINT_PRESETS.find((p) => p.id === blueprintChoice);
      if (preset) setBlueprint(cloneBlueprint(preset));
    }
  }, [scoped, blueprintChoice]);

  const effectiveCount = Math.min(Math.max(1, count || 1), Math.max(scoped.length, 1));
  // Questions the paper will actually contain: the Quick 30 template takes its count from the
  // separate Questions input; every other template sums the section editor's rows.
  const paperQuestionCount =
    blueprintChoice === 'quick_30'
      ? effectiveCount
      : blueprint.sections.reduce((sum, s) => sum + s.questionCount, 0);
  const startingRef = useRef(false);

  const fillGaps = useMemo(() => blueprintFillGaps(scoped, blueprint), [scoped, blueprint]);
  const canStart = scoped.length > 0 && fillGaps.length === 0 && blueprint.sections.length > 0;

  const updateSection = (id: string, patch: Partial<ExamSectionSpec>) => {
    setBlueprintChoice('custom');
    setBlueprint((prev) =>
      withTotalMarks({
        ...prev,
        id: 'custom',
        name: 'Custom',
        sections: prev.sections.map((s) => (s.id === id ? { ...s, ...patch } : s))
      })
    );
  };

  const start = async () => {
    if (startingRef.current || !canStart) return;
    startingRef.current = true;
    const paper =
      blueprintChoice === 'quick_30'
        ? withTotalMarks({
            ...blueprint,
            sections: blueprint.sections.map((s, i) =>
              i === 0 ? { ...s, questionCount: effectiveCount } : s
            )
          })
        : blueprint;
    const items = selectQuestionsForExam(scoped, effectiveCount, strategy, undefined, {
      topics,
      blueprint: paper
    });
    const session: ExamSessionRecord = {
      id: `exam-${Date.now()}`,
      bankId: bank.id,
      bankTitle: bank.title,
      mode,
      selectionStrategy: strategy,
      timeLimitSec: minutes * 60,
      elapsedSec: 0,
      startedAt: Date.now(),
      status: 'in_progress',
      score: 0,
      totalQuestions: items.length,
      blueprint: paper,
      totalMarks: paper.totalMarks,
      maxMarks: paper.totalMarks,
      // Recorded so retakes and "Retry missed" stay on the topics this paper was scoped to.
      topics: topics.length > 0 ? topics : undefined,
      items
    };
    try {
      await db.examSessions.put(session);
      onStart(session);
    } finally {
      startingRef.current = false;
    }
  };

  const field = 'w-full px-3 py-2.5 bg-sheet border border-ink';
  const label = 'block text-sm font-bold mb-2';

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="px-3 py-1.5 bg-sheet border border-ink shadow-tack press-tack font-mono-code text-xs font-bold text-ink hover:bg-magenta-tint inline-flex items-center gap-1.5 cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back
      </button>

      <div className="bg-sheet border-2 border-ink shadow-lift">
        <div className="px-5 py-3.5 bg-ink text-booklet flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Play className="w-3.5 h-3.5" />
            </span>
            <h1 className="font-serif-exam text-base sm:text-lg font-bold">Set up your exam</h1>
          </div>
          <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-magenta text-sheet shrink-0">
            {bank.code}
          </span>
        </div>

        <div className="p-5 space-y-5">
          <p className="text-sm font-semibold text-pencil break-words">{bank.title}</p>

          {topics.length > 0 && (
            <div className="p-3 bg-magenta-tint border border-magenta/40 space-y-2">
              <div className="font-mono-code text-caption font-bold text-magenta-deep uppercase">
                Topic scope
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {topics.map((topic) => (
                  <span
                    key={topic}
                    className="inline-flex items-center gap-1 font-mono-code text-caption px-2 py-0.5 bg-sheet border border-magenta text-ink font-bold"
                  >
                    {topic}
                    <button
                      type="button"
                      onClick={() => setTopics((prev) => prev.filter((t) => t !== topic))}
                      aria-label={`Remove ${topic} from this exam`}
                      className="min-h-11 min-w-11 -my-2 -mr-1 inline-flex items-center justify-center text-muted hover:text-crimson cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <p className="font-mono-code text-caption text-muted">
                {scoped.length} of {questions.length} questions match.
                {scoped.length === 0 && ' No questions match this scope.'}
              </p>
              {scoped.length === 0 && (
                <button
                  type="button"
                  onClick={() => setTopics([])}
                  className="min-h-11 px-3 bg-sheet border border-ink shadow-tack font-mono-code text-xs font-bold cursor-pointer"
                >
                  Clear topic scope
                </button>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(['timed', 'practice'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`px-3 py-2.5 border border-ink shadow-tack font-mono-code text-xs font-bold cursor-pointer transition-colors ${
                  mode === m ? 'bg-ink text-sheet' : 'bg-sheet text-ink hover:bg-magenta-tint'
                }`}
              >
                {m === 'timed' ? 'Timed exam' : 'Practice'}
              </button>
            ))}
          </div>

          <div>
            <label htmlFor="q-paper" className={label}>
              Paper template
            </label>
            <CustomSelect
              id="q-paper"
              value={blueprintChoice}
              onChange={(val) => setBlueprintChoice(val as BlueprintChoice)}
              options={[
                { value: 'auto', label: 'From this bank' },
                { value: 'standard_100', label: 'Standard 100' },
                { value: 'quick_30', label: 'Quick 30' },
                { value: 'full_mock', label: 'Full Mock' },
                { value: 'custom', label: 'Custom' }
              ]}
            />
          </div>

          <div className="border border-ink divide-y divide-hairline">
            {blueprint.sections.map((section) => (
              <div key={section.id} className="p-3 space-y-2 bg-white">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-serif-exam font-bold text-ink">
                    {section.label}
                    <span className="font-normal text-muted"> — {section.title}</span>
                  </p>
                  <p className="font-mono-code text-xs font-bold text-muted">
                    {section.questionTypes.map((t) => enumLabel(t)).join(', ')}
                  </p>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <div>
                    <label
                      htmlFor={`sec-count-${section.id}`}
                      className="font-mono-code text-caption font-bold text-muted block mb-1"
                    >
                      Questions
                    </label>
                    <input
                      id={`sec-count-${section.id}`}
                      type="number"
                      min={0}
                      max={scoped.length}
                      value={section.questionCount}
                      onChange={(e) =>
                        updateSection(section.id, { questionCount: Number(e.target.value) || 0 })
                      }
                      className={field}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`sec-marks-${section.id}`}
                      className="font-mono-code text-caption font-bold text-muted block mb-1"
                    >
                      Marks each
                    </label>
                    <input
                      id={`sec-marks-${section.id}`}
                      type="number"
                      min={0.5}
                      step={0.5}
                      value={section.marksPerQuestion}
                      onChange={(e) =>
                        updateSection(section.id, {
                          marksPerQuestion: Number(e.target.value) || 1
                        })
                      }
                      className={field}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`sec-neg-${section.id}`}
                      className="font-mono-code text-caption font-bold text-muted block mb-1"
                    >
                      Penalty
                    </label>
                    <input
                      id={`sec-neg-${section.id}`}
                      type="number"
                      min={0}
                      step={0.25}
                      value={section.negativeMarks ?? 0}
                      onChange={(e) => {
                        const n = Number(e.target.value) || 0;
                        updateSection(section.id, { negativeMarks: n > 0 ? n : undefined });
                        setBlueprint((prev) =>
                          withTotalMarks({
                            ...prev,
                            negativeMarking:
                              n > 0 || prev.sections.some((s) => (s.negativeMarks ?? 0) > 0)
                          })
                        );
                      }}
                      className={field}
                    />
                  </div>
                  <div className="flex items-end">
                    <p className="font-mono-code text-lg font-bold text-ink pb-2">
                      = {formatMarks(section.questionCount * section.marksPerQuestion)} marks
                    </p>
                  </div>
                </div>
              </div>
            ))}
            <div className="px-3 py-2 bg-panel font-mono-code text-xs font-bold text-ink flex justify-between">
              <span>TOTAL</span>
              <span>{formatMarks(blueprint.totalMarks)} marks</span>
            </div>
          </div>

          <label className="flex items-center gap-2 font-mono-code text-xs font-bold text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={blueprint.partialCredit === true}
              onChange={(e) =>
                setBlueprint((prev) => ({ ...prev, partialCredit: e.target.checked }))
              }
              className="w-4 h-4 accent-magenta"
            />
            Partial credit on multi-select
          </label>

          {fillGaps.length > 0 && (
            <p className="font-mono-code text-xs font-bold text-crimson">
              This bank cannot fill{' '}
              {fillGaps.map((g) => `${g.label} (need ${g.needed}, have ${g.have})`).join('; ')}.
            </p>
          )}

          <div className="grid grid-cols-2 gap-4">
            {blueprintChoice === 'quick_30' && (
              <div>
                <label htmlFor="q-count" className={label}>
                  Questions
                </label>
                <input
                  id="q-count"
                  type="number"
                  min={1}
                  max={Math.max(scoped.length, 1)}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                  onBlur={() => setCount(effectiveCount)}
                  className={field}
                />
                <p className="font-mono-code text-xs text-muted mt-1.5">
                  {scoped.length} available
                </p>
              </div>
            )}
            {mode === 'timed' && (
              <div>
                <label htmlFor="q-min" className={label}>
                  Minutes
                </label>
                <div
                  className="flex flex-wrap gap-1.5 mb-2"
                  role="group"
                  aria-label="Duration presets"
                >
                  {MINUTE_PRESETS.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMinutes(m)}
                      aria-pressed={minutes === m}
                      className={`min-h-9 px-2.5 py-1.5 border border-ink shadow-tack press-tack font-mono-code text-xs font-bold tabular-nums cursor-pointer transition-colors ${
                        minutes === m
                          ? 'bg-ink text-sheet'
                          : 'bg-sheet text-ink hover:bg-magenta-tint'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                <input
                  id="q-min"
                  type="number"
                  min={1}
                  max={240}
                  value={minutes}
                  onChange={(e) => setMinutes(Number(e.target.value))}
                  onBlur={() => setMinutes(Math.min(240, Math.max(1, minutes || 1)))}
                  className={field}
                />
                <p className="font-mono-code text-xs text-muted mt-1.5" aria-live="polite">
                  ≈ {Math.floor((minutes * 60) / Math.max(paperQuestionCount, 1))}s per item ·{' '}
                  {paperQuestionCount} questions in {minutes} min
                </p>
              </div>
            )}
          </div>

          <div>
            <label htmlFor="q-strategy" className={label}>
              Which questions?
            </label>
            <CustomSelect
              id="q-strategy"
              value={strategy}
              onChange={(val) => setStrategy(val as SelectionStrategy)}
              options={(['random', 'unseen_wrong', 'weak_topics', 'bookmarked'] as const).map(
                (value) => ({ value, label: enumLabel(value) })
              )}
            />
          </div>
        </div>

        <div className="px-5 py-3.5 bg-panel border-t border-hairline flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={start}
            disabled={!canStart}
            className="min-h-11 sm:min-h-0 px-5 py-2 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack press-tack disabled:opacity-50 font-mono-code text-xs font-bold text-sheet inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            Start
          </button>
        </div>
      </div>
    </div>
  );
};
