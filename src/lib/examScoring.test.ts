import { describe, expect, it, vi } from 'vitest';
import type { ExamSessionRecord, InstantiatedExamItem, QuestionType } from '../db/database';
import {
  formatMarks,
  gradeItemWithMarks,
  isExamItemAnswered,
  negativeContribution,
  sectionBreakdown,
  sessionScoreParts,
  sumEarnedMarks,
  sumMaxMarks
} from './examScoring';
import { gradeExamItem } from './parametricEngine';
import { computeReadiness, buildScoreHistory } from './progress';
import { buildCompletedRecord } from './examFinalize';

function item(over: Partial<InstantiatedExamItem> = {}): InstantiatedExamItem {
  return {
    questionId: 'q1',
    serialCode: 'Q1',
    type: 'mcq_single',
    topic: 'Algebra',
    difficulty: 'exam_level',
    renderedQuestionText: 'Pick one.',
    shuffledOptions: ['A', 'B', 'C', 'D'],
    resolvedCorrectAnswer: 'A',
    renderedSteps: [],
    flagged: false,
    ...over
  };
}

function legacySession(score: number, totalQuestions: number): ExamSessionRecord {
  return {
    id: 'legacy',
    bankId: 'bank1',
    bankTitle: 'Bank',
    mode: 'timed',
    selectionStrategy: 'random',
    timeLimitSec: 600,
    elapsedSec: 400,
    startedAt: 1,
    completedAt: 2,
    status: 'completed',
    score,
    totalQuestions,
    items: []
  };
}

