import { describe, it, expect } from 'vitest';
import {
  deriveCompileLabels,
  INITIAL_COMPILE_PROGRESS,
  type CompileProgressState
} from './compileRunner';

function baseArgs(overrides?: Partial<CompileProgressState>) {
  return {
    compileProgress: { ...INITIAL_COMPILE_PROGRESS, ...overrides },
    enableWebSearch: false,
    safeQuestionCount: 100,
    selectedModel: 'google/gemini-3.8-flash',
    parsedFilesCount: 0,
    youtubeTranscriptsCount: 0,
    hasPastedText: false,
    discoveredWebSourcesCount: 0
  };
}

describe('deriveCompileLabels — statuses', () => {
  it('all pending at idle (step2 done when web search off)', () => {
    const l = deriveCompileLabels(baseArgs());
    expect(l.step1Status).toBe('pending');
    expect(l.step2Status).toBe('done'); // web search disabled short-circuits to done
    expect(l.step3Status).toBe('pending');
    expect(l.step4Status).toBe('pending');
    expect(l.progressPercent).toBe(0);
  });

  it('step2 is active while researching with web search on', () => {
    const l = deriveCompileLabels({
      ...baseArgs({ stage: 'researching' }),
      enableWebSearch: true
    });
    expect(l.step2Status).toBe('active');
    expect(l.progressPercent).toBe(6);
  });

  it('step1 active at balancing', () => {
    const l = deriveCompileLabels(baseArgs({ stage: 'balancing' }));
    expect(l.step1Status).toBe('active');
    expect(l.progressPercent).toBe(12);
  });

  it('step3 active at generating; progress clamps between 15 and 95', () => {
    const l = deriveCompileLabels(
      baseArgs({
        stage: 'generating',
        generatedCount: 50,
        targetCount: 100,
        totalBatches: 2,
        currentBatch: 1
      })
    );
    expect(l.step3Status).toBe('active');
    expect(l.progressPercent).toBeGreaterThanOrEqual(15);
    expect(l.progressPercent).toBeLessThanOrEqual(95);
  });

  it('saving → 96, done → 100 with all steps done', () => {
    expect(deriveCompileLabels(baseArgs({ stage: 'saving' })).progressPercent).toBe(96);
    const done = deriveCompileLabels(baseArgs({ stage: 'done' }));
    expect(done.progressPercent).toBe(100);
    expect(done.step1Status).toBe('done');
    expect(done.step3Status).toBe('done');
    expect(done.step4Status).toBe('done');
  });
});

describe('deriveCompileLabels — descriptions', () => {
  it('step2 description reflects disabled web search', () => {
    const l = deriveCompileLabels(baseArgs());
    expect(l.step2Description).toContain('Web search disabled');
  });

  it('step3 active description names the model and counts', () => {
    const l = deriveCompileLabels(
      baseArgs({ stage: 'generating', generatedCount: 20, currentBatch: 1, totalBatches: 3 })
    );
    expect(l.step3Description).toContain('Batch 1 of 3');
    expect(l.step3Description).toContain('20 / 100');
  });

  it('step1 done description summarizes source balancing', () => {
    const l = deriveCompileLabels({
      ...baseArgs({
        stage: 'done',
        coveredSourcesCount: 3,
        totalSegmentsCount: 1200,
        totalBatches: 4
      }),
      parsedFilesCount: 3
    });
    expect(l.step1Description).toContain('3 source(s)');
    expect(l.step1Description).toContain('1,200 segments');
    expect(l.step1Description).toContain('4 compilation batch(es)');
  });
});
