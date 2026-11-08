import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Clock, Play, Trash2 } from 'lucide-react';
import { db, type ExamSessionRecord } from '../db/database';
import { ConfirmModal } from './ui/ConfirmModal';
import { Button } from './ui/Button';
import { isExamItemAnswered } from '../lib/examScoring';
import { scriptAttrs } from '../lib/lang';

interface ResumeExamCardProps {
  /** When set, only sessions started from this bank are offered (bank detail page). */
  bankId?: string;
  /** Called after a discard so parents can reload their own queries. */
  onRefresh?: () => void;
  /**
   * Style of the Resume button. `secondary` on pages whose own primary action is something
   * else (exam setup's Start exam), so the screen keeps one magenta button.
   */
  actionVariant?: 'primary' | 'secondary';
}

const isItemAnswered = isExamItemAnswered;

/**
 * "Your paper in progress" — surfaces abandoned exam attempts, which previously became
 * unreachable the moment the student left the exam screen. Renders nothing when there is
 * nothing to resume, so it can sit at the top of any page without layout cost.
 */
export const ResumeExamCard: React.FC<ResumeExamCardProps> = ({
  bankId,
  onRefresh,
  actionVariant = 'primary'
}) => {
  const navigate = useNavigate();
  const [discardTarget, setDiscardTarget] = useState<ExamSessionRecord | null>(null);

  const inProgressSessions = useLiveQuery(
    () =>
      bankId
        ? db.examSessions
            .where('bankId')
            .equals(bankId)
            .filter((s) => s.status === 'in_progress')
            .toArray()
        : db.examSessions.filter((s) => s.status === 'in_progress').toArray(),
    [bankId]
  );

  // Re-render every 30 s while a begun timed paper is listed, so "mm:ss remaining" and the
  // switch to "Time ran out" stay true (the live query only re-runs on database writes).
  const hasLiveCountdown = Boolean(
    inProgressSessions?.some((s) => s.mode === 'timed' && (s.briefedAt || s.elapsedSec > 0))
  );
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!hasLiveCountdown) return;
    const id = window.setInterval(() => setTick((n) => n + 1), 30_000);
    return () => window.clearInterval(id);
  }, [hasLiveCountdown]);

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
          // Never begun: the student left on the briefing card. Its countdown has not started
          // (Begin anchors it), so showing time running down or "time ran out" would be false.
          const notStarted = !session.briefedAt && session.elapsedSec === 0 && answered === 0;
          const wallElapsedSec = Math.floor((Date.now() - session.startedAt) / 1000);
          const remainingSec =
            session.mode === 'timed' && !notStarted
              ? Math.max(session.timeLimitSec - wallElapsedSec, 0)
              : null;
          const expired = remainingSec !== null && remainingSec <= 0;
          const paperMinutes = Math.round(session.timeLimitSec / 60);
          const formatClock = (total: number) =>
            `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

          return (
            <div key={session.id} className="bg-white border-2 border-ink shadow-lift text-left">
              {/* Amber, not crimson: an in-progress paper is pending work, not an error —
                  crimson stays reserved for deadline-critical and destructive states. */}
              <div className="px-4 py-2 bg-amber-tint border-b border-amber flex items-center justify-between gap-2">
                <span className="font-mono-code text-xs font-bold text-amber uppercase tracking-wide">
                  {notStarted ? 'Paper not started' : 'Paper in progress'}
                </span>
                <span className="font-mono-code text-xs font-bold text-amber tabular-nums uppercase">
                  {session.mode === 'timed' ? 'Timed' : 'Practice'}
                </span>
              </div>
              <div className="px-4 py-3.5 space-y-3">
                <div className="min-w-0">
                  <div
                    {...scriptAttrs(session.bankTitle)}
                    className="min-w-0 break-words font-serif-exam font-bold text-sm sm:text-base text-ink"
                  >
                    {session.bankTitle}
                  </div>
                  <div className="font-mono-code text-xs text-muted mt-0.5 tabular-nums">
                    {notStarted ? (
                      <>
                        Created {new Date(session.startedAt).toLocaleString()} ·{' '}
                        {session.items.length} questions
                        {session.mode === 'timed' && <> · {paperMinutes}-minute paper</>}
                      </>
                    ) : (
                      <>
                        Started {new Date(session.startedAt).toLocaleString()} · {answered}/
                        {session.items.length} answered
                        {remainingSec !== null && !expired && (
                          <> · {formatClock(remainingSec)} remaining</>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <div
                  className="h-0.5 bg-hairline relative overflow-hidden"
                  role="progressbar"
                  aria-valuenow={answered}
                  aria-valuemin={0}
                  aria-valuemax={session.items.length}
                  aria-label={`${answered} of ${session.items.length} answered`}
                >
                  <div
                    className="absolute inset-y-0 left-0 bg-magenta transition-[width] duration-300"
                    style={{ width: `${(answered / Math.max(session.items.length, 1)) * 100}%` }}
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {/* The bank id rides along in navigation state, so a paper that turns out to
                      be gone (discarded in another tab) can still send the student to its bank. */}
                  <Button
                    variant={actionVariant}
                    size="lg"
                    onClick={() =>
                      navigate(`/exams/${session.id}`, { state: { bankId: session.bankId } })
                    }
                    leftIcon={
                      expired ? (
                        <Clock className="w-4 h-4" aria-hidden />
                      ) : (
                        <Play className="w-4 h-4" aria-hidden />
                      )
                    }
                    className="w-full sm:w-auto min-h-11 sm:min-h-0"
                  >
                    {expired ? 'Grade & review paper' : notStarted ? 'Open paper' : 'Resume exam'}
                  </Button>
                  <button
                    type="button"
                    onClick={() => setDiscardTarget(session)}
                    className="min-h-11 sm:min-h-6 px-1 font-mono-code text-xs text-pencil hover:text-crimson underline underline-offset-2 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    Discard paper
                  </button>
                </div>
                {expired && (
                  <p className="font-mono-code text-xs text-amber">
                    Time ran out — opening grades the paper as-is.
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
