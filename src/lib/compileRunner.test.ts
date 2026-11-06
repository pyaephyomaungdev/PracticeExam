import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  deriveCompileLabels,
  INITIAL_COMPILE_PROGRESS,
  runCompile,
  type BatchOutcome,
  type CompileInput,
  type CompileProgressState,
  type CompileRunnerCallbacks
} from './compileRunner';
import { normalizeOpenRouterModelId } from './aiPricing';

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

// ---------------------------------------------------------------------------
// runCompile — characterization tests for the paid batch loop moved verbatim out of
// GeneratorStudioView (plan-014). These lock the plan-006 cancel contract, the retry
// cooldown, and the cost-accumulation order BEFORE/AFTER the move (pure move: the
// outcomes below describe the pre-move inline loop byte-for-byte).
// ---------------------------------------------------------------------------

function rawMcq(topic: string, n: number) {
  return {
    questionText: `${topic} stem ${n}: which statement is correct?`,
    type: 'mcq_single',
    topic,
    difficulty: 'exam_level',
    options: [
      'Energy is conserved',
      'Entropy always increases',
      'Momentum is never conserved',
      'Heat flows from cold to hot'
    ],
    correctAnswer: 'Energy is conserved',
    sourceType: 'notes'
  };
}

function tenQuestions(topic: string) {
  return Array.from({ length: 10 }, (_, n) => rawMcq(topic, n));
}

function batchResponse(questions: unknown[], costUsd: unknown = 0.01) {
  return new Response(
    JSON.stringify({
      questions,
      costUsd,
      source: 'openrouter',
      modelUsed: 'google/gemini-3.8-flash'
    }),
    { status: 200 }
  );
}

function baseInput(overrides: Partial<CompileInput> = {}): CompileInput {
  return {
    headers: { 'Content-Type': 'application/json' },
    batchSize: 10,
    totalBatches: 1,
    safeQuestionCount: 10,
    effectiveChunks: ['Chapter 1: thermodynamics notes'],
    imageAttachments: [],
    selectedTypes: ['mcq_single'],
    difficulty: 'mixed',
    outputLanguage: 'en',
    selectedLanguages: ['my'],
    subjectTitle: 'Thermodynamics Final',
    subjectCode: 'MECH-302',
    selectedModel: 'google/gemini-3.8-flash',
    agentRoutingMode: 'single_model',
    subAgentModels: { translation: 'sub-a', vision: 'sub-b', research: 'sub-c' },
    enableWebSearch: false,
    pastExamBlendRatio: 50,
    pastExamDigest: '',
    pastExamSources: [],
    enabledTools: [],
    isFreeModel: false,
    bankId: 'bank-test',
    baseSerialOffset: 0,
    existingQuestionStems: [],
    researchCostUsd: 0,
    ...overrides
  };
}

interface Recording {
  logs: string[];
  progress: Array<Partial<CompileProgressState>>;
  batches: BatchOutcome[];
  callbacks: (signal: AbortSignal) => CompileRunnerCallbacks;
}

