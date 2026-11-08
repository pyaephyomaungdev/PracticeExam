import React, { useMemo } from 'react';
import { Compass, Sparkles, Layers, HelpCircle, ArrowRight } from 'lucide-react';
import type { QuestionRecord } from '../db/database';
import { scriptAttrs } from '../lib/lang';

/**
 * Guided prompts for the tutor.
 *
 * A blank chat box is hard to start from, so this surfaces the three things a stuck student
 * actually wants: the easiest question to begin with, what else this question could become, and
 * which unit to study first. Every prompt is built from the student's own bank — never invented.
 */

export interface GuidedPrompt {
  id: string;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  /** The message actually sent to the tutor. */
  prompt: string;
}

/** Groups questions into units, deriving a unit name from the topic's leading phrase. */
export function deriveUnits(questions: QuestionRecord[]): Array<{
  unit: string;
  count: number;
  topics: string[];
}> {
  const byUnit = new Map<string, { count: number; topics: Set<string> }>();

  for (const q of questions) {
    const rawTopic = (q.topic || '').trim();
    const topic = rawTopic || 'General';
    // "Functions — Domain and Range" and "Functions: Domain" both belong to "Functions".
    const unit = topic.split(/\s*[—–:|-]\s*/)[0].trim() || 'General';
    const entry = byUnit.get(unit) ?? { count: 0, topics: new Set<string>() };
    entry.count += 1;
    entry.topics.add(topic);
    byUnit.set(unit, entry);
  }

  return Array.from(byUnit.entries())
    .map(([unit, v]) => ({ unit, count: v.count, topics: Array.from(v.topics).slice(0, 6) }))
    .sort((a, b) => b.count - a.count);
}

/**
 * Picks the easiest unanswered question: lowest difficulty first, then the one seen least.
 *
 * Difficulty order is a fixed ranking rather than the model's own wording, so a bank with one
 * "foundation" question reliably offers that one first.
 */
export function pickEasiestQuestion(questions: QuestionRecord[]): QuestionRecord | null {
  if (questions.length === 0) return null;
  const rank: Record<string, number> = { foundation: 0, exam_level: 1, challenging: 2 };
  return [...questions].sort((a, b) => {
    const byDifficulty = (rank[a.difficulty] ?? 1) - (rank[b.difficulty] ?? 1);
    if (byDifficulty !== 0) return byDifficulty;
    return (a.stats?.timesSeen ?? 0) - (b.stats?.timesSeen ?? 0);
  })[0];
}

/** The next question to try after `current`, staying in the same topic when possible. */
export function pickFollowUpQuestion(
  questions: QuestionRecord[],
  current: QuestionRecord | null
): QuestionRecord | null {
  if (!current) return null;
  const sameTopic = questions.filter((q) => q.id !== current.id && q.topic === current.topic);
  if (sameTopic.length > 0) return sameTopic[0];
  const sameDifficulty = questions.filter(
    (q) => q.id !== current.id && q.difficulty === current.difficulty
  );
  return sameDifficulty[0] ?? null;
}

export const GuidedPrompts: React.FC<{
  questions: QuestionRecord[];
  currentQuestion?: QuestionRecord | null;
  onAsk: (prompt: string) => void;
  disabled?: boolean;
  compact?: boolean;
  studentHobby?: string;
}> = ({ questions, currentQuestion, onAsk, disabled = false, compact = false, studentHobby }) => {
  const units = useMemo(() => deriveUnits(questions).slice(0, 4), [questions]);
  const easiest = useMemo(() => pickEasiestQuestion(questions), [questions]);
  const followUp = useMemo(
    () => pickFollowUpQuestion(questions, currentQuestion ?? null),
    [questions, currentQuestion]
  );

  const prompts: GuidedPrompt[] = [];

  if (easiest) {
    prompts.push({
      id: 'easiest',
      icon: Compass,
      label: 'Start with the easiest question',
      prompt: `I want to start with the easiest question in this bank. The one I found is (${easiest.serialCode}, topic: ${easiest.topic}, difficulty: ${easiest.difficulty}). Walk me through it step by step, then give me one similar question to try.`
    });
  }

  prompts.push({
    id: 'variants',
    icon: Sparkles,
    label: currentQuestion
      ? 'What variations of this question exist?'
      : 'What variations of a question like this exist?',
    prompt: currentQuestion
      ? `This question is about "${currentQuestion.topic}". What other forms could an exam question on this topic take? Give me 3 likely variants and what changes in each one.`
      : `What are the most common question forms in this course? Group them by topic and tell me which form the exam favours.`
  });

  if (studentHobby) {
    prompts.push({
      id: 'hobby_analogy',
      icon: Sparkles,
      label: `Explain via my hobby: ${studentHobby}`,
      prompt: currentQuestion
        ? `I am having trouble visualizing this question (${currentQuestion.serialCode}, ${currentQuestion.topic}). Since my favorite hobby is "${studentHobby}", could you explain the core intuition and mechanism using an everyday analogy from ${studentHobby}?`
        : `Could you give me an intuitive overview of the most critical concepts in this bank using analogies related to my favorite hobby: "${studentHobby}"?`
    });
  }

  if (followUp) {
    prompts.push({
      id: 'next',
      icon: ArrowRight,
      label: 'What should I try next?',
      prompt: `I just worked on "${currentQuestion?.topic ?? followUp.topic}". What should I practise next? The next question I have is ${followUp.serialCode}.`
    });
  }

  if (units.length > 0) {
    prompts.push({
      id: 'unit',
      icon: Layers,
      label: 'Which unit should I start with?',
      prompt: `Which unit should I study first? These are the units in my bank: ${units
        .map((u) => `${u.unit} (${u.count} questions)`)
        .join(', ')}. Tell me the order and why.`
    });
  }

  return (
    <div className={compact ? 'space-y-1.5' : 'space-y-2'}>
      <div className="flex items-center gap-1.5 font-mono-code text-xs font-bold text-muted">
        <HelpCircle className="w-3 h-3" aria-hidden />
        Not sure what to ask?
      </div>

      <div className="grid grid-cols-1 gap-1.5">
        {prompts.map((p) => {
          const Icon = p.icon;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onAsk(p.prompt)}
              disabled={disabled}
              className="w-full text-left px-2.5 py-2 bg-magenta-tint border border-ink shadow-tack active:shadow-press active:translate-x-[1px] active:translate-y-[1px] hover:bg-white font-mono-code text-xs font-bold text-magenta-deep cursor-pointer transition-[background-color,box-shadow,transform] motion-reduce:transition-none disabled:opacity-50 flex items-start gap-2"
            >
              <Icon className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden />
              <span {...scriptAttrs(p.label)} className="min-w-0 break-words">
                {p.label}
              </span>
            </button>
          );
        })}
      </div>

      {units.length > 0 && !compact && (
        <div className="pt-1">
          <div className="font-mono-code text-xs text-muted mb-1">Units in this bank</div>
          <div className="flex flex-wrap gap-1">
            {units.map((u) => (
              <span
                key={u.unit}
                {...scriptAttrs(u.unit)}
                className="max-w-full break-words font-mono-code text-xs px-1.5 py-0.5 bg-white border border-hairline text-pencil"
                title={u.topics.join(', ')}
              >
                {u.unit} ({u.count})
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
