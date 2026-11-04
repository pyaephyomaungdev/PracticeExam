import { describe, expect, it } from 'vitest';
import {
  describeFamilyDemand,
  detectSubjectFamily,
  estimateCompileCost,
  estimateReasoningStrength,
  recommendModels,
  scoreModel,
  type RecommendationRequest
} from './modelRecommender';
import type { ModelPricingInfo } from './aiPricing';

/**
 * A question bank is generated once and trusted forever. A wrong model recommendation therefore
 * does not just cost money — it produces a bank of plausible questions with wrong answers that the
 * student memorises. These tests pin the behaviour that matters: correct subject detection, hard
 * capability gates, and honest explanations.
 */

const model = (over: Partial<ModelPricingInfo> = {}): ModelPricingInfo => ({
  id: 'test/model',
  name: 'Test Model',
  provider: 'Test',
  costTier: '$1.00 in / $2.00 out',
  inputPer1M: 1,
  outputPer1M: 2,
  contextLength: 128_000,
  supportsVision: false,
  ...over
});

/** A realistic-ish catalog: one strong reasoning model, one cheap one, one tiny one. */
const catalog: ModelPricingInfo[] = [
  model({
    id: 'deepseek/deepseek-r1',
    name: 'DeepSeek: R1',
    provider: 'Deepseek',
    inputPer1M: 0.55,
    outputPer1M: 2.19,
    contextLength: 128_000,
    supportsVision: false
  }),
  model({
    id: 'google/gemini-2.5-flash',
    name: 'Google: Gemini 2.5 Flash',
    provider: 'Google',
    inputPer1M: 0.3,
    outputPer1M: 2.5,
    contextLength: 1_048_576,
    supportsVision: true
  }),
  model({
    id: 'meta/llama-3-8b:free',
    name: 'Meta: Llama 3 8B (free)',
    provider: 'Meta',
    inputPer1M: 0,
    outputPer1M: 0,
    contextLength: 8_192,
    supportsVision: false
  }),
  model({
    id: 'openai/gpt-5-pro',
    name: 'OpenAI: GPT-5 Pro',
    provider: 'Openai',
    inputPer1M: 15,
    outputPer1M: 60,
    contextLength: 400_000,
    supportsVision: true
  }),
  model({
    id: 'anthropic/claude-haiku-mini',
    name: 'Anthropic: Claude Haiku Mini',
    provider: 'Anthropic',
    inputPer1M: 0.25,
    outputPer1M: 0.8,
    contextLength: 200_000,
    supportsVision: true
  })
];

const request = (over: Partial<RecommendationRequest> = {}): RecommendationRequest => ({
  catalog,
  ...over
});

describe('detectSubjectFamily', () => {
  it('detects mathematics from a course code', () => {
    expect(detectSubjectFamily('MATH 1201')).toBe('mathematics');
  });

  it('detects mathematics from Burmese', () => {
    expect(detectSubjectFamily('သင်္ချာ Unit 1')).toBe('mathematics');
  });

  it('detects physics from a topic list', () => {
    expect(detectSubjectFamily('Electromagnetic Induction and Thermodynamics')).toBe('physics');
  });

  it('prefers the most specific phrase over a substring', () => {
    // "organic chemistry" must beat the shorter "chemistry" signal.
    expect(detectSubjectFamily('Organic Chemistry Final')).toBe('chemistry');
    // ...and "chemistry" must beat a stray "history" in a title.
    expect(detectSubjectFamily('Chemistry history of the periodic table')).toBe('chemistry');
  });

  it('detects computer science', () => {
    expect(detectSubjectFamily('Data Structures and Algorithms')).toBe('computer_science');
  });

  it('detects law and language', () => {
    expect(detectSubjectFamily('Constitutional Law')).toBe('law');
    expect(detectSubjectFamily('English Literature: Poetry')).toBe('language');
  });

  it('falls back to weak signals when nothing strong matches', () => {
    // No strong word, but "integral" and "derivative" are maths signals.
    expect(detectSubjectFamily('integrals and derivatives worksheet')).toBe('mathematics');
  });

  it('returns general for unknown or empty text', () => {
    expect(detectSubjectFamily('')).toBe('general');
    expect(detectSubjectFamily('   ')).toBe('general');
    expect(detectSubjectFamily('Underwater basket weaving')).toBe('general');
  });

  it('is case insensitive', () => {
    expect(detectSubjectFamily('CALCULUS II')).toBe('mathematics');
  });
});

