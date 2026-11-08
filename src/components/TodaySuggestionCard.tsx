import React, { useId } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarClock, Play, RefreshCw, Target } from 'lucide-react';
import { db, type ExamSessionRecord, type QuestionRecord } from '../db/database';
import { pickTodaySuggestion, type TodaySuggestion } from '../lib/progress';
import { scriptAttrs } from '../lib/lang';
import { Button } from './ui';

/**
 * When each bank last had a paper finished, read from the indexes alone. A paper record holds
 * every question it asked, so loading them all on each Home visit cost megabytes on a phone; the
 * suggestion only needs to know which banks were practised, and when.
 */
async function lastFinishedPaperByBank(): Promise<Map<string, number>> {
  const completed = new Set(
    await db.examSessions.where('status').equals('completed').primaryKeys()
  );
  const bankOf = new Map<string, string>();
  const finishedAt = new Map<string, number>();
  await db.examSessions.orderBy('bankId').eachKey((bankId, cursor) => {
    if (completed.has(cursor.primaryKey)) bankOf.set(cursor.primaryKey, String(bankId));
  });
  // completedAt wins over startedAt (legacy papers have no completedAt).
  await db.examSessions.orderBy('startedAt').eachKey((at, cursor) => {
    if (completed.has(cursor.primaryKey)) finishedAt.set(cursor.primaryKey, Number(at));
  });
  await db.examSessions.orderBy('completedAt').eachKey((at, cursor) => {
    if (completed.has(cursor.primaryKey)) finishedAt.set(cursor.primaryKey, Number(at));
  });
  const latest = new Map<string, number>();
  for (const [sessionId, bankId] of bankOf) {
    const at = finishedAt.get(sessionId) ?? 0;
    latest.set(bankId, Math.max(latest.get(bankId) ?? 0, at));
  }
  return latest;
}

interface SuggestionData {
  suggestion: TodaySuggestion;
  /** A paper is waiting on the Resume card, which then owns the page's one magenta action. */
  paperInProgress: boolean;
}

/** Reads just enough of the database to pick today's suggestion. */
async function readSuggestion(): Promise<SuggestionData | null> {
  const banks = await db.questionBanks.toArray();
  if (banks.length === 0) return null;
  const now = Date.now();
  // Only what the decision needs: exam dates are on the bank rows, due reviews come from the
  // dueAt index, papers from the indexes above. Questions are read per bank, below.
  const [dueReviewItems, lastPaper, papersInProgress] = await Promise.all([
    db.reviewItems.where('dueAt').belowOrEqual(now).toArray(),
    lastFinishedPaperByBank(),
    db.examSessions.where('status').equals('in_progress').count()
  ]);
  // pickTodaySuggestion reads only the status and finish time of a bank's papers, so one
  // stand-in per practised bank carries its latest finish time.
  const sessionsByBank = new Map<string, ExamSessionRecord[]>();
  for (const [bankId, at] of lastPaper) {
    sessionsByBank.set(bankId, [
      { bankId, status: 'completed', startedAt: at, completedAt: at } as ExamSessionRecord
    ]);
  }
  const questionsByBank = new Map<string, QuestionRecord[]>();
  const pick = () =>
    pickTodaySuggestion({
      banks,
      questionsByBank,
      sessionsByBank,
      reviewItems: dueReviewItems,
      now
    });

  let suggestion = pick();
  // A weak topic needs that bank's questions. Read them one bank at a time, most recently
  // practised first, and stop at the first bank that has one (the order pickTodaySuggestion
  // checks them in), instead of reading every question of every bank.
  if (suggestion.kind === 'first_exam' || suggestion.kind === 'all_clear') {
    const practised = banks
      .filter((b) => lastPaper.has(b.id))
      .sort((a, b) => (lastPaper.get(b.id) ?? 0) - (lastPaper.get(a.id) ?? 0));
    for (const bank of practised) {
      questionsByBank.set(bank.id, await db.questions.where('bankId').equals(bank.id).toArray());
      suggestion = pick();
      if (suggestion.kind === 'weak_topic') break;
    }
  }
  return { suggestion, paperInProgress: papersInProgress > 0 };
}

