import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  appendSerialOffset,
  buildBatchSavePatch,
  buildExpandBankPatch,
  claimCompileRun,
  COMPILE_HEARTBEAT_KEY,
  COMPILE_RUNNING_ELSEWHERE_MESSAGE,
  CompileRateLimitError,
  deriveCompileLabels,
  describeCompileShortfall,
  formatBatchRanges,
  imagesForBatch,
  INITIAL_COMPILE_PROGRESS,
  runCompile,
  translationTargets,
  type BatchOutcome,
  type CompileInput,
  type CompileProgressState,
  type CompileRunnerCallbacks
} from './compileRunner';
import { compileImageUsage, normalizeOpenRouterModelId } from './aiPricing';
import type { QuestionBankRecord } from '../db/database';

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

  it('a short run is described as short, not as "All N"', () => {
    const short = deriveCompileLabels(baseArgs({ stage: 'done', generatedCount: 37 }));
    expect(short.step3Description).toContain('37 of 100 questions verified');
    const full = deriveCompileLabels(baseArgs({ stage: 'done', generatedCount: 100 }));
    expect(full.step3Description).toContain('All 100 questions verified');
  });

  it('says web research was skipped when the research pass failed', () => {
    const l = deriveCompileLabels({
      ...baseArgs({ stage: 'generating' }),
      enableWebSearch: true,
      researchSkipped: true
    });
    expect(l.step2Description).toContain('Web research was skipped');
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
      onBatchResult: (outcome) => {
        rec.batches.push(outcome);
      }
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

    expect(rec.batches).toHaveLength(1);
    expect(rec.batches[0]).toMatchObject({
      batchIndex: 0,
      costUsd: 0.0123,
      acceptedCount: 10,
      totalAccepted: 10,
      repairedTotal: 0,
      droppedTotal: 0,
      formulaSheet: []
    });
    // The batch carries exactly the questions it added, so the studio can save it right away.
    expect(rec.batches[0].questions).toEqual(result.questions);
    expect(result.failedBatches).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Per-batch saving: the studio writes each accepted batch to the bank as it arrives, so a
// reload or a closed tab keeps every batch already paid for.
// ---------------------------------------------------------------------------

describe('runCompile — per-batch results', () => {
  it('hands each batch only its own questions, with serials continuing across batches', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        return batchResponse(tenQuestions(`Batch ${calls}`), 0.01);
      })
    );
    const rec = recording();

    const result = await runCompile(
      baseInput({ safeQuestionCount: 20, totalBatches: 2 }),
      rec.callbacks(new AbortController().signal)
    );

    expect(rec.batches.map((b) => b.questions.length)).toEqual([10, 10]);
    expect(rec.batches.flatMap((b) => b.questions)).toEqual(result.questions);
    expect(rec.batches[1].questions[0].serialCode).toBe('MECH-302-M11');
    // Every batch's spend is reported once, so the per-batch writes add up to the run total.
    const reported = rec.batches.reduce((sum, b) => sum + b.costUsd, 0);
    expect(reported).toBeCloseTo(result.totalCostUsd, 10);
  });

  it('waits for the save of a batch before paying for the next one', async () => {
    const order: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        order.push('fetch');
        return batchResponse(tenQuestions(`Run ${order.length}`), 0.01);
      })
    );

    await runCompile(baseInput({ safeQuestionCount: 20, totalBatches: 2 }), {
      signal: new AbortController().signal,
      onLog: () => {},
      onProgress: () => {},
      onBatchResult: async () => {
        order.push('save-start');
        await new Promise((r) => setTimeout(r, 5));
        order.push('save-end');
      }
    });

    expect(order).toEqual(['fetch', 'save-start', 'save-end', 'fetch', 'save-start', 'save-end']);
  });

  it('stops the run when saving a batch fails', async () => {
    const fetchMock = vi.fn(async () => batchResponse(tenQuestions('Thermo'), 0.01));
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      runCompile(baseInput({ safeQuestionCount: 20, totalBatches: 2 }), {
        signal: new AbortController().signal,
        onLog: () => {},
        onProgress: () => {},
        onBatchResult: () => Promise.reject(new Error('Bank deleted'))
      })
    ).rejects.toThrow('Bank deleted');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('lists the batches that failed, so a short run can say which', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        if (calls === 2) {
          return new Response(JSON.stringify({ error: 'Upstream timeout' }), { status: 502 });
        }
        return batchResponse(tenQuestions(`Call ${calls}`), 0.01);
      })
    );
    const rec = recording();

    const result = await runCompile(
      baseInput({ safeQuestionCount: 20, totalBatches: 2 }),
      rec.callbacks(new AbortController().signal)
    );

    expect(result.questions).toHaveLength(20);
    expect(result.failedBatches).toEqual([{ batchNumber: 2, reason: 'Upstream timeout' }]);
  });
});

