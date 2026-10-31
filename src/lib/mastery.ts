/**
 * Turns the bank's stored attempt statistics into tutor context.
 *
 * Every question already records `timesSeen`, `timesCorrect`, `timesWrong`, and `lastAttemptedAt`,
 * but the tutor was given an empty list, so questions like "which topics am I weakest at?" were
 * answered from guesswork. This module derives the real picture from those stats.
 */

import type { QuestionRecord } from '../db/database';

export interface TopicMastery {
  topic: string;
  unit: string;
  total: number;
  seen: number;
  correct: number;
  wrong: number;
  /** Correct / seen, or null when the topic has not been attempted yet. */
  accuracy: number | null;
  /** Questions in this topic that have never been attempted. */
  unseen: number;
}

export interface MasterySummary {
  topics: TopicMastery[];
  /** Lowest accuracy first; only topics that were actually attempted. */
  weakestTopics: string[];
  /** Highest wrong count first, including topics never attempted. */
  needsWorkTopics: string[];
  /** Topics with no attempts at all. */
  untouchedTopics: string[];
  totals: {
    questions: number;
    seen: number;
    correct: number;
    wrong: number;
    accuracy: number | null;
    unseen: number;
  };
}

/** Groups a topic into a coarse unit name ("Functions — Domain" -> "Functions"). */
export function unitOf(topic: string): string {
  const value = String(topic || '').trim() || 'General';
  return value.split(/\s*[—–:|-]\s*/)[0].trim() || 'General';
}

/** Builds the mastery picture the tutor needs. Pure, so it can be tested without a browser. */
export function summarizeMastery(questions: QuestionRecord[]): MasterySummary {
  const byTopic = new Map<string, TopicMastery>();

  for (const q of questions) {
    const topic = (q.topic || 'General').trim() || 'General';
    const entry =
      byTopic.get(topic) ??
      ({
        topic,
        unit: unitOf(topic),
        total: 0,
        seen: 0,
        correct: 0,
        wrong: 0,
        accuracy: null,
        unseen: 0
      } satisfies TopicMastery);

    entry.total += 1;
    const seen = Math.max(0, q.stats?.timesSeen ?? 0);
    entry.seen += seen;
    entry.correct += Math.max(0, q.stats?.timesCorrect ?? 0);
    entry.wrong += Math.max(0, q.stats?.timesWrong ?? 0);
    if (seen === 0) entry.unseen += 1;

    byTopic.set(topic, entry);
  }

  const topics = Array.from(byTopic.values()).map((t) => ({
    ...t,
    accuracy: t.seen > 0 ? t.correct / t.seen : null
  }));

  const attempted = topics.filter((t) => t.seen > 0);
  const weakestTopics = [...attempted]
    .sort((a, b) => (a.accuracy ?? 1) - (b.accuracy ?? 1))
    .slice(0, 5)
    .map((t) => t.topic);

  // "Needs work" also counts topics with wrong answers but few attempts, plus never-attempted
  // topics — those are gaps the student does not know about yet.
  const needsWorkTopics = [...topics]
    .sort((a, b) => {
      const aScore = a.wrong * 2 + (a.unseen > 0 ? a.unseen : 0);
      const bScore = b.wrong * 2 + (b.unseen > 0 ? b.unseen : 0);
      return bScore - aScore;
    })
    .filter((t) => t.wrong > 0 || t.seen === 0)
    .slice(0, 5)
    .map((t) => t.topic);

  const untouchedTopics = topics.filter((t) => t.seen === 0).map((t) => t.topic);

  const seen = topics.reduce((s, t) => s + t.seen, 0);
  const correct = topics.reduce((s, t) => s + t.correct, 0);
  const wrong = topics.reduce((s, t) => s + t.wrong, 0);

  return {
    topics,
    weakestTopics,
    needsWorkTopics,
    untouchedTopics,
    totals: {
      questions: questions.length,
      seen,
      correct,
      wrong,
      accuracy: seen > 0 ? correct / seen : null,
      unseen: topics.reduce((s, t) => s + t.unseen, 0)
    }
  };
}

/** A compact, prompt-friendly block the tutor can read without a huge token cost. */
export function formatMasteryForPrompt(summary: MasterySummary): string {
  if (summary.totals.questions === 0) return '';

  const lines: string[] = [];
  const pct = (v: number | null) => (v === null ? 'untried' : `${Math.round(v * 100)}%`);

  lines.push(
    `Questions: ${summary.totals.questions} total, ${summary.totals.unseen} never attempted. ` +
      `Overall accuracy: ${pct(summary.totals.accuracy)} across ${summary.totals.seen} answers.`
  );

  const attempted = summary.topics
    .filter((t) => t.seen > 0)
    .sort((a, b) => (a.accuracy ?? 0) - (b.accuracy ?? 0))
    .slice(0, 8);

  if (attempted.length > 0) {
    lines.push(
      'Topic accuracy (weakest first): ' +
        attempted
          .map((t) => `${t.topic} ${pct(t.accuracy)} (${t.correct}/${t.seen})`)
          .join('; ')
    );
  }

  if (summary.untouchedTopics.length > 0) {
    lines.push(`Never attempted: ${summary.untouchedTopics.slice(0, 8).join('; ')}`);
  }

  return lines.join('\n');
}
