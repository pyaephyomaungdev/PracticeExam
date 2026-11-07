import { describe, it, expect } from 'vitest';
import {
  clearStudioDraft,
  ocrPageChunks,
  offsetOcrPageLabels,
  rateLimitFallbackModelId,
  readStudioDraft,
  renderCliProgressBar,
  sanitizeStudioDraft,
  subAgentOptions,
  subAgentShortName,
  writeStudioDraft,
  STUDIO_DRAFT_MAX_NOTES_CHARS,
  STUDIO_DRAFT_STORAGE_KEY,
  SUB_AGENT_TEXT_MODELS,
  SUB_AGENT_VISION_MODELS,
  QUESTION_TYPE_OPTIONS,
  type StudioDraft
} from './generatorStudioHelpers';
import {
  DEFAULT_MODEL_ID,
  DEFAULT_VISION_SUB_AGENT_MODEL_ID,
  type ModelPricingInfo
} from './aiPricing';

describe('renderCliProgressBar', () => {
  it('renders an empty bar at zero progress', () => {
    const bar = renderCliProgressBar(0, 10);
    expect(bar).toContain('0% (0/10 Qs)');
    expect(bar).toContain('░');
    expect(bar).not.toContain('█');
  });

  it('renders a full bar at completion', () => {
    const bar = renderCliProgressBar(10, 10);
    expect(bar).toContain('100% (10/10 Qs)');
    expect(bar).toContain('█');
    expect(bar).not.toContain('░');
  });

  it('clamps percentage to 100 when current exceeds total', () => {
    expect(renderCliProgressBar(15, 10)).toContain('100%');
  });

  it('guards against a zero total (no divide-by-zero)', () => {
    const bar = renderCliProgressBar(0, 0);
    expect(bar).toContain('% (0/1 Qs)');
  });

  it('honors a custom bar length', () => {
    const bar = renderCliProgressBar(1, 2, 4);
    // 50% of 4 = 2 filled, 2 empty
    expect(bar.match(/█/g)?.length).toBe(2);
    expect(bar.match(/░/g)?.length).toBe(2);
  });
});

describe('subAgentShortName', () => {
  it('returns the friendly label for a known model', () => {
    expect(subAgentShortName('openai/gpt-5-nano')).toBe('GPT-5 Nano');
  });

  it('falls back to a normalized id for unknown models', () => {
    expect(subAgentShortName('some/unknown-model')).toBe('some/unknown-model');
  });
});

describe('subAgentOptions', () => {
  it('builds a price line from the catalog when pricing is known', () => {
    const catalog: ModelPricingInfo[] = [
      {
        id: 'openai/gpt-5-nano',
        inputPer1M: 0.1,
        outputPer1M: 0.4,
        priceKnown: true
      } as ModelPricingInfo
    ];
    const opts = subAgentOptions([{ value: 'openai/gpt-5-nano', label: 'GPT-5 Nano' }], catalog);
    expect(opts[0].value).toBe('openai/gpt-5-nano');
    expect(opts[0].description).toContain('in');
    expect(opts[0].description).toContain('out per 1M');
  });

  it('shows "Price unavailable" when the model is not in the catalog', () => {
    const opts = subAgentOptions([{ value: 'x/y', label: 'XY' }], []);
    expect(opts[0].description).toBe('Price unavailable');
  });

  it('appends the capability note when present', () => {
    const opts = subAgentOptions([{ value: 'x/y', label: 'XY', note: 'image' }], []);
    expect(opts[0].description).toContain('· image');
  });
});

describe('static descriptors', () => {
  it('ships eight question-type options with unique ids', () => {
    const ids = QUESTION_TYPE_OPTIONS.map((o) => o.id);
    expect(ids).toHaveLength(8);
    expect(new Set(ids).size).toBe(8);
  });

  it('includes gemini flash-lite in the text sub-agent list', () => {
    expect(SUB_AGENT_TEXT_MODELS.some((m) => m.value.includes('gemini-2.5-flash-lite'))).toBe(true);
  });

  it('starts OCR on the first vision model, never a text-only one', () => {
    // The picker shows options[0] when its value is not in the list, so a mismatch here means
    // the screen names one model while page images go to another.
    expect(SUB_AGENT_VISION_MODELS[0].value).toBe(DEFAULT_VISION_SUB_AGENT_MODEL_ID);
  });
});