describe('runCompile — past-paper labels', () => {
  it('labels questions as notes when web search is on but no research digest exists', async () => {
    const fetchMock = vi.fn(async () =>
      batchResponse(
        tenQuestions('Thermo').map((q) => ({ ...q, sourceType: 'past_exam_web' })),
        0.01
      )
    );
    vi.stubGlobal('fetch', fetchMock);
    const rec = recording();

    const result = await runCompile(
      baseInput({ enableWebSearch: true, pastExamDigest: '' }),
      rec.callbacks(new AbortController().signal)
    );

    expect(result.questions.every((q) => q.sourceType === 'notes')).toBe(true);
    // The worker is not told to blend past papers it never received.
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
    );
    expect(body.enableWebSearch).toBe(false);
    expect(rec.logs.some((l) => l.includes('Past Paper Blend'))).toBe(false);
  });

  it('keeps past-paper labels when a research digest was found', async () => {
    const fetchMock = vi.fn(async () =>
      batchResponse(
        tenQuestions('Thermo').map((q) => ({ ...q, sourceType: 'past_exam_web' })),
        0.01
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await runCompile(
      baseInput({
        enableWebSearch: true,
        pastExamDigest: 'Past paper patterns: Carnot efficiency questions',
        pastExamSources: [{ title: 'Paper 2023', url: 'https://example.com/2023' }]
      }),
      recording().callbacks(new AbortController().signal)
    );

    expect(result.questions.every((q) => q.sourceType === 'past_exam_web')).toBe(true);
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
    );
    expect(body.enableWebSearch).toBe(true);
  });
});

describe('describeCompileShortfall', () => {
  it('says nothing when the target was reached', () => {
    expect(
      describeCompileShortfall({
        savedCount: 100,
        targetCount: 100,
        cancelled: false,
        failedBatches: []
      })
    ).toBeNull();
  });

  it('names the failed batches and the last reason instead of "Complete!"', () => {
    expect(
      describeCompileShortfall({
        savedCount: 37,
        targetCount: 100,
        cancelled: false,
        failedBatches: [
          { batchNumber: 5, reason: 'Rate limit' },
          { batchNumber: 6, reason: 'Provider returned 503.' }
        ]
      })
    ).toBe('Batches 5–6 failed: Provider returned 503.');
  });

  it('says the student stopped it, or that the rest failed the quality check', () => {
    expect(
      describeCompileShortfall({
        savedCount: 10,
        targetCount: 50,
        cancelled: true,
        failedBatches: []
      })
    ).toBe('You stopped the compile.');
    expect(
      describeCompileShortfall({
        savedCount: 90,
        targetCount: 100,
        cancelled: false,
        failedBatches: []
      })
    ).toBe('The rest failed the quality check or repeated earlier questions.');
  });

  it('folds batch numbers into ranges', () => {
    expect(formatBatchRanges([3])).toBe('3');
    expect(formatBatchRanges([6, 5, 2])).toBe('2, 5–6');
  });
});

