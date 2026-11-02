import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Search,
  Sparkles,
  Eye,
  Coins,
  Layers
} from 'lucide-react';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import { useDismissableLayer } from '../../hooks/useUIPrimitives';
import { cn } from '../../lib/utils';
import { DropdownPanel } from './DropdownPanel';
import {
  MODEL_CATALOG,
  fetchOpenRouterModelCatalog,
  formatPrice,
  normalizeOpenRouterModelId,
  resolveModelInfo,
  type ModelPricingInfo
} from '../../lib/aiPricing';
import {
  recommendModels,
  type RecommendationRequest,
  type RecommendationResult
} from '../../lib/modelRecommender';
import {
  ModelRecommendationList,
  type RecommendationPriority
} from '../ModelRecommendationPanel';

/** Same price formatting as the rest of the app; re-exported so existing imports keep working. */
export { formatPrice };

interface ModelPickerProps {
  value: string;
  onChange: (modelId: string, catalog: ModelPricingInfo[]) => void;
  /**
   * `full` renders the labelled card used on setup screens.
   * `compact` renders a single small pill — the treatment chat UIs used under the composer,
   * where the model is a setting, not the point of the screen.
   */
  variant?: 'full' | 'compact';
  /** Which way the dropdown opens. Use `up` when the trigger sits near the bottom of a panel. */
  placement?: 'down' | 'up';
  /**
   * Draws the boxed border. Optional so callers pick the visual weight they need.
   */
  bordered?: boolean;
  /**
   * Border colour when `bordered` is true.
   *
   * Must be one of the design-system values below. This is an allowlist rather than a free
   * string on purpose: Tailwind only generates a rule for class names it can read literally at
   * build time, so `` `border-${color}` `` would produce no CSS at all and the border would fall
   * back to `currentColor` (the text colour). Each permitted colour is written out in full below.
   */
  borderColor?: ModelPickerBorderColor;
  /**
   * When set, the model list opens with the recommended models for this bank at the top. The
   * recommendations are ranked from the same live catalog as the rest of the list, so picking one
   * and picking a model further down are the same action.
   */
  recommendation?: Omit<RecommendationRequest, 'catalog' | 'priority'>;
}

export type ModelPickerBorderColor =
  | 'graphite'
  | 'magenta'
  | 'hairline'
  | 'emerald'
  | 'crimson'
  | 'amber';

/** Written as complete class names so Tailwind's scanner can see (and emit) every one. */
const BORDER_CLASS: Record<ModelPickerBorderColor, string> = {
  graphite: 'border-[#18181B]',
  magenta: 'border-[#BE185D]',
  hairline: 'border-[#D4D4D8]',
  emerald: 'border-[#15803D]',
  crimson: 'border-[#B91C1C]',
  amber: 'border-[#B45309]'
};

/** Compact context window: 1_048_576 → "1M", 128_000 → "128k". */
export function formatContext(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`;
  return String(tokens);
}


/**
 * One capability badge, icon-led.
 *
 * The tooltip carries the full wording ("Vision: can read images") while the visible label stays
 * two characters wide, so a row of four badges still leaves room for the model name — which is
 * what the student is actually scanning for. Icon-only would be worse: these symbols are not
 * universal, so the short number stays next to the glyph.
 */
const CapabilityBadge: React.FC<{
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  title: string;
  tone: 'vision' | 'context' | 'cost' | 'free';
}> = ({ icon: Icon, label, title, tone }) => {
  const classes: Record<typeof tone, string> = {
    vision: 'border-[#B45309]/40 bg-[#FFFBEB] text-[#B45309]',
    context: 'border-[#D4D4D8] bg-white text-[#52525B]',
    cost: 'border-[#D4D4D8] bg-[#F4F4F6] text-[#3F3F46]',
    free: 'border-[#15803D]/40 bg-[#F0FDF4] text-[#15803D]'
  };

  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 font-mono-code text-[10px] font-bold px-1.5 py-0.5 border shrink-0 ${classes[tone]}`}
    >
      <Icon className="w-3 h-3" aria-hidden />
      {label}
      <span className="sr-only">{title}</span>
    </span>
  );
};

