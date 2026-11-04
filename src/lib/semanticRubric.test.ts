import { describe, expect, it } from 'vitest';
import { matchSemanticRubric, scoreSemanticRubric } from './semanticRubric';

const rubric = [
  { keyword: 'photosynthesis', synonyms: ['photo-synthesis'], weight: 2 },
  { keyword: 'chlorophyll', weight: 1 },
  { keyword: 'light', synonyms: ['sunlight', 'photon'], weight: 1 }
];

describe('scoreSemanticRubric', () => {
  it('matches keywords and synonyms, case-insensitively', () => {
    const score = scoreSemanticRubric(
      'Photosynthesis uses Chlorophyll to capture sunlight.',
      rubric
    );
    expect(score.matchedCount).toBe(3);
    expect(score.ratio).toBe(1);
  });

  it('does not fuzzy-match a misspelling', () => {
    const score = scoreSemanticRubric('photosyntesis uses chlorophyl', rubric);
    expect(score.matchedCount).toBe(0);
    expect(score.ratio).toBe(0);
  });

  it('returns 0 when minKeywords is unmet even if some terms hit', () => {
    const score = scoreSemanticRubric('chlorophyll is green', rubric, 2);
    expect(score.matchedCount).toBe(1);
    expect(score.ratio).toBe(0);
    expect(score.earnedWeight).toBe(0);
  });

  it('weights a partial answer by rubric weights', () => {
    const score = scoreSemanticRubric('chlorophyll captures light', rubric);
    expect(score.earnedWeight).toBe(2);
    expect(score.ratio).toBeCloseTo(2 / 4);
  });

  it('exposes which keywords were present and missing', () => {
    const matches = matchSemanticRubric('light hits the leaf', rubric);
    expect(matches.find((m) => m.keyword === 'light')?.matched).toBe(true);
    expect(matches.find((m) => m.keyword === 'photosynthesis')?.matched).toBe(false);
  });
});
