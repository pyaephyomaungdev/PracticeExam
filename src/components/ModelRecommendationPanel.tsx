import React, { useState } from 'react';
import { Check, ChevronDown, Coins, Eye, Layers, TriangleAlert } from 'lucide-react';
import { cn } from '../lib/utils';
import { formatPrice, type ModelPricingInfo } from '../lib/aiPricing';
import type { ModelRecommendation, RecommendationResult } from '../lib/modelRecommender';

export type RecommendationPriority = Priority;

/**
 * "Which model should I use for this bank?" — rendered as the top section of the model list.
 *
 * It is not a separate panel: `ModelPicker` embeds this list, so a recommendation and the rest of
 * the catalog are one choice with one price format. The engine does the reasoning; this component
 * makes the answer trustworthy enough to act on — why a model was picked, what the subject looks
 * like (so a wrong guess can be seen), and the cost before the student commits.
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
  const isFree = model.inputPer1M === 0 && model.outputPer1M === 0;

  return (
    <li
      className={cn(
        'border',
        isSelected ? 'border-magenta bg-magenta-tint' : 'border-hairline bg-white'
      )}
    >
      <div className="p-2.5 space-y-1.5">
        {/* Name row owns the full width; "Use" rides at its right edge. Previously the button sat
            outside this column, so a long model name squeezed it and the label clipped. */}
        <div className="flex items-start gap-1.5">
          {/* A 44 px target on phones (24 px on desktop); the negative margin keeps the row
              as compact as before. */}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-label={`Why ${model.name}?`}
            className="min-w-11 min-h-11 -m-2.5 sm:m-0 sm:min-w-6 sm:min-h-6 sm:-mt-0.5 inline-flex items-center justify-center text-muted hover:text-ink cursor-pointer shrink-0"
          >
            <ChevronDown
              className={cn('w-3.5 h-3.5 transition-transform', expanded && 'rotate-180')}
            />
          </button>
          <span
            className={cn(
              'min-w-0 flex-1 text-sm break-words leading-snug',
              isTopPick ? 'font-bold text-ink' : 'font-semibold text-ink'
            )}
          >
            {model.name}
          </span>
          <button
            type="button"
            onClick={() => onSelect(model)}
            className={cn(
              'shrink-0 h-6 px-2 font-mono-code text-caption font-bold border shadow-tack cursor-pointer transition-colors',
              isSelected
                ? 'bg-magenta border-ink text-white'
                : 'bg-white border-ink text-ink hover:bg-magenta-tint'
            )}
          >
            {isSelected ? 'In use' : 'Use'}
          </button>
        </div>

        {isTopPick && (
          <span className="inline-block font-mono-code text-caption font-bold px-1.5 py-0.5 bg-magenta text-white">
            BEST FOR THIS BANK
          </span>
        )}

        {/* Money gets its own row, capability its own — at 340px a single mixed row wrapped into
            three ragged lines and read as broken text. Equal-height chips keep one baseline. */}
        <div className="flex flex-wrap items-center gap-1">
          <span
            className={cn(
              'inline-flex h-[18px] items-center gap-1 px-1.5 font-mono-code text-caption font-bold leading-none border shrink-0',
              // Ink, not emerald: emerald is reserved for graded answers.
              isFree ? 'border-ink bg-booklet text-ink' : 'border-hairline bg-booklet text-pencil'
            )}
            title={
              isFree
                ? 'Free — no charge per token'
                : `Price per 1M tokens — in ${formatPrice(model.inputPer1M)}, out ${formatPrice(model.outputPer1M)}`
            }
          >
            <Coins className="w-3 h-3 shrink-0" aria-hidden />
            <span className="tabular-nums">
              {isFree
                ? 'Free'
                : `${formatPrice(model.inputPer1M)} in / ${formatPrice(model.outputPer1M)} out`}
            </span>
          </span>
          <span
            className="font-mono-code text-caption text-muted whitespace-nowrap"
            title="Estimated cost to compile a 60-question bank with this model"
          >
            {isFree ? '~$0 for 60 Qs' : `~$${estimatedCostUsd.toFixed(3)} for 60 Qs`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {model.contextLength ? (
            <span
              className="inline-flex h-[18px] items-center gap-1 px-1.5 font-mono-code text-caption font-bold leading-none border border-hairline bg-white text-muted shrink-0"
              title={`Context window: ${model.contextLength.toLocaleString()} tokens`}
            >
              <Layers className="w-3 h-3 shrink-0" aria-hidden />
              {model.contextLength >= 1_000_000
                ? `${(model.contextLength / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
                : `${Math.round(model.contextLength / 1000)}k`}
            </span>
          ) : null}
          {model.supportsVision && (
            <span
              // Neutral: a capability is not an attention state, so it is not amber.
              className="inline-flex h-[18px] items-center gap-1 px-1.5 font-mono-code text-caption font-bold leading-none border border-hairline bg-white text-pencil shrink-0"
              title="Can read images you paste or attach"
            >
              <Eye className="w-3 h-3 shrink-0" aria-hidden />
              Vision
            </span>
          )}
          <span className="font-mono-code text-caption text-muted whitespace-nowrap">
            {score}% fit
          </span>
        </div>

        {expanded && (
          <div className="space-y-1">
            <ul className="space-y-0.5">
              {reasons.map((reason) => (
                <li key={reason} className="flex items-start gap-1.5 text-xs text-pencil">
                  <Check className="w-3 h-3 text-ink shrink-0 mt-0.5" aria-hidden />
                  <span className="leading-snug">{reason}</span>
                </li>
              ))}
            </ul>
            {/* The caveats are the honest half of the recommendation; hiding them would make the
                engine a salesperson. */}
            {caveats.length > 0 && (
              <ul className="space-y-0.5">
                {caveats.map((caveat) => (
                  <li key={caveat} className="flex items-start gap-1.5 text-xs text-pencil">
                    <TriangleAlert className="w-3 h-3 shrink-0 mt-0.5" aria-hidden />
                    <span className="leading-snug">{caveat}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </li>
  );
};

/**
 * The recommended models for one bank, as a list section with a priority switch and the detected
 * subject. Presentational: `ModelPicker` owns the ranking and the priority state.
 */
export const ModelRecommendationList: React.FC<{
  result: RecommendationResult;
  priority: Priority;
  onPriorityChange: (priority: Priority) => void;
  /** The model currently selected in the picker. */
  selectedModelId: string;
  onSelect: (model: ModelPricingInfo) => void;
}> = ({ result, priority, onPriorityChange, selectedModelId, onSelect }) => {
  const hasSubject = result.family !== 'general';

  return (
    <div>
      <div className="px-3 py-2 bg-booklet border-b border-hairline space-y-1.5">
        <span className="inline-flex items-center gap-1.5 font-mono-code text-xs font-bold text-ink">
          RECOMMENDED FOR THIS BANK
        </span>
        {/* One equal-width segment per priority. As a wrapping flex row, "Best quality" broke
            across two lines and stood taller than its neighbours, so the row read as misaligned.
            Equal grid tracks plus `whitespace-nowrap` keeps all three on one baseline. */}
        <div className="grid grid-cols-3 gap-1" role="group" aria-label="Recommendation priority">
          {(['quality', 'balanced', 'cheapest'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => onPriorityChange(p)}
              title={PRIORITY_LABEL[p].hint}
              aria-pressed={priority === p}
              className={cn(
                'h-6 px-1.5 font-mono-code text-caption font-bold border whitespace-nowrap cursor-pointer transition-colors',
                priority === p
                  ? 'bg-ink border-ink text-white'
                  : 'bg-white border-hairline text-pencil hover:border-ink'
              )}
            >
              {PRIORITY_LABEL[p].label}
            </button>
          ))}
        </div>
      </div>

      {/* What we think the subject is. Shown so a wrong guess is visible and correctable, rather
          than silently skewing every recommendation. */}
      <div className="px-3 py-2 border-b border-hairline">
        <p className="text-xs text-pencil leading-snug">
          {hasSubject ? (
            <>
              Treating this as <strong className="text-ink">{result.familyLabel}</strong> —{' '}
              {result.demand}. <span className="text-muted">{result.familyEvidence}.</span>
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
              <li key={c} className="text-caption text-muted leading-snug">
                {c}
              </li>
            ))}
          </ul>
        )}
      </div>

      {result.recommendations.length === 0 ? (
        <p className="px-3 py-3 text-xs text-muted">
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
