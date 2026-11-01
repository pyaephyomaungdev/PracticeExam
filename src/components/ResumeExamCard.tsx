import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Clock, Play, Trash2 } from 'lucide-react';
import { db, type ExamSessionRecord } from '../db/database';
import { ConfirmModal } from './ui/ConfirmModal';

interface ResumeExamCardProps {
  /** When set, only sessions started from this bank are offered (bank detail page). */
  bankId?: string;
  /** Called after a discard so parents can reload their own queries. */
  onRefresh?: () => void;
}

const isItemAnswered = (it: ExamSessionRecord['items'][number]) =>
  Array.isArray(it.userAnswer)
    ? it.userAnswer.length > 0
    : it.userAnswer !== undefined && String(it.userAnswer).trim() !== '';

/**
 * "Your paper in progress" — surfaces abandoned exam attempts, which previously became
 * unreachable the moment the student left the exam screen. Renders nothing when there is
 * nothing to resume, so it can sit at the top of any page without layout cost.
 */
export const ResumeExamCard: React.FC<ResumeExamCardProps> = ({ bankId, onRefresh }) => {
  const navigate = useNavigate();
  const [discardTarget, setDiscardTarget] = useState<ExamSessionRecord | null>(null);

  const inProgressSessions = useLiveQuery(
    () =>
      bankId
        ? db.examSessions.where('bankId').equals(bankId).filter((s) => s.status === 'in_progress').toArray()
        : db.examSessions.filter((s) => s.status === 'in_progress').toArray(),
    [bankId]
  );

  if (!inProgressSessions || inProgressSessions.length === 0) return null;

  const handleDiscard = async () => {
    if (!discardTarget) return;
    await db.examSessions.delete(discardTarget.id);
    setDiscardTarget(null);
    onRefresh?.();
  };

  return (
    <>
      <section className="space-y-4" aria-label="Exams in progress">
        {inProgressSessions.map((session) => {
          const answered = session.items.filter(isItemAnswered).length;
          const wallElapsedSec = Math.floor((Date.now() - session.startedAt) / 1000);
          const remainingSec =
            session.mode === 'timed' ? Math.max(session.timeLimitSec - wallElapsedSec, 0) : null;
          const expired = remainingSec !== null && remainingSec <= 0;
          const formatClock = (total: number) =>
            `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

          return (
            <div
              key={session.id}
              className="bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] text-left"
            >
              {/* Amber, not crimson: an in-progress paper is pending work, not an error —
                  crimson stays reserved for deadline-critical and destructive states. */}
              <div className="px-4 py-2 bg-[#FFFBEB] border-b border-[#B45309] flex items-center justify-between gap-2">
                <span className="font-mono-code text-[11px] font-bold text-[#B45309] uppercase tracking-wide">
                  Paper in progress
                </span>
                <span className="font-mono-code text-[11px] font-bold text-[#B45309] tabular-nums uppercase">
                  {session.mode === 'timed' ? 'Timed' : 'Practice'}
                </span>
              </div>
              <div className="px-4 py-3.5 space-y-3">
                <div className="min-w-0">
                  <div className="font-serif-exam font-bold text-sm sm:text-base text-[#18181B] truncate">
                    {session.bankTitle}
                  </div>
                  <div className="font-mono-code text-[11px] text-[#52525B] mt-0.5 tabular-nums">
                    Started {new Date(session.startedAt).toLocaleString()} · {answered}/
                    {session.items.length} answered
                    {remainingSec !== null && !expired && (
                      <> · {formatClock(remainingSec)} remaining</>
                    )}
                  </div>
                </div>
                <div
                  className="h-0.5 bg-[#D4D4D8] relative overflow-hidden"
                  role="progressbar"
                  aria-valuenow={answered}
                  aria-valuemin={0}
                  aria-valuemax={session.items.length}
                  aria-label={`${answered} of ${session.items.length} answered`}
                >
                  <div
                    className="absolute inset-y-0 left-0 bg-[#BE185D] transition-[width] duration-300"
                    style={{ width: `${(answered / Math.max(session.items.length, 1)) * 100}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => navigate(`/exams/${session.id}`)}
                    className="px-4 py-2 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer transition-all w-full sm:w-auto justify-center"
                  >
                    {expired ? <Clock className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    {expired ? 'Grade & review paper' : 'Resume exam'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setDiscardTarget(session)}
                    className="font-mono-code text-[11px] text-[#3F3F46] hover:text-[#B91C1C] underline underline-offset-2 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    Discard paper
                  </button>
                </div>
                {expired && (
                  <p className="font-mono-code text-[11px] text-[#B45309]">
                    The countdown ran out while you were away — opening the paper now grades it as-is.
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </section>

      <ConfirmModal
        open={Boolean(discardTarget)}
        title="Discard this exam attempt?"
        description={`"${discardTarget?.bankTitle ?? ''}" and the ${discardTarget?.items.filter(isItemAnswered).length ?? 0} answer(s) saved on it will be permanently deleted. This cannot be undone.`}
        confirmLabel="Discard paper"
        cancelLabel="Keep paper"
        variant="danger"
        onConfirm={handleDiscard}
        onCancel={() => setDiscardTarget(null)}
      />
    </>
  );
};