/**
 * "Suggested next step" for the home page — one honest recommendation derived from the
 * student's own data (upcoming exam, due reviews, weakest topic, or an untried bank).
 * Renders nothing when there is nothing worth suggesting, so it never invents busywork.
 */
export const TodaySuggestionCard: React.FC = () => {
  const navigate = useNavigate();
  const headingId = useId();

  const data = useLiveQuery<SuggestionData | null>(
    () =>
      // The card is optional: a failed read hides it instead of taking Home down with it.
      readSuggestion().catch((err) => {
        console.warn('[TodaySuggestionCard] could not read the suggestion:', err);
        return null;
      }),
    []
  );

  if (!data) return null;
  const { suggestion, paperInProgress } = data;
  if (suggestion.kind === 'all_clear') return null;

  // Bank titles and topics can be Myanmar: they wrap (never truncate) and carry scriptAttrs so
  // the taller line box keeps stacked marks from being clipped.
  const bankTitle = (
    <span {...scriptAttrs(suggestion.bankTitle)} className="min-w-0 break-words">
      {suggestion.bankTitle}
    </span>
  );

  let title: React.ReactNode = null;
  let detail: React.ReactNode = null;
  let cta: { label: string; icon: React.ReactNode; onClick: () => void } | null = null;

  switch (suggestion.kind) {
    case 'exam_countdown':
      title = bankTitle;
      detail =
        suggestion.daysLeft === 0
          ? 'Your exam is today. A quick mock now is the best warm-up.'
          : `Your exam is in ${suggestion.daysLeft} day${suggestion.daysLeft === 1 ? '' : 's'}. Sit a mock while there is still time to revise.`;
      cta = {
        label: 'Open bank',
        icon: <CalendarClock className="w-4 h-4" />,
        onClick: () => navigate(`/banks/${suggestion.bankId}`)
      };
      break;
    case 'review_due':
      title = bankTitle;
      detail = `${suggestion.dueCount} question${suggestion.dueCount === 1 ? ' from your past exams is' : 's from your past exams are'} due for another try.`;
      cta = {
        label: `Review ${suggestion.dueCount} due question${suggestion.dueCount === 1 ? '' : 's'}`,
        icon: <RefreshCw className="w-4 h-4" />,
        onClick: () => navigate(`/banks/${suggestion.bankId}/review`)
      };
      break;
    case 'weak_topic':
      title = (
        <>
          Weakest topic:{' '}
          <span {...scriptAttrs(suggestion.topic)} className="min-w-0 break-words">
            {suggestion.topic}
          </span>
        </>
      );
      detail = (
        <>
          {Math.round(suggestion.accuracy * 100)}% correct so far in {bankTitle}
        </>
      );
      cta = {
        label: 'Practise this topic',
        icon: <Target className="w-4 h-4" />,
        onClick: () =>
          navigate(
            `/banks/${suggestion.bankId}/setup?topics=${encodeURIComponent(suggestion.topic)}`
          )
      };
      break;
    case 'first_exam':
      title = bankTitle;
      detail = "You haven't taken an exam from this bank yet.";
      cta = {
        label: 'Take an exam',
        icon: <Play className="w-4 h-4" />,
        onClick: () => navigate(`/banks/${suggestion.bankId}/setup`)
      };
      break;
  }

  return (
    <section
      aria-labelledby={headingId}
      className="bg-white border-2 border-ink shadow-lift text-left"
    >
      <div className="px-4 py-3.5 space-y-3">
        <div className="min-w-0 space-y-1">
          <h2 id={headingId} className="text-xs font-bold text-pencil">
            Suggested next step
          </h2>
          <p className="font-serif-exam font-bold text-base text-ink min-w-0 break-words">
            {title}
          </p>
          <p className="text-sm text-pencil min-w-0 break-words">{detail}</p>
        </div>
        {cta && (
          // Secondary while a paper is in progress: the Resume card above holds the page's one
          // magenta action then.
          <Button
            variant={paperInProgress ? 'secondary' : 'primary'}
            size="lg"
            leftIcon={cta.icon}
            onClick={cta.onClick}
            className="w-full sm:w-auto min-h-11 font-sans"
          >
            {cta.label}
          </Button>
        )}
      </div>
    </section>
  );
};