function recording(): Recording {
  const rec: Pick<Recording, 'logs' | 'progress' | 'batches'> = {
    logs: [],
    progress: [],
    batches: []
  };
  return {
    ...rec,
    callbacks: (signal) => ({
      signal,
      onLog: (line) => rec.logs.push(line),
      onProgress: (patch) => rec.progress.push(patch),
      onBatchResult: (outcome) => rec.batches.push(outcome)
    })
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('runCompile — happy path', () => {
  it('runs one batch of 10 and returns validated questions with serials, cost, and label', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) =>
      batchResponse(tenQuestions('Thermo'), 0.0123)
    );
    vi.stubGlobal('fetch', fetchMock);
    const rec = recording();
    const controller = new AbortController();

    const result = await runCompile(baseInput(), rec.callbacks(controller.signal));

    expect(result.cancelled).toBe(false);
    expect(result.questions).toHaveLength(10);
    expect(result.totalCostUsd).toBeCloseTo(0.0123, 10);
    expect(result.usedSourceLabel).toBe('openrouter (google/gemini-3.8-flash)');
    expect(result.formulaSheet).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Serials continue from baseSerialOffset+1; ids are re-stamped by the runner.
    expect(result.questions[0].serialCode).toBe('MECH-302-M01');
    expect(result.questions[9].serialCode).toBe('MECH-302-M10');
    expect(result.questions[0].id).toMatch(/^q-bank-test-\d+-1$/);

    // Request body contract (single_model, English output → no language list).
    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.count).toBe(10);
    expect(body.subjectTitle).toBe('Thermodynamics Final');
    expect(body.model).toBe(normalizeOpenRouterModelId('google/gemini-3.8-flash'));
    expect(body.languages).toEqual([]);
    expect(body.images).toEqual([]);
    expect(body.subAgentModels).toEqual({
      translation: 'sub-a',
      vision: 'sub-b',
      research: 'sub-c'
    });

    // Log order: batch start → verify → quality guard last.
    expect(rec.logs.some((l) => l.includes('Compiling Batch 1/1 (10 questions) via'))).toBe(true);
    expect(
      rec.logs.some((l) => l.includes('✓ Batch 1 verified 10 healthy questions (10/10 total).'))
    ).toBe(true);
    expect(rec.logs.at(-1)).toContain(
      '[Quality Guard] Validated 10 raw items (0 auto-repaired, 0 dropped). Final healthy pool: 10/10 questions.'
    );

    // Progress patches interleaved in the original order.
    expect(rec.progress[0]).toMatchObject({
      stage: 'generating',
      currentBatch: 1,
      totalBatches: 1
    });
    expect(rec.progress.at(-1)).toMatchObject({ generatedCount: 10 });

    expect(rec.batches).toEqual([
      {
        batchIndex: 0,
        costUsd: 0.0123,
        acceptedCount: 10,
        totalAccepted: 10,
        repairedTotal: 0,
        droppedTotal: 0
      }
    ]);
  });
});

describe('runCompile — cost accumulation', () => {
  it('accumulates per-batch costs after the research seed and stops once the target is reached', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      return batchResponse(tenQuestions(`Call ${calls}`), 0.01);
    });
    vi.stubGlobal('fetch', fetchMock);
    const rec = recording();
    const controller = new AbortController();

    const result = await runCompile(
      baseInput({ safeQuestionCount: 20, totalBatches: 2, researchCostUsd: 0.005 }),
      rec.callbacks(controller.signal)
    );

    // Two planned batches cover the target; maxAllowedBatches (6) is never exhausted.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.questions).toHaveLength(20);
    expect(result.totalCostUsd).toBeCloseTo(0.025, 10); // 0.005 research + 0.01 + 0.01, in that order
    expect(rec.batches.map((b) => b.costUsd)).toEqual([0.01, 0.01]);
    // Serial numbering continues across batches.
    expect(result.questions[10].serialCode).toBe('MECH-302-M11');
  });

  it('treats a non-numeric costUsd as zero and replenishes dropped items', async () => {
    // 5 unhealthy (correct answer matches no option) + 5 healthy in one batch of 10.
    const mixed = [
      ...Array.from({ length: 5 }, (_, n) => ({
        ...rawMcq('Broken', n),
        correctAnswer: 'Not among the options'
      })),
      ...Array.from({ length: 5 }, (_, n) => rawMcq('Healthy', n))
    ];
    const fetchMock = vi.fn(async () => batchResponse(mixed, 'n/a'));
    vi.stubGlobal('fetch', fetchMock);
    const rec = recording();
    const controller = new AbortController();

    const result = await runCompile(
      baseInput({ safeQuestionCount: 5, totalBatches: 1 }),
      rec.callbacks(controller.signal)
    );

    expect(result.questions).toHaveLength(5);
    expect(result.totalCostUsd).toBe(0); // Number('n/a') → NaN → 0
    expect(rec.batches[0]).toMatchObject({ acceptedCount: 5, droppedTotal: 5, costUsd: 0 });
  });
});