describe('estimateReasoningStrength', () => {
  it('rates a reasoning-tuned model higher than a tiny one', () => {
    const strong = estimateReasoningStrength(
      model({ id: 'deepseek/deepseek-r1', name: 'R1', outputPer1M: 8 })
    );
    const weak = estimateReasoningStrength(
      model({ id: 'x/tiny-mini', name: 'Tiny Mini', outputPer1M: 0.2 })
    );
    expect(strong).toBeGreaterThan(weak);
  });

  it('stays within 0..1', () => {
    for (const m of catalog) {
      const strength = estimateReasoningStrength(m);
      expect(strength).toBeGreaterThanOrEqual(0);
      expect(strength).toBeLessThanOrEqual(1);
    }
  });

  it('does not penalise a model that simply lacks a reasoning keyword', () => {
    // The heuristic is a bonus, never a gate.
    const plain = estimateReasoningStrength(
      model({ id: 'vendor/standard', name: 'Standard', outputPer1M: 5 })
    );
    expect(plain).toBeGreaterThan(0.4);
  });
});

describe('estimateCompileCost', () => {
  it('is zero for a free model', () => {
    expect(estimateCompileCost(model({ inputPer1M: 0, outputPer1M: 0 }))).toBe(0);
  });

  it('scales with the question count', () => {
    const m = model({ inputPer1M: 1, outputPer1M: 2 });
    expect(estimateCompileCost(m, 120)).toBeGreaterThan(estimateCompileCost(m, 60));
  });

  it('grows with price', () => {
    const cheap = estimateCompileCost(model({ inputPer1M: 0.3, outputPer1M: 2.5 }));
    const dear = estimateCompileCost(model({ inputPer1M: 15, outputPer1M: 60 }));
    expect(dear).toBeGreaterThan(cheap);
  });
});

describe('scoreModel hard requirements', () => {
  const maths = 'mathematics' as const;

  it('excludes a non-vision model when images are attached', () => {
    const out = scoreModel(model({ supportsVision: false }), { imageCount: 2 }, maths);
    expect(out.excluded).toBe(true);
    expect(out.score).toBe(0);
  });

  it('keeps a vision model when images are attached', () => {
    const out = scoreModel(model({ supportsVision: true }), { imageCount: 2 }, maths);
    expect(out.excluded).toBe(false);
    expect(out.reasons.join(' ')).toContain('images you attached');
  });

  it('excludes a model whose context cannot hold the material', () => {
    // 8k tokens of material into a 4k window can never work.
    const out = scoreModel(model({ contextLength: 4_000 }), { sourceChars: 32_000 }, maths);
    expect(out.excluded).toBe(true);
    expect(out.caveats.join(' ')).toContain('Context window too small');
  });

  it('keeps a model whose context comfortably holds the material', () => {
    const out = scoreModel(model({ contextLength: 1_000_000 }), { sourceChars: 100_000 }, maths);
    expect(out.excluded).toBe(false);
  });

  it('does not gate on vision when no images are attached', () => {
    const out = scoreModel(model({ supportsVision: false }), {}, maths);
    expect(out.excluded).toBe(false);
  });
});

describe('scoreModel for mathematics', () => {
  it('rewards a strong reasoning model over a tiny one', () => {
    const strong = scoreModel(
      model({ id: 'deepseek/deepseek-r1', name: 'R1', outputPer1M: 8, contextLength: 128_000 }),
      { subjectCode: 'MATH 1201' },
      'mathematics'
    );
    const tiny = scoreModel(
      model({ id: 'x/tiny-mini', name: 'Tiny Mini', outputPer1M: 0.1, contextLength: 8_000 }),
      { subjectCode: 'MATH 1201' },
      'mathematics'
    );
    expect(strong.score).toBeGreaterThan(tiny.score);
  });

  it('warns about a weak model, because maths needs exactness', () => {
    const out = scoreModel(
      model({ id: 'x/tiny-mini', name: 'Tiny Mini', outputPer1M: 0.1 }),
      {},
      'mathematics'
    );
    expect(out.caveats.join(' ')).toMatch(/multi-step derivation/i);
  });

  it('calls out a free model as free', () => {
    const out = scoreModel(
      model({ id: 'x/free:free', inputPer1M: 0, outputPer1M: 0 }),
      {},
      'mathematics'
    );
    expect(out.reasons.join(' ')).toMatch(/free/i);
  });

  it('calls out an expensive model honestly', () => {
    const out = scoreModel(model({ inputPer1M: 15, outputPer1M: 60 }), {}, 'mathematics');
    expect(out.caveats.join(' ')).toMatch(/expensive/i);
  });
});

