import { describe, it, expect } from 'vitest';
import { parseBankImportJson } from './bankImport';

describe('bankImport parser', () => {
  it('rejects an empty JSON array with an error instead of importing a zero-question bank', () => {
    const result = parseBankImportJson('[]');
    expect(result.bundles).toHaveLength(0);
    expect(result.report.totalBanks).toBe(0);
    expect(result.report.errors.some((e) => e.toLowerCase().includes('empty question list'))).toBe(
      true
    );
  });

  it('still imports a valid single-question array', () => {
    const raw = JSON.stringify([
      {
        questionText: 'What is 2 + 2?',
        type: 'mcq_single',
        options: ['3', '4'],
        correctAnswer: '4'
      }
    ]);
    const result = parseBankImportJson(raw);
    expect(result.bundles).toHaveLength(1);
    expect(result.bundles[0].questions).toHaveLength(1);
    expect(result.bundles[0].questions[0].questionText).toBe('What is 2 + 2?');
    expect(result.report.totalBanks).toBe(1);
    expect(result.report.accepted).toBe(1);
    expect(result.report.errors).toHaveLength(0);
  });

  it('preserves the learner profile and rejects invalid levels', () => {
    const q = [
      {
        questionText: 'What is 2 + 2?',
        type: 'mcq_single',
        options: ['3', '4'],
        correctAnswer: '4'
      }
    ];
    const good = parseBankImportJson(
      JSON.stringify({
        bank: { title: 'T', studentFamiliarity: 'beginner', studentHobby: '  Chess   club ' },
        questions: q
      })
    );
    expect(good.bundles[0].bank.studentFamiliarity).toBe('beginner');
    expect(good.bundles[0].bank.studentHobby).toBe('Chess club');

    const bad = parseBankImportJson(
      JSON.stringify({
        bank: { title: 'T', studentFamiliarity: 'wizard', studentHobby: 5 },
        questions: q
      })
    );
    expect(bad.bundles[0].bank.studentFamiliarity).toBeUndefined();
    expect(bad.bundles[0].bank.studentHobby).toBeUndefined();
  });
});
