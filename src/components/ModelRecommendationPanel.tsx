import React, { useMemo, useState } from 'react';
import { Check, ChevronDown, Coins, Eye, Layers, Sparkles, TriangleAlert } from 'lucide-react';
import { cn } from '../lib/utils';
import type { ModelPricingInfo } from '../lib/aiPricing';
import {
  estimateCompileCost,
  recommendModels,
  type ModelRecommendation,
  type RecommendationRequest,
  type RecommendationResult
} from '../lib/modelRecommender';

/**
 * "Which model should I use for this bank?" — answered with reasons, not a ranked list.
 *
 * The engine does the reasoning; this component's job is to make the answer trustworthy enough to
 * act on. That means showing *why* a model was picked, what the subject appears to be (so a wrong
 * guess can be corrected), and the cost before the student commits.
 */

type Priority = 'quality' | 'balanced' | 'cheapest';

const PRIORITY_LABEL: Record<Priority, { label: string; hint: string }> = {
  quality: { label: 'Best quality', hint: 'Correctness first — worth paying for' },
  balanced: { label: 'Balanced', hint: 'Strong results at a fair price' },
  cheapest: { label: 'Cheapest', hint: 'Spend as little as possible' }
};

/** One recommendation, collapsed to a single line until it is expanded or chosen. */
const RecommendationRow: React.FC<{
  recommendation: ModelRecommendation;
  isSelected: boolean;
  onSelect: (model: ModelPricingInfo) => void;
}> = ({ recommendation, isSelected, onSelect }) => {
  const [expanded, setExpanded] = useState(recommendation.isTopPick);
  const { model, score, reasons, caveats, estimatedCostUsd, isTopPick } = recommendation;

  return (
    <li
      className={cn(
        'border',
        isSelected ? 'border-[#BE185D] bg-[#FDF2F8]' : 'border-[#D4D4D8] bg-white'
      )}
    >
      <div className="flex items-start gap-2 p-2.5">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-label={`Why ${model.name}?`}
          className="mt-0.5 text-[#71717A] hover:text-[#18181B] cursor-pointer shrink-0"
        >
          <ChevronDown
            className={cn('w-3.5 h-3.5 transition-transform', expanded && 'rotate-180')}
          />
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span
              className={cn(
                'text-sm truncate',
                isTopPick ? 'font-bold text-[#18181B]' : 'font-semibold text-[#18181B]'
              )}
            >
              {model.name}
            </span>
            {isTopPick && (
              <span className="font-mono-code text-[10px] font-bold px-1.5 py-0.5 bg-[#BE185D] text-white">
                BEST FOR THIS BANK
              </span>
            )}
          </div>

          {/* Capability line — icons keep it to one row on a phone. */}
          <div className="flex flex-wrap items-center gap-1.5 mt-1">
            <span
              className="inline-flex items-center gap-1 font-mono-code text-[10px] font-bold px-1.5 py-0.5 border border-[#D4D4D8] bg-[#F4F4F6] text-[#3F3F46]"
              title="Estimated compile cost for a 60-question bank"
            >
              <Coins className="w-3 h-3" aria-hidden />
              {estimatedCostUsd === 0 ? 'Free' : `~$${estimatedCostUsd.toFixed(3)}`}
            </span>
            {model.contextLength ? (
              <span
                className="inline-flex items-center gap-1 font-mono-code text-[10px] font-bold px-1.5 py-0.5 border border-[#D4D4D8] bg-white text-[#52525B]"
                title={`Context window: ${model.contextLength.toLocaleString()} tokens`}
              >
                <Layers className="w-3 h-3" aria-hidden />
                {model.contextLength >= 1_000_000
                  ? `${(model.contextLength / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
                  : `${Math.round(model.contextLength / 1000)}k`}
              </span>
            ) : null}
            {model.supportsVision && (
              <span
                className="inline-flex items-center gap-1 font-mono-code text-[10px] font-bold px-1.5 py-0.5 border border-[#B45309]/40 bg-[#FFFBEB] text-[#B45309]"
                title="Can read images you paste or attach"
              >
                <Eye className="w-3 h-3" aria-hidden />
                Vision
              </span>
            )}
            <span className="font-mono-code text-[10px] text-[#71717A]">{score}% fit</span>
          </div>

          {expanded && (
            <div className="mt-1.5 space-y-1">
              <ul className="space-y-0.5">
                {reasons.map((reason) => (
                  <li key={reason} className="flex items-start gap-1.5 text-[11px] text-[#3F3F46]">
                    <Check className="w-3 h-3 text-[#15803D] shrink-0 mt-0.5" aria-hidden />
                    <span className="leading-snug">{reason}</span>
                  </li>
                ))}
              </ul>
              {/* The caveats are the honest half of the recommendation; hiding them would make the
                  engine a salesperson. */}
              {caveats.length > 0 && (
                <ul className="space-y-0.5">
                  {caveats.map((caveat) => (
                    <li
                      key={caveat}
                      className="flex items-start gap-1.5 text-[11px] text-[#B45309]"
                    >
                      <TriangleAlert className="w-3 h-3 shrink-0 mt-0.5" aria-hidden />
                      <span className="leading-snug">{caveat}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onSelect(model)}
          className={cn(
            'shrink-0 h-8 px-2.5 font-mono-code text-[10px] font-bold border shadow-[2px_2px_0px_#18181B] cursor-pointer transition-colors',
            isSelected
              ? 'bg-[#BE185D] border-[#18181B] text-white'
              : 'bg-white border-[#18181B] text-[#18181B] hover:bg-[#FDF2F8]'
          )}
        >
          {isSelected ? 'In use' : 'Use'}
        </button>
      </div>
    </li>
  );
};

export const ModelRecommendationPanel: React.FC<{
  /** Everything the engine needs to judge the bank. */
  request: Omit<RecommendationRequest, 'catalog' | 'priority'>;
  catalog: ModelPricingInfo[];
  /** The model currently selected in the picker. */
  selectedModelId: string;
  onSelect: (model: ModelPricingInfo) => void;
}> = ({ request, catalog, selectedModelId, onSelect }) => {
  const [priority, setPriority] = useState<Priority>('balanced');

  // Re-ranking is pure and cheap, but memoised so typing in the title field does not re-sort on
  // every keystroke of an unrelated field.
  const result: RecommendationResult = useMemo(
    () => recommendModels({ ...request, catalog, priority }),
    [request, catalog, priority]
  );

  const hasSubject = result.family !== 'general';

  return (
    <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white">
      <div className="px-3 py-2 bg-[#F4F4F6] border-b border-[#18181B] flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono-code text-[11px] font-bold text-[#18181B]">
          <Sparkles className="w-3.5 h-3.5 text-[#BE185D]" aria-hidden />
          RECOMMENDED FOR THIS BANK
        </span>
        <div className="flex items-center gap-1">
          {(['quality', 'balanced', 'cheapest'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPriority(p)}
              title={PRIORITY_LABEL[p].hint}
              aria-pressed={priority === p}
              className={cn(
                'px-2 py-0.5 font-mono-code text-[10px] font-bold border cursor-pointer transition-colors',
                priority === p
                  ? 'bg-[#18181B] border-[#18181B] text-white'
                  : 'bg-white border-[#D4D4D8] text-[#3F3F46] hover:border-[#18181B]'
              )}
            >
              {PRIORITY_LABEL[p].label}
            </button>
          ))}
        </div>
      </div>

      {/* What we think the subject is. Shown so a wrong guess is visible and correctable, rather
          than silently skewing every recommendation. */}
      <div className="px-3 py-2 border-b border-[#D4D4D8]">
        <p className="text-[11px] text-[#3F3F46] leading-snug">
          {hasSubject ? (
            <>
              Treating this as{' '}
              <strong className="text-[#18181B]">{result.familyLabel}</strong> —{' '}
              {result.demand}.{' '}
              <span className="text-[#71717A]">{result.familyEvidence}.</span>
            </>
          ) : (
            <>
              Subject not detected yet. Add a course code or title and the recommendations will
              specialise.
            </>
          )}
        </p>
        {result.constraints.length > 0 && (
          <ul className="mt-1 space-y-0.5">
            {result.constraints.map((c) => (
              <li key={c} className="text-[10px] text-[#52525B] leading-snug">
                {c}
              </li>
            ))}
          </ul>
        )}
      </div>

      {result.recommendations.length === 0 ? (
        <p className="px-3 py-3 text-[11px] text-[#71717A]">
          No recommendation available. Pick a model manually below.
        </p>
      ) : (
        <ul className="p-2 space-y-1.5">
          {result.recommendations.map((rec) => (
            <RecommendationRow
              key={rec.model.id}
              recommendation={rec}
              isSelected={rec.model.id === selectedModelId}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </div>
  );
};

/** Exported for tests: the same estimate the panel displays. */
export { estimateCompileCost };