describe('buildBatchSavePatch', () => {
  const fresh: QuestionBankRecord = {
    id: 'bank-1',
    code: 'MECH-302',
    title: 'Thermo',
    subject: 'MECH-302',
    description: '',
    outputLanguage: 'en',
    languages: [],
    sourceSummary: 'notes',
    questionCount: 10,
    parametricCount: 1,
    formulaSheet: [{ name: 'Carnot', latex: '1-T_C/T_H', whenToUse: '', variablesMeaning: '' }],
    estimatedCostUsd: 0.2,
    actualCostUsd: 0.05,
    createdAt: 1,
    updatedAt: 2
  };

  it('adds the batch spend to the stored total and counts from the table', () => {
    const patch = buildBatchSavePatch({
      fresh,
      questionCount: 20,
      parametricCount: 3,
      addCostUsd: 0.01,
      formulaSheet: [
        { name: 'Carnot', latex: '1-T_C/T_H', whenToUse: '', variablesMeaning: '' },
        { name: 'Bernoulli', latex: 'P+\\rho v^2/2', whenToUse: '', variablesMeaning: '' }
      ],
      now: 9
    });
    expect(patch.actualCostUsd).toBeCloseTo(0.06, 10);
    expect(patch.questionCount).toBe(20);
    expect(patch.parametricCount).toBe(3);
    expect(patch.formulaSheet?.map((f) => f.name)).toEqual(['Carnot', 'Bernoulli']);
    expect(patch.updatedAt).toBe(9);
    // Metadata another tab may have edited is never written per batch.
    for (const key of ['title', 'code', 'description', 'estimatedCostUsd']) {
      expect(patch).not.toHaveProperty(key);
    }
  });

  it('never subtracts spend', () => {
    const patch = buildBatchSavePatch({
      fresh,
      questionCount: 10,
      parametricCount: 1,
      addCostUsd: -1,
      formulaSheet: [],
      now: 9
    });
    expect(patch.actualCostUsd).toBeCloseTo(0.05, 10);
  });
});

