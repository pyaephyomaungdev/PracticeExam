import { AlertTriangle, ArrowLeft, FileText, Play } from 'lucide-react';
import type { ExamSessionRecord } from '../db/database';
import { enumLabel } from '../lib/labels';
import { formatMarks } from '../lib/examScoring';
import { formatDurationWords } from '../lib/examPace';
import { scriptAttrs } from '../lib/lang';
import { Button } from './ui';

/**
 * The pre-start cover card: what the student sees between "Start exam" on the setup screen and
 * the first item. It mirrors an invigilator's briefing — sections, marks, time targets and
 * the honest-stakes rules — and holds the clock at zero until the student presses Begin
 * (the wall-clock anchor is written by the parent at that moment).
 *
 * Register rule: exam-booklet voice ("TIMED PAPER", marks math), never engineering voice.
 */
export const ExamBriefingCard: React.FC<{
  session: ExamSessionRecord;
  onBegin: () => void;
  /** Leave without starting. The paper stays "not started" and can be opened from the bank. */
  onLeave?: () => void;
  beginning?: boolean;
}> = ({ session, onBegin, onLeave, beginning = false }) => {
  const sections = session.blueprint?.sections ?? [];
  const totalMarks = session.totalMarks ?? session.maxMarks ?? 0;
  const minutes = Math.round(session.timeLimitSec / 60);
  const paceTarget = formatDurationWords(
    Math.floor(session.timeLimitSec / Math.max(session.items.length, 1))
  );

  return (
    <div className="min-h-dvh bg-booklet flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-sheet border-2 border-ink shadow-lift">
        {/* Cover header: a long (or Myanmar) bank title wraps and the paper stamp drops below it,
            instead of the title being cut off. */}
        <div className="px-5 py-3.5 bg-ink text-booklet flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <span
              className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0 mt-0.5"
              aria-hidden="true"
            >
              <FileText className="w-3.5 h-3.5" />
            </span>
            <h1
              {...scriptAttrs(session.bankTitle)}
              className="min-w-0 break-words font-serif-exam text-base sm:text-lg font-bold"
            >
              {session.bankTitle}
            </h1>
          </div>
          <span className="font-mono-code text-xs px-2 py-0.5 border border-magenta-bright text-magenta-bright font-bold shrink-0">
            {session.mode === 'timed' ? 'TIMED PAPER' : 'PRACTICE PAPER'}
          </span>
        </div>

        <div className="p-5 sm:p-8 space-y-5">
          {/* Paper arithmetic readout */}
          <div className="grid grid-cols-3 border border-ink divide-x divide-ink font-mono-code text-center bg-white">
            <div className="py-3">
              <div className="text-lg font-bold text-ink tabular-nums">{session.items.length}</div>
              <div className="text-xs font-bold text-muted">QUESTIONS</div>
            </div>
            <div className="py-3">
              <div className="text-lg font-bold text-ink tabular-nums">
                {formatMarks(totalMarks)}
              </div>
              <div className="text-xs font-bold text-muted">MARKS</div>
            </div>
            <div className="py-3">
              <div className="text-lg font-bold text-ink tabular-nums">
                {session.mode === 'timed' ? minutes : '—'}
              </div>
              <div className="text-xs font-bold text-muted">
                {session.mode === 'timed' ? 'MINUTES' : 'UNTIMED'}
              </div>
            </div>
          </div>

          {/* Section cover rows — Full Mock papers print their stored per-section targets */}
          {sections.length > 0 && (
            <div className="border border-ink divide-y divide-hairline">
              {sections.map((s) => (
                <div
                  key={s.id}
                  className="px-3 py-2 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 bg-white"
                >
                  <span
                    {...scriptAttrs(`${s.label} ${s.title}`)}
                    className="min-w-0 break-words font-serif-exam font-bold text-sm text-ink"
                  >
                    {s.label} — {s.title}
                  </span>
                  <span className="font-mono-code text-xs font-bold text-muted tabular-nums">
                    {s.questionCount} × {formatMarks(s.marksPerQuestion)} marks
                    {s.timeLimitMin ? ` · target ${s.timeLimitMin} min` : ''}
                    {(s.negativeMarks ?? 0) > 0
                      ? ` · −${formatMarks(s.negativeMarks ?? 0)}/wrong`
                      : ''}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Pace target for every timed paper; sectioned papers also print their own targets
              above. (Setup always stores at least one section, so gating on "no sections" hid
              this line on almost every paper.) */}
          {session.mode === 'timed' && (
            <p className="text-sm font-bold text-pencil">
              Steady pace: about {paceTarget} per question.
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <span className="font-mono-code text-xs font-bold px-2 py-0.5 border border-ink bg-white text-ink">
              {enumLabel(session.selectionStrategy)}
            </span>
            {/* Keyboard shortcuts only help with a keyboard: hidden on phones. */}
            <span className="hidden sm:inline-flex font-mono-code text-xs font-bold px-2 py-0.5 border border-hairline bg-panel text-muted">
              A–H answer · T/F true–false · ← → move · M flag · S submit
            </span>
          </div>

          {session.mode === 'timed' ? (
            <p className="p-3 bg-amber-tint border border-amber text-amber-deep text-xs font-bold leading-relaxed flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber" />
              <span>
                The countdown starts when you press Begin and runs on the wall clock — leaving this
                page never pauses it. At 0:00 the paper submits itself.
              </span>
            </p>
          ) : (
            <p className="text-xs text-muted leading-relaxed">
              Untimed practice: the clock tracks elapsed time only, the session pauses while you are
              away, and hints and the tutor stay available throughout.
            </p>
          )}

          <Button
            size="lg"
            fullWidth
            onClick={onBegin}
            disabled={beginning}
            autoFocus
            leftIcon={<Play className="w-4 h-4" aria-hidden />}
            className="min-h-11 py-3"
          >
            Begin the paper
          </Button>
          {onLeave && (
            <Button
              variant="ghost"
              size="sm"
              fullWidth
              onClick={onLeave}
              disabled={beginning}
              leftIcon={<ArrowLeft className="w-3.5 h-3.5" aria-hidden />}
              className="min-h-11 sm:min-h-9 -mt-2"
            >
              Not now — back to the bank
            </Button>
          )}
        </div>
      </div>
    </div>
  );
};