describe('subject weighting changes the ranking', () => {
  it('for mathematics, a reasoning model beats a cheap tiny one', () => {
    const result = recommendModels(request({ subjectCode: 'MATH 1201' }));
    const ids = result.recommendations.map((r) => r.model.id);
    expect(ids[0]).not.toBe('meta/llama-3-8b:free');
    expect(result.family).toBe('mathematics');
  });

  it('for literature, cheap writing models are competitive', () => {
    const mathsResult = recommendModels(
      request({ subjectCode: 'MATH 1201', priority: 'cheapest' })
    );
    const litResult = recommendModels(
      request({ subjectCode: 'English Literature', priority: 'cheapest' })
    );
    expect(litResult.family).toBe('language');
    // Reasoning dominates maths far more than literature, so the top pick can differ.
    expect(mathsResult.family).not.toBe(litResult.family);
  });

  it('cheapest mode puts the free model first', () => {
    const result = recommendModels(request({ subjectCode: 'MATH 1201', priority: 'cheapest' }));
    expect(result.recommendations[0].estimatedCostUsd).toBe(0);
  });

  it('quality mode tolerates a higher price for a stronger model', () => {
    const quality = recommendModels(request({ subjectCode: 'MATH 1201', priority: 'quality' }));
    const cheap = recommendModels(request({ subjectCode: 'MATH 1201', priority: 'cheapest' }));
    expect(quality.recommendations[0].model.id).not.toBe(cheap.recommendations[0].model.id);
  });
});

describe('provenance', () => {
  it('prefers an established provider over an obscure one at equal price', () => {
    const established = model({
      id: 'google/gemini-2.5-flash',
      name: 'Google: Gemini 2.5 Flash',
      provider: 'Google',
      inputPer1M: 0.3,
      outputPer1M: 2.5,
      contextLength: 1_000_000
    });
    const obscure = model({
      id: 'startup/inkling',
      name: 'Startup: Inkling',
      provider: 'Startup',
      inputPer1M: 0.3,
      outputPer1M: 2.5,
      contextLength: 1_000_000
    });
    expect(estimateReasoningStrength(established)).toBeGreaterThan(
      estimateReasoningStrength(obscure)
    );
  });

  it('demotes a preview build below a released model of similar size', () => {
    const released = model({
      id: 'google/gemini-2.5-flash',
      name: 'Gemini 2.5 Flash',
      provider: 'Google'
    });
    const preview = model({
      id: 'acme/thing-preview',
      name: 'Acme Thing Preview',
      provider: 'Acme'
    });
    expect(estimateReasoningStrength(released)).toBeGreaterThan(estimateReasoningStrength(preview));
  });

  it('warns that a free model is rate-limited', () => {
    const out = scoreModel(
      model({ id: 'google/gemini-flash:free', provider: 'Google', inputPer1M: 0, outputPer1M: 0 }),
      {},
      'mathematics'
    );
    expect(out.caveats.join(' ')).toMatch(/rate-limited|free tier/i);
  });

  it('warns that a preview model may be withdrawn', () => {
    const out = scoreModel(
      model({ id: 'acme/thing-preview', name: 'Acme Thing Preview', provider: 'Acme' }),
      {},
      'mathematics'
    );
    expect(out.caveats.join(' ')).toMatch(/preview|withdrawn/i);
  });

  it('notes in the result when the top pick is not a familiar provider', () => {
    const onlyObscure = recommendModels(
      request({
        catalog: [model({ id: 'startup/inkling', name: 'Startup Inkling', provider: 'Startup' })],
        subjectCode: 'MATH 1201'
      })
    );
    expect(onlyObscure.constraints.join(' ')).toMatch(/less well-known/i);
  });

  it('does not add that note when the top pick is established', () => {
    const establishedOnly = recommendModels(
      request({
        catalog: [
          model({
            id: 'google/gemini-2.5-flash',
            name: 'Gemini 2.5 Flash',
            provider: 'Google',
            contextLength: 1_000_000
          })
        ],
        subjectCode: 'MATH 1201'
      })
    );
    expect(establishedOnly.constraints.join(' ')).not.toMatch(/less well-known/i);
  });
});