/**
 * The pricing / context / vision badges for one model.
 *
 * `dense` is used inside the dropdown list, where vertical space is scarce: the model id moves to
 * its own line instead of wrapping the badges.
 */
const ModelCapabilities: React.FC<{ model: ModelPricingInfo; dense?: boolean }> = ({
  model
}) => {
  const isFree = model.inputPer1M === 0 && model.outputPer1M === 0;
  const priceUnknown = model.priceKnown === false;

  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {model.supportsVision && (
        <CapabilityBadge
          icon={Eye}
          label="Vision"
          title="Vision: can read images you paste or attach"
          tone="vision"
        />
      )}
      {model.contextLength ? (
        <CapabilityBadge
          icon={Layers}
          label={formatContext(model.contextLength)}
          title={`Context window: ${model.contextLength.toLocaleString()} tokens`}
          tone="context"
        />
      ) : null}
      {priceUnknown ? (
        <CapabilityBadge
          icon={Coins}
          label="Price n/a"
          title="This model is not in the live OpenRouter catalog, so its price is unknown"
          tone="cost"
        />
      ) : (
        <CapabilityBadge
          icon={Coins}
          label={
            isFree
              ? 'Free'
              : `${formatPrice(model.inputPer1M)} / ${formatPrice(model.outputPer1M)}`
          }
          title={
            isFree
              ? 'Free — no charge per token'
              : `OpenRouter price per 1M tokens — in ${formatPrice(model.inputPer1M)}, out ${formatPrice(model.outputPer1M)}`
          }
          tone={isFree ? 'free' : 'cost'}
        />
      )}
    </span>
  );
};

