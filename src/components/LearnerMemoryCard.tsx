import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Brain, Trash2, X } from 'lucide-react';
import { db, type QuestionBankRecord } from '../db/database';
import { clearLearnerMemory, deleteMisconception } from '../lib/learnerMemory';

/**
 * Transparency panel for the bank's persistent learner memory.
 *
 * The tutor quietly accumulates misconceptions from graded exams; the student gets to see
 * exactly what the tutor "remembers" about them, delete individual notes, or wipe it all.
 */
export const LearnerMemoryCard: React.FC<{ bank: QuestionBankRecord }> = ({ bank }) => {
  const record = useLiveQuery(() => db.learnerMemory.get(bank.id), [bank.id]);
  const [expanded, setExpanded] = useState(false);

  if (!record) return null;
  const hasContent = Boolean(record.summary) || record.misconceptions.length > 0;
  if (!hasContent) return null;

  return (
    <div className="p-3 bg-[#F4F4F6] border border-[#D4D4D8] space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono-code text-xs font-bold text-[#18181B] uppercase inline-flex items-center gap-1.5">
          <Brain className="w-3.5 h-3.5 text-[#BE185D]" />
          Learner memory
          <span className="text-[#52525B] normal-case">
            · {record.misconceptions.length} note{record.misconceptions.length === 1 ? '' : 's'}
          </span>
        </span>
        <button
          type="button"
          onClick={() => {
            if (window.confirm('Clear everything the tutor remembers about your mistakes in this bank?')) {
              void clearLearnerMemory(bank.id);
            }
          }}
          className="px-2 py-1 bg-white border border-[#D4D4D8] hover:border-[#B91C1C] hover:text-[#B91C1C] font-mono-code text-[11px] font-bold text-[#52525B] inline-flex items-center gap-1 cursor-pointer transition-colors"
        >
          <Trash2 className="w-3 h-3" /> Clear all
        </button>
      </div>

      {record.summary && (
        <p className="text-xs text-[#3F3F46] leading-relaxed whitespace-pre-wrap">{record.summary}</p>
      )}

      {record.misconceptions.length > 0 && (
        <div>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="font-mono-code text-[11px] font-bold text-[#BE185D] hover:text-[#9D174D] cursor-pointer"
          >
            {expanded ? 'Hide raw notes' : `Show raw notes (${record.misconceptions.length})`}
          </button>
          {expanded && (
            <ul className="mt-2 space-y-1.5">
              {record.misconceptions.map((entry) => (
                <li
                  key={`${entry.topic}|${entry.note}`}
                  className="flex items-start justify-between gap-2 text-xs text-[#3F3F46] bg-white border border-[#E4E4E7] px-2 py-1.5"
                >
                  <span className="min-w-0">
                    <span className="font-mono-code text-[11px] font-bold text-[#18181B] mr-1.5">
                      {entry.topic}
                    </span>
                    {entry.note}
                  </span>
                  <button
                    type="button"
                    aria-label="Delete this note"
                    onClick={() => void deleteMisconception(bank.id, entry)}
                    className="shrink-0 text-[#A1A1AA] hover:text-[#B91C1C] cursor-pointer transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <p className="font-mono-code text-[11px] text-[#52525B]">
        Tutor Q recalls these in every chat for this bank — use them to help, never to judge.
      </p>
    </div>
  );
};
