/**
 * Progress writes for practice that happens OUTSIDE exams: lesson quizzes and tutor chat
 * quizzes. Answers keyed by the question's serialCode land in the same per-question stats
 * and SM-2 review queue as a graded exam, so every way of practising feeds one schedule.
 *
 * Deliberately advisory: a failed write never breaks the reader or the chat.
 */

import type { QuestionRecord } from '../db/database';
import { updateQuestionStats } from './bankStats';
import { updateReviewQueueAfterExam } from './reviewQueue';

export async function recordLessonAnswer(
  bankId: string,
  serialCode: string | undefined,
  correct: boolean,
  questions: QuestionRecord[]
): Promise<void> {
  if (!serialCode) return;
  const question = questions.find((q) => q.serialCode === serialCode);
  if (!question) return;
  try {
    // Transactional stats patch against the FRESH record: the `questions` snapshot
    // passed in can predate a concurrent finalize, and a whole-record put from it
    // would revert that finalize's increments.
    await updateQuestionStats(question.id, (fresh) => {
      const stats = fresh.stats ?? {
        timesSeen: 0,
        timesCorrect: 0,
        timesWrong: 0,
        bookmarked: false
      };
      return {
        timesSeen: stats.timesSeen + 1,
        timesCorrect: stats.timesCorrect + (correct ? 1 : 0),
        timesWrong: stats.timesWrong + (correct ? 0 : 1),
        lastAttemptedAt: Date.now(),
        bookmarked: stats.bookmarked
      };
    });
    await updateReviewQueueAfterExam(bankId, [{ questionId: question.id, isCorrect: correct }]);
    window.dispatchEvent(new Event('study-chat-mastery-updated'));
  } catch {
    /* practice progress is advisory — never break the reader over a storage failure */
  }
}
