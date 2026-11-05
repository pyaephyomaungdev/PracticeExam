/**
 * Pure helpers + static descriptors for the Generator Studio wizard (DEBT-04 decomposition).
 *
 * Extracted verbatim from `src/components/GeneratorStudioView.tsx` — no behavior change. These
 * carry no React and close over no component state, so they live here with a co-located test.
 */
import type { QuestionType } from '../db/database';
import { formatPrice, normalizeOpenRouterModelId, type ModelPricingInfo } from './aiPricing';
import type { SelectOption } from '../components/ui/CustomSelect';

export const QUESTION_TYPE_OPTIONS: Array<{
  id: QuestionType;
  label: string;
  desc: string;
}> = [
  {
    id: 'parametric',
    label: 'Parametric Variable Templates',
    desc: 'Generates formula-driven templates ({{var}}) that mutate numbers and recompute steps on every retry without AI.'
  },
  {
    id: 'mcq_single',
    label: 'Multiple Choice (Single Select)',
    desc: 'Standard 4-option exam items with shuffled distractors and step-by-step rationale.'
  },
  {
    id: 'mcq_multi',
    label: 'Multiple Choice (Multi-Select)',
    desc: 'Rigorous analytical questions requiring 2–3 exact valid statements.'
  },
  {
    id: 'numerical',
    label: 'Numerical / Calculation Input',
    desc: 'Direct numeric entry graded within ±3–5% precision tolerance with full formula derivation.'
  },
  {
    id: 'true_false',
    label: 'True / False Verification',
    desc: 'Rapid conceptual verification against core theorems and definitions.'
  },
  {
    id: 'fill_blank',
    label: 'Fill in the Blank',
    desc: 'Stem with [[blank]] markers. Graded against exact accepted variants — spelling counts.'
  },
  {
    id: 'matching',
    label: 'Matching Pairs',
    desc: 'Left/right pairs. Partial credit for each correctly matched pair.'
  },
  {
    id: 'short_answer',
    label: 'Short Answer (Rubric)',
    desc: 'A short concept answer graded offline against keywords and synonyms — no AI at mark time.'
  }
];

// Cheap, specialised sub-agent models. `label` stays short so the trigger never truncates in a
// narrow column. Prices are NOT stored here: they come from the live OpenRouter catalog at render
// time, so the dropdown always shows what OpenRouter charges today. `note` is capability only.
export const SUB_AGENT_TEXT_MODELS: Array<{ value: string; label: string; note?: string }> = [
  { value: 'google/gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite', note: 'multilingual' },
  { value: 'openai/gpt-5-nano', label: 'GPT-5 Nano' },
  { value: 'qwen/qwen3-235b-a22b-2507', label: 'Qwen3 235B' },
  { value: 'deepseek/deepseek-v3.2', label: 'DeepSeek V3.2' },
  { value: 'mistralai/mistral-small-3.2-24b-instruct', label: 'Mistral Small 3.2' }
];
export const SUB_AGENT_VISION_MODELS: Array<{ value: string; label: string; note?: string }> = [
  { value: 'google/gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash Lite', note: 'image + PDF' },
  { value: 'openai/gpt-4.1-nano', label: 'GPT-4.1 Nano', note: 'image' },
  { value: 'mistralai/mistral-small-3.2-24b-instruct', label: 'Mistral Small 3.2', note: 'image' }
];

/** Dropdown options with the live OpenRouter price line; the trigger shows only `label`. */
export function subAgentOptions(
  models: Array<{ value: string; label: string; note?: string }>,
  catalog: ModelPricingInfo[]
): SelectOption[] {
  return models.map((m) => {
    const info = catalog.find((c) => c.id === m.value);
    const priceLine =
      info && info.priceKnown !== false
        ? `${formatPrice(info.inputPer1M)} in / ${formatPrice(info.outputPer1M)} out per 1M`
        : 'Price unavailable';
    return {
      value: m.value,
      label: m.label,
      description: m.note ? `${priceLine} · ${m.note}` : priceLine
    };
  });
}

/** Short display name for a sub-agent model id; falls back to the raw id for custom values. */
export function subAgentShortName(modelId: string): string {
  const option = [...SUB_AGENT_TEXT_MODELS, ...SUB_AGENT_VISION_MODELS].find(
    (o) => o.value === modelId
  );
  return option?.label ?? normalizeOpenRouterModelId(modelId);
}

export function renderCliProgressBar(
  current: number,
  total: number,
  barLength: number = 14
): string {
  const safeTotal = Math.max(1, total);
  const pct = Math.min(100, Math.round((current / safeTotal) * 100));
  const filled = Math.round((barLength * pct) / 100);
  const empty = Math.max(0, barLength - filled);
  const bar = '█'.repeat(filled) + '░'.repeat(empty);
  return `[${bar}] ${String(pct).padStart(3, ' ')}% (${current}/${safeTotal} Qs)`;
}

/**
 * OpenRouter free-tier pacing.
 *
 * The documented limit is 20 requests/minute (and 50/day until 10 credits are purchased), not
 * 1 req/min. The old 60-second spacing turned a 10-batch compile into a nine-minute wait for
 * headroom that was never needed. 4s is 15/min — inside the documented cap with a little room
 * for the extra request a retry costs.
 */
export const FREE_TIER_INTERVAL_SEC = 4;
export const FREE_TIER_UPSTREAM_COOLDOWN_SEC = 10;
