import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, Sparkles } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  MODEL_CATALOG,
  fetchOpenRouterModelCatalog,
  resolveModelInfo,
  type ModelPricingInfo
} from '../../lib/aiPricing';

interface ModelPickerProps {
  value: string;
  onChange: (modelId: string, catalog: ModelPricingInfo[]) => void;
}

export const ModelPicker: React.FC<ModelPickerProps> = ({ value, onChange }) => {
  const [open, setOpen] = useState(false);
  const [catalog, setCatalog] = useState<ModelPricingInfo[]>(MODEL_CATALOG);
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<'recommended' | 'free' | 'all' | 'custom'>('recommended');
  const [customId, setCustomId] = useState(value);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchOpenRouterModelCatalog().then((models) => {
      setCatalog(models);
    });
  }, []);

  useEffect(() => {
    setCustomId(value);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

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
        if (tab === 'recommended') return Boolean(m.recommended);
        if (tab === 'free') return m.inputPer1M === 0 && m.outputPer1M === 0;
        return true;
      })
      .slice(0, 80);
  }, [catalog, search, tab]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3.5 py-2.5 bg-white border border-[#18181B] hover:bg-[#FDF2F8] text-left flex items-center justify-between gap-2 cursor-pointer transition-colors"
      >
        <div className="min-w-0 flex-1 flex flex-wrap items-center gap-2">
          <span className="text-sm font-bold text-[#18181B] truncate">
            {selectedModel.name}
          </span>
          <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-[#F4F4F6] border border-[#D4D4D8] text-[#52525B] truncate max-w-[200px]">
            {selectedModel.id}
          </span>
          <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-[#E4E4E7] border border-[#D4D4D8] text-[#18181B] font-bold shrink-0">
            {selectedModel.costTier}
          </span>
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#18181B] shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute z-50 left-0 right-0 mt-1 bg-white border-2 border-[#18181B]">
          {/* Search & Filter Tabs */}
          <div className="p-2.5 bg-[#F4F4F6] border-b border-[#D4D4D8] space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#52525B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Search ${catalog.length} OpenRouter models (e.g. gemini, deepseek, claude, gpt, llama, free)...`}
                className="w-full pl-8 pr-3 py-1.5 bg-white border border-[#18181B] text-xs text-[#18181B]"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 font-mono-code text-[11px]">
              {(
                [
                  { id: 'recommended', label: 'Popular' },
                  { id: 'free', label: 'Free ($0.00)' },
                  { id: 'all', label: `All (${catalog.length})` },
                  { id: 'custom', label: 'Custom Model ID' }
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setTab(t.id);
                    setSearch('');
                  }}
                  className={`px-2.5 py-1 border font-bold cursor-pointer ${
                    tab === t.id && !search
                      ? 'bg-[#18181B] border-[#18181B] text-white'
                      : 'bg-white border-[#D4D4D8] text-[#3F3F46] hover:border-[#18181B]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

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
                  placeholder="e.g. anthropic/claude-3.7-sonnet or google/gemini-2.5-pro-preview"
                  className="flex-1 px-3 py-2 bg-white border border-[#18181B] font-mono-code text-xs font-bold text-[#18181B]"
                />
                <button
                  type="button"
                  onClick={() => {
                    const trimmed = customId.trim();
                    if (trimmed) {
                      onChange(trimmed, catalog);
                      setOpen(false);
                    }
                  }}
                  className="px-4 py-2 bg-[#BE185D] hover:bg-[#9D174D] text-white font-mono-code text-xs font-bold cursor-pointer"
                >
                  Use Model
                </button>
              </div>
              <p className="text-[11px] text-[#52525B]">
                Supports any model slug available on OpenRouter.ai.
              </p>
            </div>
          ) : (
            <ScrollArea className="max-h-64">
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
                      className={`w-full text-left px-3.5 py-2.5 flex items-start justify-between gap-2 cursor-pointer transition-colors ${
                        isSelected ? 'bg-[#FDF2F8]' : 'hover:bg-[#F4F4F6]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`text-xs sm:text-sm ${
                              isSelected
                                ? 'font-bold text-[#BE185D]'
                                : 'font-semibold text-[#18181B]'
                            }`}
                          >
                            {opt.name}
                          </span>
                          <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-[#E4E4E7] border border-[#D4D4D8] text-[#18181B] font-bold">
                            {opt.costTier}
                          </span>
                          {opt.supportsVision && (
                            <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-[#FFFBEB] border border-[#B45309]/40 text-[#B45309]">
                              VISION
                            </span>
                          )}
                        </div>
                        <div className="font-mono-code text-[11px] text-[#52525B] mt-0.5 truncate">
                          {opt.id}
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
                        onChange(search.trim(), catalog);
                        setOpen(false);
                      }}
                      className="w-full text-left px-3.5 py-2.5 bg-[#FDF2F8] hover:bg-[#FCE7F3] flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="flex items-center gap-2 text-xs font-bold text-[#BE185D]">
                        <Sparkles className="w-3.5 h-3.5" />
                        <span>Use custom model ID: "{search.trim()}"</span>
                      </div>
                      <span className="font-mono-code text-[10px] px-1.5 py-0.5 bg-white border border-[#BE185D] text-[#BE185D]">
                        CUSTOM
                      </span>
                    </button>
                  </li>
                )}
              </ul>
            </ScrollArea>
          )}
        </div>
      )}
    </div>
  );
};