describe('batch endpoints', () => {
  it('never recommends a batch model, even when it is the cheapest', () => {
    const withBatch = [
      model({
        id: 'openai/gpt-5-pro-batch',
        name: 'GPT-5 Pro (batch)',
        provider: 'Openai',
        inputPer1M: 0.01,
        outputPer1M: 0.02
      }),
      model({
        id: 'google/gemini-2.5-flash',
        name: 'Gemini 2.5 Flash',
        provider: 'Google',
        inputPer1M: 0.3,
        outputPer1M: 2.5
      })
    ];
    const result = recommendModels(request({ catalog: withBatch, subjectCode: 'MATH 1201' }));
    expect(result.recommendations.map((r) => r.model.id)).not.toContain('openai/gpt-5-pro-batch');
  });

  it('flags a batch endpoint as excluded with a reason', () => {
    const out = scoreModel(
      model({ id: 'acme/thing-batch', name: 'Acme Thing (batch)' }),
      {},
      'mathematics'
    );
    expect(out.excluded).toBe(true);
    expect(out.caveats.join(' ')).toMatch(/hours later/i);
  });

  it('does not flag an ordinary model whose name merely contains "batch"-like letters', () => {
    const out = scoreModel(
      model({ id: 'acme/batchless-model', name: 'Acme Batchless' }),
      {},
      'mathematics'
    );
    // "batchless" is not a delimited "batch" token.
    expect(out.excluded).toBe(false);
  });
});

describe('recommendModels contract', () => {
  it('always marks exactly one top pick', () => {
    const result = recommendModels(request({ subjectCode: 'MATH 1201' }));
    expect(result.recommendations.filter((r) => r.isTopPick)).toHaveLength(1);
    expect(result.recommendations[0].isTopPick).toBe(true);
  });

  it('returns at most one model per provider when possible', () => {
    const result = recommendModels(request({ subjectCode: 'MATH 1201' }), 4);
    const providers = result.recommendations.map((r) => r.model.provider.toLowerCase());
    expect(new Set(providers).size).toBe(providers.length);
  });

  it('respects the limit', () => {
    expect(recommendModels(request({ subjectCode: 'MATH 1201' }), 2).recommendations).toHaveLength(
      2
    );
  });

  it('gives every recommendation at least one reason', () => {
    const result = recommendModels(request({ subjectCode: 'MATH 1201' }));
    for (const rec of result.recommendations) {
      expect(rec.reasons.length).toBeGreaterThan(0);
    }
  });

  it('explains how the subject was detected', () => {
    const result = recommendModels(request({ subjectCode: 'MATH 1201' }));
    expect(result.familyEvidence).toContain('MATH 1201');
  });

  it('reports the demand in plain language', () => {
    expect(describeFamilyDemand('mathematics')).toContain('symbolic');
    expect(describeFamilyDemand('law')).toContain('wording');
  });

  it('only returns vision models when images are attached', () => {
    const result = recommendModels(request({ subjectCode: 'MATH 1201', imageCount: 2 }));
    expect(result.recommendations.length).toBeGreaterThan(0);
    for (const rec of result.recommendations) {
      expect(rec.model.supportsVision).toBe(true);
    }
    expect(result.constraints.join(' ')).toMatch(/vision/i);
  });

  it('returns an empty list with an explanation when the catalog is empty', () => {
    const result = recommendModels(request({ catalog: [], subjectCode: 'MATH 1201' }));
    expect(result.recommendations).toEqual([]);
    expect(result.constraints.join(' ')).toContain('could not be loaded');
  });

  it('returns an empty list when nothing can satisfy the constraints', () => {
    const result = recommendModels(
      request({
        catalog: [model({ supportsVision: false })],
        imageCount: 1
      })
    );
    expect(result.recommendations).toEqual([]);
    expect(result.constraints.join(' ')).toMatch(/No model/i);
  });

  it('never throws on a malformed catalog entry', () => {
    const broken = [model({ contextLength: undefined, outputPer1M: 0 })];
    expect(() => recommendModels(request({ catalog: broken }))).not.toThrow();
  });
});
