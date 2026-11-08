import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Info,
  Search,
  Sparkles,
  Eye,
  Coins,
  Layers,
  X
} from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useDismissableLayer } from '../../hooks/useUIPrimitives';
import { cn } from '../../lib/utils';
import { Button } from './Button';
import { DropdownPanel } from './DropdownPanel';
import {
  MODEL_CATALOG,
  fetchOpenRouterModelCatalog,
  formatPrice,
  isFreeModel,
  normalizeOpenRouterModelId,
  resolveModelInfo,
  type ModelPricingInfo
} from '../../lib/aiPricing';
import {
  recommendModels,
  type RecommendationRequest,
  type RecommendationResult
} from '../../lib/modelRecommender';
import { ModelRecommendationList, type RecommendationPriority } from '../ModelRecommendationPanel';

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
  /**
   * Compact-only: hide the model name and show just the layered icon.
   *
   * Off by default, because a bare icon makes the student guess which model is answering — the
   * composer shows the selected model's name so the choice is visible without opening the panel.
   */
  iconOnly?: boolean;
  /** Extra classes for the picker's wrapper, e.g. to let it grow inside a flex row. */
  className?: string;
  /**
   * Rendered at the bottom of the open panel. Lets the composer keep its spend-cap controls inside
   * the model settings surface instead of spending a second chip on the input bar.
   */
  panelFooter?: React.ReactNode;
}

export type ModelPickerBorderColor =
  'graphite' | 'magenta' | 'hairline' | 'emerald' | 'crimson' | 'amber';