describe('gradeItemWithMarks', () => {
  it('awards full marks for a correct MCQ and 0 when unanswered', () => {
    expect(gradeItemWithMarks(item({ userAnswer: 'A', marks: 2 }))).toEqual({
      earned: 2,
      max: 2,
      correct: true
    });
    expect(gradeItemWithMarks(item({ marks: 2 }))).toEqual({
      earned: 0,
      max: 2,
      correct: false
    });
  });

  it('defaults max marks to 1 when marks is omitted (legacy items)', () => {
    const result = gradeItemWithMarks(item({ userAnswer: 'A' }));
    expect(result).toEqual({ earned: 1, max: 1, correct: true });
  });

  it('applies negative marks on a wrong attempt, not on a skip', () => {
    const wrong = gradeItemWithMarks(item({ userAnswer: 'B', marks: 1, negativeMarks: 0.25 }), {
      negativeMarking: true
    });
    expect(wrong.earned).toBe(-0.25);
    expect(wrong.correct).toBe(false);

    const skip = gradeItemWithMarks(item({ marks: 1, negativeMarks: 0.25 }), {
      negativeMarking: true
    });
    expect(skip.earned).toBe(0);
  });

  it('ignores negativeMarks when negativeMarking is explicitly off', () => {
    const result = gradeItemWithMarks(item({ userAnswer: 'B', negativeMarks: 0.25 }), {
      negativeMarking: false
    });
    expect(result.earned).toBe(0);
  });

  it('grades true/false and numerical all-or-nothing', () => {
    expect(
      gradeItemWithMarks(
        item({
          type: 'true_false',
          shuffledOptions: ['True', 'False'],
          resolvedCorrectAnswer: 'True',
          userAnswer: 'true',
          marks: 2
        })
      ).earned
    ).toBe(2);
    expect(
      gradeItemWithMarks(
        item({
          type: 'numerical',
          shuffledOptions: [],
          resolvedCorrectAnswer: '9.8',
          userAnswer: '9.81',
          tolerance: 0.05,
          marks: 5
        })
      ).correct
    ).toBe(true);
  });

  it('gives mcq_multi partial credit only when the blueprint asks for it', () => {
    const multi = item({
      type: 'mcq_multi',
      shuffledOptions: ['A', 'B', 'C', 'D'],
      resolvedCorrectAnswer: ['A', 'B'],
      userAnswer: ['A'],
      marks: 4
    });
    const off = gradeItemWithMarks(multi, { partialCredit: false });
    expect(off.earned).toBe(0);
    expect(off.correct).toBe(false);

    const on = gradeItemWithMarks(multi, { partialCredit: true });
    expect(on.partial).toBe(true);
    expect(on.correct).toBe(false);
    expect(on.earned).toBeCloseTo((1 / 2 - 0 / 4) * 4);
  });

  it('awards full marks when every multi-select option is right', () => {
    expect(
      gradeItemWithMarks(
        item({
          type: 'mcq_multi',
          shuffledOptions: ['A', 'B', 'C'],
          resolvedCorrectAnswer: ['A', 'C'],
          userAnswer: ['C', 'A'],
          marks: 3
        }),
        { partialCredit: true }
      )
    ).toMatchObject({ earned: 3, correct: true });
  });

  it('grades fill-in-the-blank variants without fuzzy spelling', () => {
    const blank = item({
      type: 'fill_blank',
      renderedQuestionText: 'The SI unit of force is [[blank]].',
      shuffledOptions: [],
      resolvedCorrectAnswer: ['newton', 'N'],
      marks: 2
    });
    expect(gradeItemWithMarks({ ...blank, userAnswer: 'Newton' }).correct).toBe(true);
    expect(gradeItemWithMarks({ ...blank, userAnswer: 'neuton' }).correct).toBe(false);
  });

  it('gives partial credit across several fill-in blanks', () => {
    const result = gradeItemWithMarks(
      item({
        type: 'fill_blank',
        renderedQuestionText: '[[blank]] and [[blank]]',
        shuffledOptions: [],
        resolvedCorrectAnswer: ['red', 'blue'],
        userAnswer: ['red', 'green'],
        marks: 4
      })
    );
    expect(result.earned).toBe(2);
    expect(result.partial).toBe(true);
    expect(result.correct).toBe(false);
  });

  it('grades matching as correctly-paired / total pairs', () => {
    const matching = item({
      type: 'matching',
      shuffledOptions: ['3', '2', '4'],
      pairs: [
        { left: '1+1', right: '2' },
        { left: '1+2', right: '3' },
        { left: '2+2', right: '4' }
      ],
      userAnswer: ['2', '9', '4'],
      marks: 6
    });
    const result = gradeItemWithMarks(matching);
    expect(result.earned).toBe(4);
    expect(result.partial).toBe(true);
    expect(result.correct).toBe(false);
  });

  it('grades short_answer from the rubric, offline', () => {
    const short = item({
      type: 'short_answer',
      shuffledOptions: [],
      resolvedCorrectAnswer: 'Force equals mass times acceleration.',
      rubric: [
        { keyword: 'force', weight: 1 },
        { keyword: 'mass', weight: 1 },
        { keyword: 'acceleration', synonyms: ['accel'], weight: 1 }
      ],
      userAnswer: 'Force is mass times acceleration',
      marks: 6
    });
    expect(gradeItemWithMarks(short)).toMatchObject({ earned: 6, correct: true });

    const partial = gradeItemWithMarks({ ...short, userAnswer: 'force depends on mass' });
    expect(partial.earned).toBe(4);
    expect(partial.partial).toBe(true);
  });

  it('returns 0 for an unhandled type instead of grading it as MCQ', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fake = item({
      type: 'not_a_real_type' as QuestionType,
      userAnswer: 'A'
    });
    expect(gradeItemWithMarks(fake).correct).toBe(false);
    expect(gradeItemWithMarks(fake).earned).toBe(0);
    expect(gradeExamItem(fake)).toBe(false);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('paper totals', () => {
  it('clamps the exam total at 0 when negatives outweigh positives', () => {
    const items = [
      item({ earnedMarks: 1 }),
      item({ earnedMarks: -0.25 }),
      item({ earnedMarks: -0.25 }),
      item({ earnedMarks: -0.25 }),
      item({ earnedMarks: -0.25 }),
      item({ earnedMarks: -0.25 })
    ];
    expect(sumEarnedMarks(items)).toBe(0);
  });

  it('lets a negative section subtract from others before the paper clamp', () => {
    const session: Pick<ExamSessionRecord, 'items' | 'blueprint'> = {
      blueprint: {
        sections: [
          {
            id: 'A',
            label: 'Section A',
            title: 'MCQ',
            questionTypes: ['mcq_single'],
            questionCount: 2,
            marksPerQuestion: 1,
            negativeMarks: 0.25
          },
          {
            id: 'B',
            label: 'Section B',
            title: 'Calc',
            questionTypes: ['numerical'],
            questionCount: 1,
            marksPerQuestion: 10
          }
        ],
        totalMarks: 12,
        negativeMarking: true
      },
      items: [
        item({ sectionId: 'A', marks: 1, earnedMarks: -0.25 }),
        item({ sectionId: 'A', marks: 1, earnedMarks: -0.25 }),
        item({ sectionId: 'B', marks: 10, earnedMarks: 10 })
      ]
    };
    const rows = sectionBreakdown(session);
    expect(rows[0].earned).toBe(-0.5);
    expect(rows[1].earned).toBe(10);
    expect(sumEarnedMarks(session.items)).toBe(9.5);
  });

  it('formats marks without trailing zeros', () => {
    expect(formatMarks(2)).toBe('2');
    expect(formatMarks(0.25)).toBe('0.25');
    expect(formatMarks(-0.5)).toBe('-0.5');
  });

  it('reports negative contribution separately', () => {
    expect(negativeContribution([item({ earnedMarks: 2 }), item({ earnedMarks: -0.25 })])).toBe(
      -0.25
    );
  });
});

describe('legacy compatibility', () => {
  it('scores a no-blueprint paper identically to today (1 mark per item)', () => {
    const graded = [
      item({ userAnswer: 'A', isCorrect: true, earnedMarks: 1 }),
      item({ userAnswer: 'B', isCorrect: false, earnedMarks: 0 }),
      item({ isCorrect: false, earnedMarks: 0 })
    ];
    const session: ExamSessionRecord = {
      id: 's1',
      bankId: 'b',
      bankTitle: 't',
      mode: 'timed',
      selectionStrategy: 'random',
      timeLimitSec: 60,
      elapsedSec: 10,
      startedAt: 0,
      status: 'in_progress',
      score: 0,
      totalQuestions: 3,
      items: graded
    };
    const record = buildCompletedRecord(session, graded as never, {
      autoTriggered: false,
      elapsedSec: 10,
      now: 1
    });
    expect(record.score).toBe(1);
    expect(record.totalQuestions).toBe(3);
    expect(record.earnedMarks).toBe(1);
    expect(record.totalMarks).toBe(3);
    expect(sessionScoreParts(record).pct).toBeCloseTo(1 / 3);
  });

  it('keeps computeReadiness and buildScoreHistory numbers for a stored 7/10 row', () => {
    const sessions = [legacySession(7, 10)];
    const history = buildScoreHistory(sessions);
    expect(history).toHaveLength(1);
    expect(history[0].score).toBe(7);
    expect(history[0].total).toBe(10);
    expect(history[0].pct).toBeCloseTo(0.7);
    const readiness = computeReadiness(sessions);
    expect(readiness.attempts).toBe(1);
    expect(readiness.recentAvgPct).toBeCloseTo(0.7);
  });

  it('does not skew trend math when mixing a legacy 7/10 with a 80/100 marks paper', () => {
    const mixed: ExamSessionRecord[] = [
      { ...legacySession(7, 10), id: 'old', completedAt: 10 },
      {
        ...legacySession(80, 10),
        id: 'new',
        completedAt: 20,
        earnedMarks: 80,
        totalMarks: 100,
        maxMarks: 100,
        score: 80
      }
    ];
    const history = buildScoreHistory(mixed);
    expect(history[0].pct).toBeCloseTo(0.7);
    expect(history[1].pct).toBeCloseTo(0.8);
    expect(computeReadiness(mixed).recentAvgPct).toBeCloseTo(0.75);
  });
});

describe('isExamItemAnswered', () => {
  it('treats empty arrays and blank strings as unanswered', () => {
    expect(isExamItemAnswered(item({ userAnswer: '' }))).toBe(false);
    expect(isExamItemAnswered(item({ userAnswer: [] }))).toBe(false);
    expect(isExamItemAnswered(item({ userAnswer: 'A' }))).toBe(true);
  });

  it('requires every matching pair to be filled', () => {
    const matching = item({
      type: 'matching',
      pairs: [
        { left: 'a', right: '1' },
        { left: 'b', right: '2' }
      ],
      userAnswer: ['1', '']
    });
    expect(isExamItemAnswered(matching)).toBe(false);
    expect(isExamItemAnswered({ ...matching, userAnswer: ['1', '2'] })).toBe(true);
  });
});

describe('sumMaxMarks', () => {
  it('sums per-item marks with a 1-mark default', () => {
    expect(sumMaxMarks([item({ marks: 10 }), item({})])).toBe(11);
  });
});