describe('claimCompileRun', () => {
  type LockCallback = (lock: { name: string } | null) => Promise<void>;
  const memoryStorage = () => {
    const map = new Map<string, string>();
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k)
    };
  };

  it('holds the Web Lock across tabs until released', async () => {
    let held = false;
    const locks = {
      request: (_name: string, _opts: unknown, cb: LockCallback) => {
        if (held) return cb(null);
        held = true;
        return cb({ name: 'pe-compile' }).finally(() => {
          held = false;
        });
      }
    } as unknown as Pick<LockManager, 'request'>;

    const first = await claimCompileRun({ locks });
    expect(first.ok).toBe(true);
    // A second claim in this tab is refused by the same-tab guard.
    expect((await claimCompileRun({ locks })).ok).toBe(false);
    if (first.ok) first.lease.release();
    await new Promise((r) => setTimeout(r, 0));
    const again = await claimCompileRun({ locks });
    expect(again.ok).toBe(true);
    if (again.ok) again.lease.release();
  });

  it('reports another tab that holds the lock', async () => {
    const locks = {
      request: (_name: string, _opts: unknown, cb: LockCallback) => cb(null)
    } as unknown as Pick<LockManager, 'request'>;
    expect(await claimCompileRun({ locks })).toEqual({ ok: false, reason: 'other-tab' });
    expect(COMPILE_RUNNING_ELSEWHERE_MESSAGE).not.toMatch(/reload/i);
  });

  it('falls back to a localStorage heartbeat without Web Locks', async () => {
    const storage = memoryStorage();
    const now = () => 1_000_000;
    // Another tab beat a moment ago.
    storage.setItem(COMPILE_HEARTBEAT_KEY, JSON.stringify({ owner: 'tab-other', at: 999_000 }));
    expect(
      await claimCompileRun({ locks: null, storage, tabStorage: memoryStorage(), now })
    ).toEqual({ ok: false, reason: 'other-tab' });

    // A stale beat (its tab closed) does not block.
    storage.setItem(COMPILE_HEARTBEAT_KEY, JSON.stringify({ owner: 'tab-other', at: 1 }));
    const claim = await claimCompileRun({ locks: null, storage, tabStorage: memoryStorage(), now });
    expect(claim.ok).toBe(true);
    if (claim.ok) claim.lease.release();
    expect(storage.getItem(COMPILE_HEARTBEAT_KEY)).toBeNull();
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

// ---------------------------------------------------------------------------
// Images per batch (GS-04): the worker reads at most 3 images per request, so they are spread
// across batches instead of going with batch 1 only.
// ---------------------------------------------------------------------------

describe('imagesForBatch', () => {
  const letters = (n: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + i));

  it('sends nothing when there are no images', () => {
    expect(imagesForBatch([], 0, 3)).toEqual([]);
  });

  it('gives batch k images k*3..k*3+2 when there are enough images', () => {
    const images = letters(10);
    expect(imagesForBatch(images, 0, 2)).toEqual(['a', 'b', 'c']);
    expect(imagesForBatch(images, 1, 2)).toEqual(['d', 'e', 'f']);
    // Top-up batches reuse the planned batches' images, like their text chunks.
    expect(imagesForBatch(images, 2, 2)).toEqual(['a', 'b', 'c']);
  });

  it('wraps around the list when there are fewer images than slots', () => {
    const images = letters(5);
    expect(imagesForBatch(images, 0, 3)).toEqual(['a', 'b', 'c']);
    expect(imagesForBatch(images, 1, 3)).toEqual(['d', 'e', 'a']);
    expect(imagesForBatch(images, 2, 3)).toEqual(['b', 'c', 'd']);
  });

  it('never repeats an image inside one batch', () => {
    expect(imagesForBatch(letters(2), 0, 4)).toEqual(['a', 'b']);
    expect(imagesForBatch(letters(2), 1, 4)).toEqual(['b', 'a']);
  });

  it('matches compileImageUsage (what the estimate and the notice count)', () => {
    for (let count = 0; count <= 12; count++) {
      for (let batches = 1; batches <= 4; batches++) {
        const images = letters(count);
        const sent = Array.from({ length: batches }, (_, k) => imagesForBatch(images, k, batches));
        const usage = compileImageUsage(count, batches);
        expect(sent.reduce((sum, batch) => sum + batch.length, 0)).toBe(usage.totalSends);
        expect(new Set(sent.flat()).size).toBe(usage.usedImages);
        // Every image is used at least once while they fit in 3 × batches slots.
        if (count <= 3 * batches) expect(new Set(sent.flat()).size).toBe(count);
      }
    }
  });
});

describe('runCompile — images', () => {
  it('sends each batch its own images instead of batch 1 only', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      return batchResponse(tenQuestions(`Images ${calls}`), 0.01);
    });
    vi.stubGlobal('fetch', fetchMock);
    const rec = recording();
    const controller = new AbortController();
    const imageAttachments = ['p1', 'p2', 'p3', 'p4'].map((name) => ({
      name,
      dataUrl: `data:image/png;base64,${name}`
    }));

    await runCompile(
      baseInput({ safeQuestionCount: 20, totalBatches: 2, imageAttachments }),
      rec.callbacks(controller.signal)
    );

    const sentNames = fetchMock.mock.calls.map((call) =>
      JSON.parse((call as unknown as [string, RequestInit])[1].body as string).images.map(
        (img: { name: string }) => img.name
      )
    );
    expect(sentNames).toEqual([
      ['p1', 'p2', 'p3'],
      ['p4', 'p1', 'p2']
    ]);
  });
});