/** Written as complete class names so Tailwind's scanner can see (and emit) every one. */
const BORDER_CLASS: Record<ModelPickerBorderColor, string> = {
  graphite: 'border-ink',
  magenta: 'border-magenta',
  hairline: 'border-hairline',
  emerald: 'border-emerald',
  crimson: 'border-crimson',
  amber: 'border-amber'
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
    vision: 'border-hairline bg-white text-muted',
    context: 'border-hairline bg-white text-muted',
    cost: 'border-hairline bg-booklet text-pencil',
    free: 'border-emerald/40 bg-emerald-tint text-emerald'
  };

  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 font-mono-code text-caption font-bold px-1.5 py-0.5 border shrink-0 ${classes[tone]}`}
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
const ModelCapabilities: React.FC<{ model: ModelPricingInfo; dense?: boolean }> = ({ model }) => {
  const isFree = isFreeModel(model);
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
            isFree ? 'Free' : `${formatPrice(model.inputPer1M)} / ${formatPrice(model.outputPer1M)}`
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
  recommendation,
  iconOnly = false,
  panelFooter,
  className
}) => {
  const compact = variant === 'compact';
  const idBase = useId();
  const panelId = `${idBase}-panel`;
  const freeNoticeId = `${idBase}-free-notice`;
  const customIdInputId = `${idBase}-custom-id`;
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<ModelPricingInfo[]>(MODEL_CATALOG);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<
    'recommended' | 'vision' | 'google' | 'deepseek' | 'openai' | 'free' | 'all' | 'custom'
  >('recommended');
  const [customId, setCustomId] = useState(value);
  const [priority, setPriority] = useState<RecommendationPriority>('balanced');
  const [freeNoticeOpen, setFreeNoticeOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  /**
   * Horizontal nudge, in px, that keeps the open panel inside the viewport.
   *
   * The compact trigger sits in a wrapping composer row, so on a phone it can end up on either
   * side of the bar. A fixed `left`/`right` anchor therefore clips the panel off-screen on one of
   * the two layouts — measured at 390px the 340px panel started at x = -132. Measuring the trigger
   * on open and clamping is the only anchor that holds at every width.
   */
  const [panelShift, setPanelShift] = useState(0);

  // Ranked from the same catalog the list uses. Memoised on the request's fields so a keystroke in
  // an unrelated field does not re-sort the catalog.
  const recommendationKey = recommendation ? JSON.stringify(recommendation) : '';
  const recommendationResult: RecommendationResult | null = useMemo(
    () => (recommendation ? recommendModels({ ...recommendation, catalog, priority }) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [recommendationKey, catalog, priority]
  );
  const recommendedIds = useMemo(
    () => new Set(recommendationResult?.recommendations.map((r) => r.model.id) ?? []),
    [recommendationResult]
  );

  // Callers pass inline callbacks, so `onChange` is new on every parent render. It used to sit in
  // this effect's dependencies, which started another catalog download on each keystroke in
  // the studio. The catalog now loads once per mount (and the request itself is shared).
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });

  const [catalogLoaded, setCatalogLoaded] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetchOpenRouterModelCatalog().then((models) => {
      if (cancelled) return;
      setCatalog(models);
      setCatalogLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Still on the bundled list (offline, or the download failed): try again when the list is
  // opened. A failure within the last minute is answered from memory, without a request.
  useEffect(() => {
    if (!open || catalog !== MODEL_CATALOG) return;
    let cancelled = false;
    fetchOpenRouterModelCatalog().then((models) => {
      if (!cancelled && models !== MODEL_CATALOG) setCatalog(models);
    });
    return () => {
      cancelled = true;
    };
  }, [open, catalog]);

  // Legacy ids ("gpt-4o", "google/gemini-2.0-flash") are rewritten to their live slug, handing
  // the parent the loaded catalog (never the bundled fallback over a live one it already has).
  useEffect(() => {
    if (!catalogLoaded) return;
    const normalized = normalizeOpenRouterModelId(value);
    if (normalized !== value) {
      onChangeRef.current(normalized, catalog);
    }
  }, [value, catalog, catalogLoaded]);

  useEffect(() => {
    const normalized = normalizeOpenRouterModelId(value);
    setCustomId(normalized);
  }, [value]);

  const closePicker = useCallback(() => {
    setOpen(false);
    setFreeNoticeOpen(false);
  }, []);

  /**
   * Place the panel where it fits, measured from the trigger rather than guessed from an anchor.
   * Runs before paint so the panel never flashes at its clamped-off position.
   */
  useLayoutEffect(() => {
    if (!open || !compact) {
      setPanelShift(0);
      return;
    }
    const measure = () => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const margin = 8;
      const width = Math.min(340, window.innerWidth - margin * 2);
      // Prefer growing leftwards from the trigger's right edge; if that runs off the left of the
      // viewport, slide it back in.
      let left = rect.right - width;
      if (left < margin) left = margin;
      if (left + width > window.innerWidth - margin) {
        left = window.innerWidth - margin - width;
      }
      setPanelShift(Math.round(left - rect.left));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [open, compact]);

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
        if (tab === 'free') return isFreeModel(m);
        if (tab === 'google')
          return m.provider.toLowerCase().includes('google') || m.id.startsWith('google/');
        if (tab === 'deepseek')
          return m.provider.toLowerCase().includes('deepseek') || m.id.startsWith('deepseek/');
        if (tab === 'openai')
          return m.provider.toLowerCase().includes('openai') || m.id.startsWith('openai/');
        return true;
      })
      .slice(0, 300);
  }, [catalog, search, tab, recommendedIds]);

  return (
    <div ref={containerRef} className={cn('relative', className)}>
      {compact ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-label={`Model settings: ${selectedModel.name}. Change model.`}
          title={`Model settings — ${selectedModel.name}`}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            'h-11 sm:h-7 px-2.5 bg-white hover:bg-magenta-tint border shadow-tack press-tack inline-flex items-center gap-1.5 cursor-pointer text-left text-ink',
            iconOnly ? 'w-11 sm:w-7 justify-center px-0' : 'w-full sm:w-auto sm:max-w-[220px]',
            // Border colour is chosen, not layered: emitting `border-transparent` alongside a
            // real colour loses at CSS order, because Tailwind decides utility order internally.
            bordered ? BORDER_CLASS[borderColor] : 'border-ink',
            open && 'bg-magenta-tint'
          )}
        >
          {iconOnly ? (
            <Layers className="w-3.5 h-3.5 text-magenta shrink-0" />
          ) : (
            <span className="min-w-0 flex-1 sm:flex-none font-mono-code text-caption font-bold text-ink truncate">
              {selectedModel.name}
            </span>
          )}
          {!iconOnly && (
            <ChevronDown
              className={`w-3 h-3 text-ink shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
            />
          )}
        </button>
      ) : (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          onClick={() => setOpen((v) => !v)}
          className={cn(
            'w-full px-3.5 py-2.5 bg-white border shadow-tack hover:bg-magenta-tint text-left flex items-center justify-between gap-2 cursor-pointer transition-colors text-ink',
            bordered ? BORDER_CLASS[borderColor] : 'border-ink hover:border-ink'
          )}
        >
          <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-ink truncate">{selectedModel.name}</span>
            <ModelCapabilities model={selectedModel} />
          </div>
          <ChevronDown
            className={`w-4 h-4 text-ink shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </button>
      )}

      <DropdownPanel
        id={panelId}
        open={open}
        /**
         * Anchored left, but nudged by a measured offset: the compact trigger lives in a wrapping
         * composer row, so it can sit on either side of the bar. A fixed left/right anchor clipped
         * the 340px panel off-screen at 390px (measured x = -132).
         */
        align="left"
        style={panelShift ? { left: panelShift } : undefined}
        className={cn(
          // The panel is height-capped and scrolls *inside* itself. Previously the recommended
          // section rendered outside the ScrollArea, so a long list grew past the composer and off
          // the bottom of the window.
          'z-50 flex flex-col max-h-[min(65dvh,30rem)] overflow-hidden',
          compact ? 'w-[min(340px,calc(100vw-2rem))]' : 'right-0',
          placement === 'up' ? 'bottom-full mb-1.5 mt-0' : 'mt-1.5'
        )}
      >
        {/* Search & Filter Tabs — fixed, so filtering never scrolls out of reach. */}
        <div className="shrink-0 p-2 bg-booklet border-b border-hairline space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span
              className="font-mono-code text-caption font-bold text-pencil uppercase tracking-wider truncate"
              title={selectedModel.name}
            >
              {selectedModel.name}
            </span>
            <span className="font-mono-code text-caption text-muted shrink-0">
              {catalog.length} models
            </span>
          </div>
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 text-muted absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden
            />
            {/* 16px on phones: iOS zooms the page into any smaller input. */}
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search real-time OpenRouter catalog (${catalog.length} live models)...`}
              aria-label="Search models"
              className="w-full pl-8 pr-3 py-1.5 bg-white border border-ink text-base sm:text-xs text-ink"
            />
          </div>

          <div
            role="group"
            aria-label="Filter models"
            className="flex flex-wrap items-center gap-1.5 font-mono-code text-xs"
          >
            {(
              [
                { id: 'recommended', label: recommendation ? 'Recommended' : 'Popular' },
                // Placed early: a student who wants to paste a screenshot is looking for this.
                { id: 'vision', label: 'Vision' },
                // { id: 'google', label: 'Google / Gemini' },
                // { id: 'deepseek', label: 'DeepSeek' },
                // { id: 'openai', label: 'OpenAI' },
                { id: 'free', label: 'Free ($0.00)' },
                { id: 'all', label: `All (${catalog.length})` },
                { id: 'custom', label: 'Custom' }
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={tab === t.id && !search}
                onClick={() => {
                  setTab(t.id);
                  setSearch('');
                  setFreeNoticeOpen(false);
                }}
                className={`min-h-11 sm:min-h-6 px-2 py-0.5 border font-bold cursor-pointer text-xs ${
                  tab === t.id && !search
                    ? 'bg-ink border-ink text-white'
                    : 'bg-white border-hairline text-pencil hover:border-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'free' && !search && (
            // Opened by tapping the info button only. It also opened on mouseenter, so on a
            // phone a tap fired mouseenter (open) and then click (toggle closed): the details
            // could not be read there.
            <div className="relative p-1.5 px-2 bg-panel border border-hairline text-xs text-pencil flex items-center justify-between gap-1.5 select-none">
              <div className="flex items-center gap-1.5 min-w-0">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 text-magenta" aria-hidden />
                <span className="min-w-0 break-words font-sans text-xs">
                  <strong className="text-ink">Free Tier:</strong> 20 req/min · 50 req/day limit
                </span>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setFreeNoticeOpen((v) => !v);
                }}
                className="inline-flex items-center justify-center min-h-6 min-w-6 text-muted hover:text-magenta focus:text-magenta cursor-pointer shrink-0"
                aria-label="Free Tier details"
                aria-expanded={freeNoticeOpen}
                aria-controls={freeNoticeId}
                title="View rate limit details"
              >
                <Info className="w-3.5 h-3.5" aria-hidden />
              </button>

              {freeNoticeOpen && (
                <div
                  id={freeNoticeId}
                  className="absolute left-0 right-0 top-full mt-1 z-40 bg-white border-2 border-ink shadow-lift p-3 space-y-2 text-xs text-ink pointer-events-auto"
                >
                  <div className="flex items-center justify-between pb-1 border-b border-hairline font-bold font-mono-code text-caption text-ink uppercase tracking-wider">
                    <span className="inline-flex items-center gap-1">
                      <AlertCircle className="w-3 h-3 text-magenta" aria-hidden />
                      Free Tier Policy & Limits
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setFreeNoticeOpen(false);
                      }}
                      className="inline-flex items-center justify-center min-h-6 min-w-6 text-muted hover:text-ink cursor-pointer"
                      aria-label="Close details"
                    >
                      {/* Icon, not the ✕ glyph: the self-hosted fonts have no ✕ and it rendered
                          as a missing-glyph box wherever no system font covered it. */}
                      <X className="w-3.5 h-3.5" aria-hidden />
                    </button>
                  </div>
                  <p className="leading-relaxed text-pencil text-xs">
                    OpenRouter allows <strong>20 requests/minute</strong> and{' '}
                    <strong>50 requests/day</strong> (1,000/day after $10 lifetime credits); failed
                    requests count too.
                  </p>
                  <p className="leading-relaxed text-pencil text-xs">
                    Upstream providers may also return temporary 429s, and a free model can be
                    withdrawn without notice.
                  </p>
                  <div className="pt-1.5 border-t border-hairline text-xs text-muted">
                    💡 <em>Tip:</em> For guaranteed 100-question compilation without rate limits, a
                    paid model such as <strong className="text-ink">DeepSeek V4.1 Flash</strong>{' '}
                    costs a few cents.
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {tab === 'custom' && !search ? (
          <ScrollArea className="flex-1 min-h-0">
            <div className="p-4 space-y-3 bg-white">
              <label htmlFor={customIdInputId} className="block text-sm font-bold text-ink mb-2">
                Enter any OpenRouter Model ID (`provider/model-name`)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id={customIdInputId}
                  type="text"
                  value={customId}
                  onChange={(e) => setCustomId(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && customId.trim()) {
                      e.preventDefault();
                      onChange(normalizeOpenRouterModelId(customId.trim()), catalog);
                      setOpen(false);
                    }
                  }}
                  placeholder="e.g. google/gemini-2.5-flash or anthropic/claude-3.7-sonnet"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="flex-1 min-w-0 px-3 py-2 bg-white border border-ink font-mono-code text-base sm:text-xs font-bold text-ink [overflow-wrap:anywhere]"
                />
                <Button
                  variant="primary"
                  size="md"
                  disabled={!customId.trim()}
                  onClick={() => {
                    const trimmed = customId.trim();
                    if (trimmed) {
                      const normalized = normalizeOpenRouterModelId(trimmed);
                      onChange(normalized, catalog);
                      setOpen(false);
                    }
                  }}
                  className="min-h-11 sm:min-h-0"
                >
                  Use
                </Button>
              </div>
              <p className="text-xs text-muted">
                Supports any live model slug from{' '}
                <a
                  href="https://openrouter.ai/models"
                  target="_blank"
                  rel="noreferrer"
                  className="text-magenta underline underline-offset-2"
                >
                  openrouter.ai/models
                </a>
                .
              </p>
            </div>
          </ScrollArea>
        ) : (
          /* One scroll container for the whole list: recommendations sit *inside* it, so a long
             recommended section scrolls with the rest instead of pushing the panel past the
             viewport. */
          <ScrollArea className="flex-1 min-h-0">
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
            {recommendationResult &&
              tab === 'recommended' &&
              !search &&
              filteredModels.length > 0 && (
                <div className="px-3.5 py-1.5 bg-booklet border-b border-hairline font-mono-code text-caption font-bold text-muted">
                  OTHER POPULAR MODELS
                </div>
              )}
            {/* A plain list of buttons: a role="listbox" whose options hold buttons is invalid
                ARIA, and the list never had listbox arrow-key handling. */}
            <ul aria-label="Models" className="divide-y divide-hairline">
              {filteredModels.map((opt) => {
                const isSelected = opt.id === value;
                return (
                  <li key={opt.id}>
                    <button
                      type="button"
                      aria-current={isSelected ? 'true' : undefined}
                      onClick={() => {
                        onChange(opt.id, catalog);
                        setOpen(false);
                      }}
                      className={`w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                        isSelected ? 'bg-magenta-tint' : 'hover:bg-booklet'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`text-xs sm:text-sm ${
                              isSelected ? 'font-bold text-magenta' : 'font-semibold text-ink'
                            }`}
                          >
                            {opt.name}
                          </span>
                          <ModelCapabilities model={opt} dense />
                        </div>
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-magenta shrink-0 mt-0.5" />}
                    </button>
                  </li>
                );
              })}

              {search.trim() &&
                !filteredModels.some((m) => m.id.toLowerCase() === search.trim().toLowerCase()) && (
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        const normalized = normalizeOpenRouterModelId(search.trim());
                        onChange(normalized, catalog);
                        setOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2.5 bg-magenta-tint hover:bg-magenta-tint-deep flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 text-xs font-bold text-magenta">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Use model ID: "{search.trim()}"</span>
                      </div>
                      <span className="font-mono-code text-caption px-1.5 py-0.5 bg-white border border-magenta text-magenta">
                        CUSTOM
                      </span>
                    </button>
                  </li>
                )}
            </ul>
          </ScrollArea>
        )}

        {panelFooter && (
          <div className="shrink-0 border-t-2 border-ink bg-booklet">{panelFooter}</div>
        )}
      </DropdownPanel>
    </div>
  );
};
