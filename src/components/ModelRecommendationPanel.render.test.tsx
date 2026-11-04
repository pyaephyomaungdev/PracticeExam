import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModelRecommendationList } from './ModelRecommendationPanel';
import type { RecommendationResult } from '../lib/modelRecommender';

/**
 * Reported: the card's meta line read as broken text — the price pill, the compile estimate, the
 * context chip, "Vision" and "93% fit" all sat at different heights, and the "Use" button was
 * clipped at the right edge. These render the real component so the regression is caught by
 * markup, not by eye.
 */

const result: RecommendationResult = {
  family: 'physics',
  familyLabel: 'Physics',
  demand: 'unit-consistent derivations and dimensional reasoning',
  familyEvidence: 'Detected from “Physics”',
  constraints: [],
  recommendations: [
    {
      model: {
        id: 'openai/gpt-6-luna-pro',
        name: 'OpenAI: GPT-6 Luna Pro',
        provider: 'OpenAI',
        inputPer1M: 0.1,
        outputPer1M: 0.5,
        contextLength: 1_100_000,
        supportsVision: true,
        recommended: true,
        costTier: '$0.10 in / $0.50 out'
      },
      score: 93,
      reasons: ['Strong multi-step reasoning'],
      caveats: [],
      estimatedCostUsd: 0.04,
      isTopPick: true
    }
  ]
};

function render(selectedModelId: string) {
  return renderToStaticMarkup(
    <ModelRecommendationList
      result={result}
      priority="balanced"
      onPriorityChange={() => {}}
      selectedModelId={selectedModelId}
      onSelect={() => {}}
    />
  );
}

describe('ModelRecommendationList — card layout', () => {
  it('gives every chip the same fixed height so one baseline is shared', () => {
    const html = render('openai/gpt-6-luna-pro');
    // Price, context and vision chips are all h-[18px] with leading-none.
    expect(html.match(/h-\[18px\]/g)?.length).toBeGreaterThanOrEqual(3);
    expect(html).toContain('leading-none');
  });

  it('keeps numeric readouts from wrapping mid-value', () => {
    const html = render('openai/gpt-6-luna-pro');
    expect(html).not.toContain('$0.10 / $0.50');
    expect(html).toContain('$0.10 in');
    expect(html).toContain('$0.50 out');
    expect(html).toContain('~$0.040 for 60 Qs');
    expect(html).toContain('93% fit');
  });

  it('shows the selected state on the action button', () => {
    expect(render('openai/gpt-6-luna-pro')).toContain('In use');
    expect(render('some/other-model')).toContain('>Use<');
  });

  it('puts the action button on the same row as the model name', () => {
    const html = render('other/model');
    const nameAt = html.indexOf('OpenAI: GPT-6 Luna Pro');
    const useAt = html.indexOf('>Use<');
    // Both inside the same flex row: the button follows the name with no closing row between.
    const between = html.slice(nameAt, useAt);
    expect(between).not.toContain('</div><div class="flex flex-wrap items-center gap-1">');
  });
});