describe('translationTargets', () => {
  it('sends no languages for English-only output', () => {
    expect(translationTargets('en', ['my', 'zh'])).toEqual([]);
  });

  it('maps every known selected language and drops unknown codes', () => {
    const targets = translationTargets('bilingual', ['my', 'zh', 'not-a-language']);
    expect(targets.map((t) => t.code)).toEqual(['my', 'zh']);
    expect(targets.every((t) => t.name.length > 0)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Rate-limit recovery (GS-09): one named model, no fixed price.
// ---------------------------------------------------------------------------

describe('runCompile — rate-limit error', () => {
  it('ends a 429 run with a CompileRateLimitError naming one fallback model and no price', async () => {
    vi.useFakeTimers();
    // A 429 whose text never says "rate limit" still counts as a rate limit.
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ error: 'Too Many Requests' }), { status: 429 })
    );
    vi.stubGlobal('fetch', fetchMock);
    const rec = recording();
    const controller = new AbortController();

    const promise = runCompile(baseInput(), rec.callbacks(controller.signal));
    const settled = promise.then(
      () => null,
      (err: unknown) => err
    );
    // Two batches × (4s + 8s) cooldowns before the run gives up.
    await vi.advanceTimersByTimeAsync(30_000);
    const err = await settled;

    expect(err).toBeInstanceOf(CompileRateLimitError);
    const rateLimitErr = err as CompileRateLimitError;
    expect(rateLimitErr.fallbackModelId).toBe('google/gemini-2.5-flash');
    expect(rateLimitErr.message).toContain("Switch to 'google/gemini-2.5-flash'");
    expect(rateLimitErr.message).not.toContain('$');
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});

// ---------------------------------------------------------------------------
// Expand-bank write (GS-12)
// ---------------------------------------------------------------------------

describe('appendSerialOffset', () => {
  it('continues after the highest serial, not the question count', () => {
    // M02 was deleted: two questions, but serial 3 is taken.
    expect(appendSerialOffset(['MECH-302-M01', 'MECH-302-P03'])).toBe(3);
  });

  it('reads manual and seed serial formats', () => {
    expect(appendSerialOffset(['Q12', 'Q-301-P01'])).toBe(12);
  });

  it('never goes below the question count', () => {
    expect(appendSerialOffset(['custom', 'other', 'third'])).toBe(3);
    expect(appendSerialOffset([])).toBe(0);
  });
});

describe('buildExpandBankPatch', () => {
  const fresh: QuestionBankRecord = {
    id: 'bank-1',
    code: 'RENAMED-101',
    title: 'Renamed in another tab',
    subject: 'Physics',
    description: 'Edited description',
    outputLanguage: 'bilingual',
    languages: ['my'],
    sourceSummary: 'notes.pdf',
    questionCount: 40,
    parametricCount: 4,
    webSearchEnabled: false,
    webSources: [{ title: 'Old', url: 'https://example.com/old' }],
    formulaSheet: [{ name: 'Ohm', latex: 'V=IR', whenToUse: '', variablesMeaning: '' }],
    estimatedCostUsd: 0.2,
    actualCostUsd: 0.5,
    studentHobby: 'Chess',
    createdAt: 1,
    updatedAt: 2
  };

  const baseInput = {
    fresh,
    questionCount: 50,
    parametricCount: 6,
    runCostUsd: 0.25,
    runEstimatedCostUsd: 0.3,
    outputLanguage: 'bilingual' as const,
    selectedLanguages: ['my', 'zh'],
    sourceLabel: 'unit2.pdf',
    enableWebSearch: true,
    webSources: [
      { title: 'Old again', url: 'https://example.com/old' },
      { title: 'New', url: 'https://example.com/new' }
    ],
    enabledTools: [],
    formulaSheet: [
      { name: 'Ohm', latex: 'V=IR', whenToUse: '', variablesMeaning: '' },
      { name: 'Power', latex: 'P=VI', whenToUse: '', variablesMeaning: '' }
    ],
    now: 99
  };

  it('adds the run cost to the stored total, not to the copy loaded with the page', () => {
    const patch = buildExpandBankPatch(baseInput);
    expect(patch.actualCostUsd).toBeCloseTo(0.75, 10);
    expect(patch.estimatedCostUsd).toBeCloseTo(0.5, 10);
    expect(patch.questionCount).toBe(50);
    expect(patch.parametricCount).toBe(6);
    expect(patch.updatedAt).toBe(99);
  });

  it('never writes the metadata another tab may have edited', () => {
    const patch = buildExpandBankPatch(baseInput);
    for (const key of ['id', 'code', 'title', 'subject', 'description', 'examDate', 'createdAt']) {
      expect(patch).not.toHaveProperty(key);
    }
    // Tutor-profile fields only when the wizard changed them.
    expect(patch).not.toHaveProperty('studentHobby');
    expect(
      buildExpandBankPatch({ ...baseInput, profile: { studentHobby: 'Go' } }).studentHobby
    ).toBe('Go');
  });

  it('merges languages, sources and formulas into the stored lists without duplicates', () => {
    const patch = buildExpandBankPatch(baseInput);
    expect(patch.languages).toEqual(['my', 'zh']);
    expect(patch.sourceSummary).toBe('notes.pdf + unit2.pdf');
    expect(patch.webSearchEnabled).toBe(true);
    expect(patch.webSources?.map((s) => s.url)).toEqual([
      'https://example.com/old',
      'https://example.com/new'
    ]);
    expect(patch.formulaSheet?.map((f) => f.name)).toEqual(['Ohm', 'Power']);
  });
});