describe('runCompile — plan-006 cancel contract', () => {
  it('stops before the next paid fetch when aborted between batches', async () => {
    const fetchMock = vi.fn(async () => batchResponse(tenQuestions('Thermo'), 0.01));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    const logs: string[] = [];
    const batches: BatchOutcome[] = [];

    const result = await runCompile(baseInput({ safeQuestionCount: 20, totalBatches: 2 }), {
      signal: controller.signal,
      onLog: (l) => logs.push(l),
      onProgress: () => {},
      onBatchResult: (o) => {
        batches.push(o);
        if (o.batchIndex === 0) controller.abort(); // user hits Cancel right after batch 1
      }
    });

    expect(fetchMock).toHaveBeenCalledTimes(1); // batch 2 was never paid for
    expect(result.cancelled).toBe(true);
    expect(result.questions).toHaveLength(10);
    expect(logs).toContain('Compile cancelled — nothing was charged for remaining batches.');
    expect(logs.at(-1)).toContain('Final healthy pool: 10/20 questions.');
    expect(batches).toHaveLength(1);
  });

  it('discards an in-flight paid batch whose response lands after cancel', async () => {
    let calls = 0;
    let release2!: () => void;
    const gate2 = new Promise<void>((resolve) => {
      release2 = resolve;
    });
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) return batchResponse(tenQuestions('Thermo'), 0.01);
      await gate2;
      return batchResponse(tenQuestions('Late batch'), 0.02);
    });
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    const rec = recording();

    const promise = runCompile(
      baseInput({ safeQuestionCount: 20, totalBatches: 2 }),
      rec.callbacks(controller.signal)
    );
    // Wait until the second (deferred) fetch is in flight, then cancel mid-batch.
    for (let i = 0; i < 200 && calls < 2; i++) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(calls).toBe(2);
    controller.abort();
    release2();
    const result = await promise;

    expect(fetchMock).toHaveBeenCalledTimes(2); // the second call DID go out (cancel cannot unsend it)
    expect(result.cancelled).toBe(true);
    expect(result.questions).toHaveLength(10); // its response was discarded before processing
    expect(result.totalCostUsd).toBeCloseTo(0.01, 10); // batch-2 cost never entered the accumulator
    expect(rec.batches).toHaveLength(1);
    expect(rec.logs).toContain('Compile cancelled — nothing was charged for remaining batches.');
  });

  it('returns an empty cancelled result (no throw) when cancelled before any questions', async () => {
    const fetchMock = vi.fn(async () => batchResponse(tenQuestions('Thermo'), 0.01));
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();
    const logs: string[] = [];
    const progress: Array<Partial<CompileProgressState>> = [];
    controller.abort(); // cancel before the loop even starts

    const result = await runCompile(baseInput(), {
      signal: controller.signal,
      onLog: (l) => logs.push(l),
      onProgress: (p) => progress.push(p),
      onBatchResult: () => {}
    });

    expect(fetchMock).not.toHaveBeenCalled(); // no spend at all
    expect(result.cancelled).toBe(true);
    expect(result.questions).toEqual([]);
    expect(logs).toContain('Compile cancelled — nothing was charged for remaining batches.');
    expect(progress.at(-1)).toMatchObject({
      stage: 'idle',
      statusMessage: 'Compile cancelled before any questions were generated.'
    });
  });
});

describe('runCompile — retry after failure', () => {
  it('retries a 429 batch after a 4s cooldown and then succeeds', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return new Response(JSON.stringify({ error: 'Upstream rate limit exceeded' }), {
          status: 429
        });
      }
      return batchResponse(tenQuestions('Retry'), 0.01);
    });
    vi.stubGlobal('fetch', fetchMock);
    const rec = recording();
    const controller = new AbortController();

    const promise = runCompile(baseInput(), rec.callbacks(controller.signal));
    // Attempt 1 returns 429 → cooldown of attempt*4 = 4s, slept in 1s slices.
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(4000);
    const result = await promise;

    expect(calls).toBe(2);
    expect(result.cancelled).toBe(false);
    expect(result.questions).toHaveLength(10);
    expect(
      rec.logs.some((l) =>
        l.includes('Cooling down for 4s before retrying Batch 1/1 (attempt 2/3)')
      )
    ).toBe(true);
    expect(
      rec.progress.some(
        (p) => p.statusMessage === 'Rate limit cooldown (4s) — retrying Batch 1/1...'
      )
    ).toBe(true);
  });
});

describe('runCompile — exhausted pool', () => {
  it('throws the no-usable-questions error after every raw item is dropped', async () => {
    const allBroken = Array.from({ length: 10 }, (_, n) => ({
      ...rawMcq('Broken', n),
      correctAnswer: 'Not among the options'
    }));
    const fetchMock = vi.fn(async () => batchResponse(allBroken, 0.01));
    vi.stubGlobal('fetch', fetchMock);
    const rec = recording();
    const controller = new AbortController();

    const resultP = runCompile(baseInput(), rec.callbacks(controller.signal));
    await expect(resultP).rejects.toThrow('No usable questions could be compiled');

    // Each batch's items were dropped (never deduped into the seen-stem set), so the loop
    // runs up to maxAllowedBatches = max(totalBatches + 4, totalBatches * 2) = 5 replenishes.
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });
});
