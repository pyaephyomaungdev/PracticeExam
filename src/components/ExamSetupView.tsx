import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import {
  db,
  type ExamSessionRecord,
  type QuestionBankRecord,
  type QuestionRecord,
  type SelectionStrategy
} from '../db/database';
import { selectQuestionsForExam } from '../lib/parametricEngine';
import { enumLabel } from '../lib/labels';
import { CustomSelect } from './ui/CustomSelect';

interface ExamSetupViewProps {
  bank: QuestionBankRecord;
  onBack: () => void;
  onStart: (s: ExamSessionRecord) => void;
}

export const ExamSetupView: React.FC<ExamSetupViewProps> = ({ bank, onBack, onStart }) => {
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [mode, setMode] = useState<'timed' | 'practice'>('timed');
  const [minutes, setMinutes] = useState(30);
  const [count, setCount] = useState(10);
  const [strategy, setStrategy] = useState<SelectionStrategy>('random');

  /**
   * Topic scope handed over from the tutor ("practise this now").
   *
   * Empty means the whole bank. Shown as a removable chip so the student is never trapped in an
   * exam that silently excludes questions they expected to see.
   */
  const [searchParams] = useSearchParams();
  const [topics, setTopics] = useState<string[]>(() =>
    (searchParams.get('topics') ?? '')
      .split('|')
      .map((t) => t.trim())
      .filter(Boolean)
  );

  useEffect(() => {
    db.questions.where('bankId').equals(bank.id).toArray().then((l) => {
      setQuestions(l);
      setCount(Math.min(10, Math.max(l.length, 1)));
    });
  }, [bank.id]);

  /** Questions actually eligible, after the topic scope is applied. */
  const scoped = useMemo(
    () =>
      topics.length > 0 ? questions.filter((q) => topics.includes(q.topic)) : questions,
    [questions, topics]
  );

  /** Count clamped to what the scope can supply, applied on blur and on start (not per keystroke). */
  const effectiveCount = Math.min(Math.max(1, count || 1), Math.max(scoped.length, 1));
  const startingRef = useRef(false);

  const start = async () => {
    // A double tap must not create two sessions.
    if (startingRef.current || scoped.length === 0) return;
    startingRef.current = true;
    const items = selectQuestionsForExam(scoped, effectiveCount, strategy, undefined, { topics });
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
    <div className="max-w-lg mx-auto space-y-5">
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
            <h1 className="font-serif-exam text-base sm:text-lg font-bold">
              Set up your exam
            </h1>
          </div>
          <span className="font-mono-code text-xs font-bold px-2 py-0.5 bg-magenta text-sheet shrink-0">
            {bank.code}
          </span>
        </div>

        <div className="p-5 space-y-5">
          <p className="text-sm font-semibold text-pencil break-words">{bank.title}</p>

          {/* Topic scope from the tutor. Removable, because a student who lands here may decide they
              want the whole bank after all. */}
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
                  mode === m
                    ? 'bg-ink text-sheet'
                    : 'bg-sheet text-ink hover:bg-magenta-tint'
                }`}
              >
                {m === 'timed' ? 'Timed exam' : 'Practice'}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-4">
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
            {mode === 'timed' && (
              <div>
                <label htmlFor="q-min" className={label}>
                  Minutes
                </label>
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
              </div>
            )}
          </div>

          <div>
            <label htmlFor="q-strategy" className={label}>Which questions?</label>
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
            disabled={scoped.length === 0}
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
