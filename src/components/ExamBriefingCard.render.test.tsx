import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ExamSessionRecord } from '../db/database';
import { ExamBriefingCard } from './ExamBriefingCard';

function makeSession(overrides: Partial<ExamSessionRecord> = {}): ExamSessionRecord {
  return {
    id: 'exam-1',
    bankId: 'bank-1',
    bankTitle: 'Calculus II',
    mode: 'timed',
    selectionStrategy: 'random',
    timeLimitSec: 1800,
    elapsedSec: 0,
    startedAt: 0,
    status: 'in_progress',
    score: 0,
    totalQuestions: 10,
    totalMarks: 20,
    items: [],
    ...overrides
  };
}

describe('ExamBriefingCard', () => {
  it('reads like an exam cover: title, paper stamp, marks math, and a Begin button', () => {
    const html = renderToStaticMarkup(
      <ExamBriefingCard session={makeSession()} onBegin={() => {}} />
    );
    expect(html).toContain('Calculus II');
    expect(html).toContain('TIMED PAPER');
    expect(html).toContain('QUESTIONS');
    expect(html).toContain('MARKS');
    expect(html).toContain('Begin the paper');
    // The honest-stakes rule must be on the cover, not buried elsewhere.
    expect(html).toContain('never pauses it');
  });

  it('prints per-section targets from the stored blueprint', () => {
    const html = renderToStaticMarkup(
      <ExamBriefingCard
        session={makeSession({
          blueprint: {
            id: 'full_mock',
            name: 'Full Mock',
            negativeMarking: true,
            partialCredit: true,
            totalMarks: 30,
            sections: [
              {
                id: 'A',
                label: 'Section A',
                title: 'Short answers',
                questionTypes: ['mcq_single'],
                questionCount: 20,
                marksPerQuestion: 1,
                timeLimitMin: 30,
                negativeMarks: 0.25
              }
            ]
          }
        })}
        onBegin={() => {}}
      />
    );
    expect(html).toContain('Section A — Short answers');
    expect(html).toContain('target 30 min');
    expect(html).toContain('−0.25/wrong');
    // Sectioned timed papers still get the overall pace line, in plain words.
    expect(html).toContain('Steady pace: about 30 min per question.');
  });

  it('lets a long Myanmar bank title wrap instead of cutting it off', () => {
    const html = renderToStaticMarkup(
      <ExamBriefingCard
        session={makeSession({ bankTitle: 'ရူပဗေဒ အခန်း ၃ လေ့ကျင့်ခန်း' })}
        onBegin={() => {}}
      />
    );
    expect(html).toContain('lang="my"');
    expect(html).not.toContain('truncate');
    expect(html).not.toContain('text-micro');
    expect(html).not.toContain('text-caption');
  });

  it('practice papers read untimed with no countdown warning', () => {
    const html = renderToStaticMarkup(
      <ExamBriefingCard session={makeSession({ mode: 'practice' })} onBegin={() => {}} />
    );
    expect(html).toContain('PRACTICE PAPER');
    expect(html).toContain('UNTIMED');
    expect(html).not.toContain('never pauses it');
  });
});