describe('rateLimitFallbackModelId', () => {
  it('suggests Gemini 2.5 Flash for any other model', () => {
    expect(rateLimitFallbackModelId('google/gemini-3.8-flash')).toBe('google/gemini-2.5-flash');
  });

  it('never suggests the model that just hit the limit', () => {
    expect(rateLimitFallbackModelId('google/gemini-2.5-flash')).toBe(DEFAULT_MODEL_ID);
    // Aliases normalize to 2.5 Flash too.
    expect(rateLimitFallbackModelId('google/gemini-2.0-flash')).toBe(DEFAULT_MODEL_ID);
  });
});

describe('scanned-PDF OCR chunks', () => {
  it('splits pages into sequential requests of 4 with 1-based page numbers', () => {
    const pages = Array.from({ length: 10 }, (_, i) => `p${i + 1}`);
    expect(ocrPageChunks(pages).map((c) => [c.firstPage, c.lastPage, c.pages.length])).toEqual([
      [1, 4, 4],
      [5, 8, 4],
      [9, 10, 2]
    ]);
    expect(ocrPageChunks([])).toEqual([]);
  });

  it('shifts the worker’s per-request page labels to real page numbers', () => {
    const fromSecondRequest = '[Page 1–3]\nIntro text\n\n[Page 4–4]\nMore text';
    expect(offsetOcrPageLabels(fromSecondRequest, 4)).toBe(
      '[Page 5–7]\nIntro text\n\n[Page 8–8]\nMore text'
    );
    expect(offsetOcrPageLabels(fromSecondRequest, 0)).toBe(fromSecondRequest);
    // Only line-start labels move: text that merely mentions a page stays as written.
    expect(offsetOcrPageLabels('see [Page 1–3] above', 4)).toBe('see [Page 1–3] above');
  });
});

describe('studio draft storage', () => {
  function memoryStorage() {
    const store = new Map<string, string>();
    return {
      store,
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
      removeItem: (key: string) => {
        store.delete(key);
      }
    };
  }

  const draft: StudioDraft = {
    bankTitle: 'Thermo Final',
    subjectCode: 'MECH-302',
    pastedText: 'Carnot efficiency notes',
    selectedTypes: ['mcq_single', 'numerical'],
    targetQuestionCount: 50,
    outputLanguage: 'bilingual',
    selectedLanguages: ['my', 'zh'],
    difficulty: 'challenging',
    studentFamiliarity: 'beginner',
    studentHobby: 'Football'
  };

  it('round-trips the wizard inputs', () => {
    const storage = memoryStorage();
    writeStudioDraft(draft, storage);
    expect(readStudioDraft(storage)).toEqual(draft);
  });

  it('leaves notes over the size cap out instead of cutting them', () => {
    const storage = memoryStorage();
    writeStudioDraft(
      { ...draft, pastedText: 'x'.repeat(STUDIO_DRAFT_MAX_NOTES_CHARS + 1) },
      storage
    );
    const restored = readStudioDraft(storage);
    expect(restored?.pastedText).toBeUndefined();
    expect(restored?.bankTitle).toBe('Thermo Final');
  });

  it('clears the draft', () => {
    const storage = memoryStorage();
    writeStudioDraft(draft, storage);
    clearStudioDraft(storage);
    expect(storage.store.has(STUDIO_DRAFT_STORAGE_KEY)).toBe(false);
    expect(readStudioDraft(storage)).toBeNull();
  });

  it('survives storage that throws or holds junk', () => {
    const throwing = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      }
    };
    expect(() => writeStudioDraft(draft, throwing)).not.toThrow();
    expect(readStudioDraft(throwing)).toBeNull();
    expect(() => clearStudioDraft(throwing)).not.toThrow();
    expect(readStudioDraft(null)).toBeNull();

    const junk = memoryStorage();
    junk.setItem(STUDIO_DRAFT_STORAGE_KEY, '{not json');
    expect(readStudioDraft(junk)).toBeNull();
  });

  it('keeps only well-formed fields from an old or edited draft', () => {
    expect(
      sanitizeStudioDraft({
        bankTitle: 'Kept',
        selectedTypes: ['mcq_single', 'essay', 42],
        targetQuestionCount: 5000,
        outputLanguage: 'klingon',
        selectedLanguages: ['zh', 'xx'],
        difficulty: 'impossible',
        studentFamiliarity: 'expert',
        studentHobby: 'h'.repeat(80)
      })
    ).toEqual({
      bankTitle: 'Kept',
      selectedTypes: ['mcq_single'],
      selectedLanguages: ['zh'],
      studentHobby: 'h'.repeat(60)
    });
    expect(sanitizeStudioDraft(null)).toBeNull();
    expect(sanitizeStudioDraft(['not', 'an', 'object'])).toBeNull();
  });
});
