import React, { useEffect, useMemo, useState } from 'react';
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

  const start = async () => {
    const items = selectQuestionsForExam(scoped, count, strategy, undefined, { topics });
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
    await db.examSessions.put(session);
    onStart(session);
  };

  const field = 'w-full px-3 py-2.5 bg-white border border-[#18181B]';
  const label = 'block text-sm font-bold mb-2';

  return (
    <div className="max-w-lg mx-auto space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="px-3 py-1.5 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold text-[#18181B] hover:bg-[#FDF2F8] inline-flex items-center gap-1.5 cursor-pointer transition-all"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Back
      </button>

      <div className="bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B]">
        <div className="px-5 py-3.5 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Play className="w-3.5 h-3.5" />
            </span>
            <h1 className="font-serif-exam text-base sm:text-lg font-bold">
              Set up your exam
            </h1>
          </div>
          <span className="font-mono-code text-[11px] font-bold px-2 py-0.5 bg-[#BE185D] text-white shrink-0">
            {bank.code}
          </span>
        </div>

        <div className="p-5 space-y-5">
          <p className="text-sm font-semibold text-[#3F3F46] break-words">{bank.title}</p>

          {/* Topic scope from the tutor. Removable, because a student who lands here may decide they
              want the whole bank after all. */}
          {topics.length > 0 && (
            <div className="p-3 bg-[#FDF2F8] border border-[#BE185D]/40 space-y-2">
              <div className="font-mono-code text-[10px] font-bold text-[#9D174D] uppercase">
                Practising from your tutor conversation
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {topics.map((topic) => (
                  <span
                    key={topic}
                    className="inline-flex items-center gap-1 font-mono-code text-[10px] px-2 py-0.5 bg-white border border-[#BE185D] text-[#18181B] font-bold"
                  >
                    {topic}
                    <button
                      type="button"
                      onClick={() => setTopics((prev) => prev.filter((t) => t !== topic))}
                      aria-label={`Remove ${topic} from this exam`}
                      className="text-[#71717A] hover:text-[#B91C1C] cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
              <p className="font-mono-code text-[10px] text-[#52525B]">
                {scoped.length} of {questions.length} questions match. Remove a topic to widen the
                exam.
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {(['timed', 'practice'] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`px-3 py-2.5 border border-[#18181B] shadow-[2px_2px_0px_#18181B] font-mono-code text-xs font-bold cursor-pointer transition-all ${
                  mode === m
                    ? 'bg-[#18181B] text-white'
                    : 'bg-white text-[#18181B] hover:bg-[#FDF2F8]'
                }`}
              >
                {m === 'timed' ? 'Timed exam' : 'Practice (no timer)'}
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
                max={Math.max(questions.length, 1)}
                value={count}
                onChange={(e) =>
                  setCount(
                    Math.min(Math.max(1, Number(e.target.value)), Math.max(questions.length, 1))
                  )
                }
                className={field}
              />
              <p className="font-mono-code text-[11px] text-[#52525B] mt-1.5">
                {questions.length} available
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
                  onChange={(e) => setMinutes(Math.max(1, Number(e.target.value)))}
                  className={field}
                />
              </div>
            )}
          </div>

          <div>
            <label className={label}>Which questions?</label>
            <CustomSelect
              id="q-strategy"
              value={strategy}
              onChange={(val) => setStrategy(val as SelectionStrategy)}
              options={[
                { value: 'random', label: 'Random mix' },
                { value: 'unseen_wrong', label: 'New and previously missed first' },
                { value: 'weak_topics', label: 'Weakest topics first' },
                { value: 'bookmarked', label: 'Flagged questions only' }
              ]}
            />
          </div>
        </div>

        <div className="px-5 py-3.5 bg-[#E4E4E7] border-t border-[#D4D4D8] flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="px-4 py-2 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold text-[#18181B] hover:bg-[#F4F4F6] cursor-pointer transition-all"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={start}
            disabled={questions.length === 0}
            className="px-5 py-2 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] disabled:opacity-50 font-mono-code text-xs font-bold text-white inline-flex items-center justify-center gap-2 cursor-pointer transition-all"
          >
            <Play className="w-3.5 h-3.5" />
            Start
          </button>
        </div>
      </div>
    </div>
  );
};
