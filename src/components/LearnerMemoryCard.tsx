import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Brain, Trash2, X } from 'lucide-react';
import { ConfirmModal } from './ui';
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
  const [clearOpen, setClearOpen] = useState(false);

  if (!record) return null;
  const hasContent = Boolean(record.summary) || record.misconceptions.length > 0;
  if (!hasContent) return null;

  return (
    <>
      <div className="p-3 bg-booklet border border-hairline space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono-code text-xs font-bold text-ink uppercase inline-flex items-center gap-1.5">
            <Brain className="w-3.5 h-3.5 text-magenta" />
            Learner memory
            <span className="text-muted normal-case">
              · {record.misconceptions.length} note{record.misconceptions.length === 1 ? '' : 's'}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setClearOpen(true)}
            className="min-h-11 sm:min-h-0 px-2 py-1 bg-sheet border border-hairline hover:border-crimson hover:text-crimson font-mono-code text-caption font-bold text-muted inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Trash2 className="w-3 h-3" /> Clear all
          </button>
        </div>

        {record.summary && (
          <p className="text-xs text-pencil leading-relaxed whitespace-pre-wrap">
            {record.summary}
          </p>
        )}

        {record.misconceptions.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="font-mono-code text-caption font-bold text-magenta hover:text-magenta-deep cursor-pointer"
            >
              {expanded ? 'Hide raw notes' : `Show raw notes (${record.misconceptions.length})`}
            </button>
            {expanded && (
              <ul className="mt-2 space-y-1.5">
                {record.misconceptions.map((entry) => (
                  <li
                    key={`${entry.topic}|${entry.note}`}
                    className="flex items-start justify-between gap-2 text-xs text-pencil bg-sheet border border-panel px-2 py-1.5"
                  >
                    <span className="min-w-0">
                      <span className="font-mono-code text-caption font-bold text-ink mr-1.5">
                        {entry.topic}
                      </span>
                      {entry.note}
                    </span>
                    <button
                      type="button"
                      aria-label="Delete this note"
                      onClick={() => void deleteMisconception(bank.id, entry)}
                      className="shrink-0 min-h-11 min-w-11 -my-2 -mr-1 inline-flex items-center justify-center text-muted hover:text-crimson cursor-pointer transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      <ConfirmModal
        open={clearOpen}
        title="Clear learner memory?"
        description="This removes everything the tutor remembers about your mistakes in this bank. It cannot be undone."
        confirmLabel="Clear memory"
        cancelLabel="Keep it"
        variant="danger"
        onConfirm={() => {
          setClearOpen(false);
          void clearLearnerMemory(bank.id);
        }}
        onCancel={() => setClearOpen(false)}
      />
    </>
  );
};
