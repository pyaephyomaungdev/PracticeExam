import React, { useEffect, useId, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Brain, Trash2, X } from 'lucide-react';
import { ConfirmModal } from './ui';
import { db, type MisconceptionEntry, type QuestionBankRecord } from '../db/database';
import { clearLearnerMemory, deleteMisconception } from '../lib/learnerMemory';
import { scriptAttrs } from '../lib/lang';

/** How long "Note deleted · Undo" stays before the note is really removed. */
const UNDO_MS = 5000;

const noteKey = (entry: MisconceptionEntry) => `${entry.topic}|${entry.note}`;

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
  const notesId = useId();

  // Deleting a note was one tap with no way back. The note now hides at once and is removed
  // after UNDO_MS, unless the student taps Undo. Leaving the page commits it straight away.
  const [pendingDelete, setPendingDelete] = useState<MisconceptionEntry | null>(null);
  const pendingRef = useRef<{ bankId: string; entry: MisconceptionEntry } | null>(null);

  useEffect(() => {
    if (!pendingDelete) return;
    const timer = window.setTimeout(() => {
      const pending = pendingRef.current;
      pendingRef.current = null;
      if (pending) void deleteMisconception(pending.bankId, pending.entry);
      setPendingDelete(null);
    }, UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [pendingDelete]);

  useEffect(
    () => () => {
      const pending = pendingRef.current;
      if (pending) void deleteMisconception(pending.bankId, pending.entry);
    },
    []
  );

  const handleDelete = (entry: MisconceptionEntry) => {
    // A second delete while one is waiting: commit the first, then offer Undo for this one.
    const previous = pendingRef.current;
    if (previous) void deleteMisconception(previous.bankId, previous.entry);
    pendingRef.current = { bankId: bank.id, entry };
    setPendingDelete(entry);
  };

  const handleUndo = () => {
    pendingRef.current = null;
    setPendingDelete(null);
  };

  if (!record) return null;
  const notes = pendingDelete
    ? record.misconceptions.filter((e) => noteKey(e) !== noteKey(pendingDelete))
    : record.misconceptions;
  const hasContent = Boolean(record.summary) || notes.length > 0 || pendingDelete !== null;
  if (!hasContent) return null;

  return (
    <>
      <div className="p-3 bg-booklet border border-hairline space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-ink inline-flex items-center gap-1.5">
            <Brain className="w-4 h-4 text-magenta" aria-hidden />
            What the tutor remembers
            <span className="font-normal text-muted">
              · {notes.length} note{notes.length === 1 ? '' : 's'}
            </span>
          </h3>
          <button
            type="button"
            onClick={() => setClearOpen(true)}
            className="min-h-11 sm:min-h-6 px-2 py-1 bg-sheet border border-hairline hover:border-crimson hover:text-crimson text-xs font-bold text-pencil inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden /> Clear all
          </button>
        </div>

        {record.summary && (
          <p
            {...scriptAttrs(record.summary)}
            className="text-sm text-pencil leading-relaxed whitespace-pre-wrap break-words"
          >
            {record.summary}
          </p>
        )}

        {notes.length > 0 && (
          <div>
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-controls={notesId}
              className="min-h-11 sm:min-h-6 px-1 -mx-1 text-sm font-bold text-magenta hover:text-magenta-deep underline underline-offset-2 cursor-pointer"
            >
              {expanded ? 'Hide the notes' : `Show all notes (${notes.length})`}
            </button>
            {expanded && (
              <ul id={notesId} className="mt-2 space-y-1.5">
                {notes.map((entry) => (
                  <li
                    key={noteKey(entry)}
                    className="flex items-start justify-between gap-2 text-sm text-pencil bg-sheet border border-panel px-2 py-1.5"
                  >
                    <span className="min-w-0 break-words">
                      <span
                        {...scriptAttrs(entry.topic)}
                        className="text-xs font-bold text-ink mr-1.5"
                      >
                        {entry.topic}
                      </span>
                      <span {...scriptAttrs(entry.note)}>{entry.note}</span>
                    </span>
                    <button
                      type="button"
                      aria-label="Delete this note"
                      onClick={() => handleDelete(entry)}
                      className="shrink-0 min-h-11 min-w-11 sm:min-h-6 sm:min-w-6 -my-2 sm:my-0 -mr-1 inline-flex items-center justify-center text-muted hover:text-crimson cursor-pointer transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {pendingDelete && (
          <p role="status" className="flex flex-wrap items-center gap-x-2 text-sm text-ink">
            <span>Note deleted</span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={handleUndo}
              className="min-h-11 sm:min-h-6 font-bold text-magenta hover:text-magenta-deep underline underline-offset-2 cursor-pointer"
            >
              Undo
            </button>
          </p>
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
          // Everything goes, so a note waiting for its Undo has nothing left to delete.
          pendingRef.current = null;
          setPendingDelete(null);
          void clearLearnerMemory(bank.id);
        }}
        onCancel={() => setClearOpen(false)}
      />
    </>
  );
};
