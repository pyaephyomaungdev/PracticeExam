import React, { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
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

  useEffect(() => {
    db.questions.where('bankId').equals(bank.id).toArray().then((l) => {
      setQuestions(l);
      setCount(Math.min(10, Math.max(l.length, 1)));
    });
  }, [bank.id]);

  const start = async () => {
    const items = selectQuestionsForExam(questions, count, strategy);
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
    <div className="max-w-lg mx-auto space-y-6 sm:space-y-8">
      <button type="button" onClick={onBack} className="text-sm text-[#3F3F46] hover:text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer">
        <ArrowLeft className="w-4 h-4" /> Back
      </button>
      <div>
        <h1 className="font-serif-exam text-xl sm:text-2xl font-bold">Set up your exam</h1>
        <p className="text-sm text-[#52525B] break-words mt-1">{bank.title}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {(['timed', 'practice'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`px-3 py-2.5 border font-bold text-sm cursor-pointer ${
              mode === m ? 'bg-[#18181B] border-[#18181B] text-white' : 'bg-white border-[#D4D4D8]'
            }`}
          >
            {m === 'timed' ? 'Timed exam' : 'Practice (no timer)'}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div>
          <label htmlFor="q-count" className={label}>Questions</label>
          <input
            id="q-count"
            type="number"
            min={1}
            max={Math.max(questions.length, 1)}
            value={count}
            onChange={(e) => setCount(Math.min(Math.max(1, Number(e.target.value)), Math.max(questions.length, 1)))}
            className={field}
          />
          <p className="text-xs text-[#52525B] mt-2">{questions.length} available</p>
        </div>
        {mode === 'timed' && (
          <div>
            <label htmlFor="q-min" className={label}>Minutes</label>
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

      <button
        type="button"
        onClick={start}
        disabled={questions.length === 0}
        className="w-full py-3 bg-[#BE185D] hover:bg-[#9D174D] disabled:opacity-50 text-white font-bold cursor-pointer"
      >
        Start
      </button>
    </div>
  );
};