export const ModelPicker: React.FC<ModelPickerProps> = ({
  value,
  onChange,
  variant = 'full',
  placement = 'down',
  bordered = false,
  borderColor = 'graphite',
  recommendation
}) => {
  const compact = variant === 'compact';
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<ModelPricingInfo[]>(MODEL_CATALOG);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<
    'recommended' | 'vision' | 'google' | 'deepseek' | 'openai' | 'free' | 'all' | 'custom'
  >('recommended');
  const [customId, setCustomId] = useState(value);
  const [priority, setPriority] = useState<RecommendationPriority>('balanced');
  const containerRef = useRef<HTMLDivElement>(null);

  // Ranked from the same catalog the list uses. Memoised on the request's fields so a keystroke in
  // an unrelated field does not re-sort the catalog.
  const recommendationKey = recommendation ? JSON.stringify(recommendation) : '';
  const recommendationResult: RecommendationResult | null = useMemo(
    () =>
      recommendation
        ? recommendModels({ ...recommendation, catalog, priority })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recommendationKey, catalog, priority]
  );
  const recommendedIds = useMemo(
    () => new Set(recommendationResult?.recommendations.map((r) => r.model.id) ?? []),
    [recommendationResult]
  );

  useEffect(() => {
    fetchOpenRouterModelCatalog().then((models) => {
      setCatalog(models);
      const normalized = normalizeOpenRouterModelId(value);
      if (normalized !== value) {
        onChange(normalized, models);
      }
    });
  }, [value, onChange]);

  useEffect(() => {
    const normalized = normalizeOpenRouterModelId(value);
    setCustomId(normalized);
  }, [value]);

  const closePicker = useCallback(() => {
    setOpen(false);
  }, []);

  useDismissableLayer(open, containerRef, closePicker);

  const selectedModel = resolveModelInfo(value, catalog);

  const filteredModels = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog
      .filter((m) => {
        if (q) {
          return (
            m.id.toLowerCase().includes(q) ||
            m.name.toLowerCase().includes(q) ||
            m.provider.toLowerCase().includes(q)
          );
        }
        // With a recommendation section on top, do not repeat those models in the popular list.
        if (tab === 'recommended') return Boolean(m.recommended) && !recommendedIds.has(m.id);
        if (tab === 'vision') return m.supportsVision;
        if (tab === 'free') return m.inputPer1M === 0 && m.outputPer1M === 0;
        if (tab === 'google') return m.provider.toLowerCase().includes('google') || m.id.startsWith('google/');
        if (tab === 'deepseek') return m.provider.toLowerCase().includes('deepseek') || m.id.startsWith('deepseek/');
        if (tab === 'openai') return m.provider.toLowerCase().includes('openai') || m.id.startsWith('openai/');
        return true;
      })
      .slice(0, 300);
  }, [catalog, search, tab, recommendedIds]);

  return (
    <div ref={containerRef} className="relative">
      {compact ? (
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`Tutor model: ${selectedModel.name}. Change model.`}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            'h-7 w-auto max-w-[220px] px-2.5 bg-white hover:bg-[#FDF2F8] border shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] inline-flex items-center gap-1.5 cursor-pointer transition-all text-left text-[#18181B] truncate',
            // Border colour is chosen, not layered: emitting `border-transparent` alongside a
            // real colour loses at CSS order, because Tailwind decides utility order internally.
            bordered ? BORDER_CLASS[borderColor] : 'border-[#18181B]'
          )}
        >
          <span className="font-mono-code text-[10px] font-bold text-[#18181B] truncate">
            {selectedModel.name}
          </span>
          <ChevronDown
            className={`w-3 h-3 text-[#18181B] shrink-0 transition-transform ${open ? 'rotate-180' : ''
              }`}
          />
        </button>
      ) : (
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            'w-full px-3.5 py-2.5 bg-white border shadow-[2px_2px_0px_#18181B] hover:bg-[#FDF2F8] text-left flex items-center justify-between gap-2 cursor-pointer transition-all text-[#18181B]',
            bordered ? BORDER_CLASS[borderColor] : 'border-[#18181B] hover:border-[#18181B]'
          )}
        >
          <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-[#18181B] truncate">
              {selectedModel.name}
            </span>
            <ModelCapabilities model={selectedModel} />
          </div>
          <ChevronDown
            className={`w-4 h-4 text-[#18181B] shrink-0 transition-transform ${open ? 'rotate-180' : ''
              }`}
          />
        </button>
      )}

      <DropdownPanel
        open={open}
        align="left"
        className={cn(
          'z-50',
          compact ? 'w-[min(360px,calc(100vw-2rem))]' : 'right-0',
          placement === 'up' ? 'bottom-full mb-1.5 mt-0' : 'mt-1.5'
        )}
      >
          {/* Search & Filter Tabs */}
          <div className="p-2.5 bg-[#F4F4F6] border-b border-[#D4D4D8] space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#52525B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Search real-time OpenRouter catalog (${catalog.length} live models)...`}
                className="w-full pl-8 pr-3 py-1.5 bg-white border border-[#18181B] text-xs text-[#18181B]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 font-mono-code text-[11px]">
              {(
                [
                  { id: 'recommended', label: recommendation ? 'Recommended' : 'Popular' },
                  // Placed early: a student who wants to paste a screenshot is looking for this.
                  { id: 'vision', label: 'Vision' },
                  { id: 'google', label: 'Google / Gemini' },
                  { id: 'deepseek', label: 'DeepSeek' },
                  { id: 'openai', label: 'OpenAI' },
                  { id: 'free', label: 'Free ($0.00)' },
                  { id: 'all', label: `All (${catalog.length})` },
                  { id: 'custom', label: 'Custom' }
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id);
                    setSearch('');
                  }}
                  className={`px-2 py-0.5 border font-bold cursor-pointer text-[11px] ${tab === t.id && !search
                    ? 'bg-[#18181B] border-[#18181B] text-white'
                    : 'bg-white border-[#D4D4D8] text-[#3F3F46] hover:border-[#18181B]'
                    }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {tab === 'free' && !search && (
              <div className="p-2.5 bg-[#E4E4E7] border border-[#D4D4D8] text-[11px] text-[#3F3F46] flex items-start gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 text-[#BE185D] mt-0.5" />
                <span className="leading-relaxed">
                  <strong>Free Tier Notice:</strong> OpenRouter allows 20 requests/minute and 50 requests/day (1,000/day after $10 lifetime credits); failed requests count too. Upstream providers may also return temporary 429s. For guaranteed 100-question compilation without rate limits, <strong>Google Gemini 2.5 Flash</strong> costs only ~$0.05.
                </span>
              </div>
            )}
          </div>

          {recommendationResult && tab === 'recommended' && !search && (
            <ModelRecommendationList
              result={recommendationResult}
              priority={priority}
              onPriorityChange={setPriority}
              selectedModelId={value}
              onSelect={(model) => {
                onChange(model.id, catalog);
                setOpen(false);
              }}
            />
          )}

          {tab === 'custom' && !search ? (
            <div className="p-4 space-y-3 bg-white">
              <label className="block text-xs font-bold text-[#18181B]">
                Enter any OpenRouter Model ID (`provider/model-name`)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={customId}
                  onChange={(e) => setCustomId(e.target.value)}
                  placeholder="e.g. google/gemini-2.5-flash or anthropic/claude-3.7-sonnet"
                  className="flex-1 px-3 py-2 bg-white border border-[#18181B] font-mono-code text-xs font-bold text-[#18181B]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = customId.trim();
                    if (trimmed) {
                      const normalized = normalizeOpenRouterModelId(trimmed);
                      onChange(normalized, catalog);
                      setOpen(false);
                    }
                  }}
                  className="px-4 py-2 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-mono-code text-xs font-bold cursor-pointer transition-all"
                >
                  Use
                </button>
              </div>
              <p className="text-[11px] text-[#52525B]">
                Supports any live model slug from{' '}
                <a
                  href="https://openrouter.ai/models"
                  target="_blank"
                  rel="noreferrer"
                  className="text-[#BE185D] underline underline-offset-2"
                >
                  openrouter.ai/models
                </a>
                .
              </p>
            </div>
          ) : (
            <ScrollArea className={recommendationResult ? 'max-h-80' : 'max-h-64'}>
              {recommendationResult && tab === 'recommended' && !search && filteredModels.length > 0 && (
                <div className="px-3.5 py-1.5 bg-[#F4F4F6] border-b border-[#D4D4D8] font-mono-code text-[10px] font-bold text-[#52525B]">
                  OTHER POPULAR MODELS
                </div>
              )}
              <ul
                role="listbox"
                className="divide-y divide-[#D4D4D8]"
              >
                {filteredModels.map((opt) => {
                  const isSelected = opt.id === value;
                  return (
                    <li key={opt.id} role="option" aria-selected={isSelected}>
                      <button
                        type="button"
                        onClick={() => {
                          onChange(opt.id, catalog);
                          setOpen(false);
                        }}
                        className={`w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-2 cursor-pointer transition-colors ${isSelected ? 'bg-[#FDF2F8]' : 'hover:bg-[#F4F4F6]'
                          }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`text-xs sm:text-sm ${isSelected
                                ? 'font-bold text-[#BE185D]'
                                : 'font-semibold text-[#18181B]'
                                }`}
                            >
                              {opt.name}
                            </span>
                            <ModelCapabilities model={opt} dense />
                          </div>
                        </div>
                        {isSelected && (
                          <Check className="w-4 h-4 text-[#BE185D] shrink-0 mt-0.5" />
                        )}
                      </button>
                    </li>
                  );
                })}

                {search.trim() &&
                  !filteredModels.some(
                    (m) => m.id.toLowerCase() === search.trim().toLowerCase()
                  ) && (
                    <li>
                      <button
                        type="button"
                        onClick={() => {
                          const normalized = normalizeOpenRouterModelId(search.trim());
                          onChange(normalized, catalog);
                          setOpen(false);
                        }}
                        className="w-full text-left px-3.5 py-2.5 bg-[#FDF2F8] hover:bg-[#FCE7F3] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <div className="flex items-center gap-2 text-xs font-bold text-[#BE185D]">
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Use model ID: "{search.trim()}"</span>
                        </div>
                        <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-white border border-[#BE185D] text-[#BE185D]">
                          CUSTOM
                        </span>
                      </button>
                    </li>
                  )}
              </ul>
              <ScrollBar orientation="vertical" />
            </ScrollArea>
          )}
      </DropdownPanel>
    </div>
  );
};
