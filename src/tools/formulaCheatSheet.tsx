import React, { useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type {
  FormulaSheetItem,
  InstantiatedExamItem,
  QuestionBankRecord,
  QuestionRecord
} from '../db/database';
import { sanitizeFormula } from '../lib/mathSanitize';
import {
  cleanSymbolList,
  formulaKey,
  generalizeFormula,
  meaningfulFormulaText
} from '../lib/formulaSheet';
import { scriptAttrs } from '../lib/lang';
import { MathText } from '../components/MathText';
import { ScrollArea } from '@/components/ui/scroll-area';

export const STANDARD_REFERENCE_CONSTANTS: Array<{
  symbol: string;
  name: string;
  value: string;
}> = [
  { symbol: '$g$', name: 'Standard gravity', value: '$9.81\\text{ m/s}^2$' },
  {
    symbol: '$R$',
    name: 'Universal gas constant',
    value: '$8.314\\text{ J/(mol}\\cdot\\text{K)}$'
  },
  { symbol: '$c$', name: 'Speed of light in vacuum', value: '$3.00 \\times 10^8\\text{ m/s}$' },
  { symbol: '$k_B$', name: 'Boltzmann constant', value: '$1.38 \\times 10^{-23}\\text{ J/K}$' },
  {
    symbol: '$\\varepsilon_0$',
    name: 'Vacuum permittivity',
    value: '$8.854 \\times 10^{-12}\\text{ F/m}$'
  },
  { symbol: '$\\mu_0$', name: 'Vacuum permeability', value: '$4\\pi \\times 10^{-7}\\text{ H/m}$' }
];

/**
 * Returns the Question Bank's explicit formulaSheet if available, plus a formula for each topic
 * taken from the first worked step of its questions that states a general relationship.
 *
 * Lines that are not formulas (given values, bare term lists, "N/A") are skipped, and the same
 * formula is listed once however many topics use it.
 */
export function synthesizeFormulaSheet(
  bank?: QuestionBankRecord | null,
  questionsOrItems?: Array<QuestionRecord | InstantiatedExamItem>
): FormulaSheetItem[] {
  const result: FormulaSheetItem[] = [];
  const seenNames = new Set<string>();
  const seenFormulas = new Set<string>();

  for (const stored of bank?.formulaSheet ?? []) {
    if (!stored?.name || generalizeFormula(stored.latex) === null) continue;
    const key = formulaKey(stored.latex);
    if (seenFormulas.has(key)) continue;
    seenNames.add(stored.name.toLowerCase());
    seenFormulas.add(key);
    result.push(stored);
  }

  for (const q of questionsOrItems ?? []) {
    const topic = q.topic || 'Core Principle';
    if (seenNames.has(topic.toLowerCase())) continue;

    const steps = 'renderedSteps' in q ? q.renderedSteps : q.steps;
    for (const step of steps ?? []) {
      if (!step.formula || step.formula.includes('{{ans}}')) continue;
      const latex = generalizeFormula(step.formula);
      if (latex === null) continue;
      const key = formulaKey(latex);
      if (seenFormulas.has(key)) break;

      const symbols =
        'mutatedVariables' in q && q.mutatedVariables
          ? cleanSymbolList(Object.keys(q.mutatedVariables)) +
            (q.unit ? ` (Output unit: ${q.unit})` : '')
          : 'parametricSpec' in q && q.parametricSpec
            ? cleanSymbolList(
                Object.entries(q.parametricSpec.variables).map(
                  ([k, v]) => `${k}${v.unit ? ` (${v.unit})` : ''}`
                )
              )
            : '';

      seenNames.add(topic.toLowerCase());
      seenFormulas.add(key);
      result.push({
        name: topic,
        latex,
        whenToUse:
          step.title.replace(/^Step\s*\d+\s*[—:-]\s*/i, '') || `Apply for ${topic} calculations`,
        variablesMeaning: symbols.trim()
      });
      break;
    }
  }

  return result;
}

interface FormulaCheatSheetPanelProps {
  formulas: FormulaSheetItem[];
  defaultOpen?: boolean;
}

export const FormulaCheatSheetPanel: React.FC<FormulaCheatSheetPanelProps> = ({
  formulas,
  defaultOpen = false
}) => {
  const [open, setOpen] = useState(defaultOpen);

  if (!formulas || formulas.length === 0) return null;

  return (
    <section className="border-2 border-ink shadow-lift bg-sheet">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-4 sm:px-5 py-3 bg-sheet text-ink hover:bg-magenta-tint flex text-left items-center justify-between gap-3 cursor-pointer border-b border-hairline"
      >
        <div className="flex items-center gap-2.5">
          <span
            className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <BookOpen className="w-3.5 h-3.5" />
          </span>
          <span className="font-serif-exam text-sm sm:text-base font-bold">
            Official Exam Formula &amp; Reference Sheet ({formulas.length})
          </span>
        </div>
        <div className="flex items-center gap-1 font-mono-code text-xs font-bold text-magenta shrink-0">
          <span>{open ? 'Hide' : 'Show'}</span>
          {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </div>
      </button>

      {open && (
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 bg-booklet">
          {formulas.map((f, idx) => (
            <div
              key={idx}
              className="p-3.5 bg-sheet border border-hairline flex flex-col justify-between space-y-2.5"
            >
              <div className="space-y-2">
                <div className="font-bold text-xs text-ink font-mono-code">{f.name}</div>
                <ScrollArea className="px-3 py-2 bg-magenta-tint border border-magenta text-sm">
                  <MathText text={`$${sanitizeFormula(f.latex)}$`} />
                </ScrollArea>
                <p className="text-xs text-pencil leading-relaxed">
                  <strong className="text-ink">When to use:</strong> <MathText text={f.whenToUse} />
                </p>
              </div>
              {meaningfulFormulaText(f.variablesMeaning) && (
                <div className="pt-2 border-t border-panel font-mono-code text-xs text-muted">
                  <strong className="text-ink">Symbols:</strong>{' '}
                  <MathText text={meaningfulFormulaText(f.variablesMeaning)} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};

interface ExamFormulaReferenceDrawerProps {
  open: boolean;
  onClose: () => void;
  bankTitle: string;
  formulas: FormulaSheetItem[];
  currentTopic?: string;
}

export const ExamFormulaReferenceDrawer: React.FC<ExamFormulaReferenceDrawerProps> = ({
  open,
  onClose,
  bankTitle,
  formulas,
  currentTopic
}) => {
  const [search, setSearch] = useState('');
  const [showConstants, setShowConstants] = useState(true);

  const filteredFormulas = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return formulas;
    return formulas.filter(
      (f) =>
        f.name.toLowerCase().includes(q) ||
        f.whenToUse.toLowerCase().includes(q) ||
        f.variablesMeaning.toLowerCase().includes(q) ||
        f.latex.toLowerCase().includes(q)
    );
  }, [formulas, search]);

  if (!open) return null;

  return (
    <div className="border-b-2 border-ink bg-sheet p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-hairline">
        <div className="flex items-center gap-2.5">
          <span className="p-1.5 bg-ink text-magenta-bright">
            <BookOpen className="w-4 h-4" />
          </span>
          <div>
            <h3 className="font-mono-code text-xs sm:text-sm font-bold text-ink">
              OFFICIAL EXAM FORMULA & CONSTANTS REFERENCE SHEET
            </h3>
            <p className="text-xs text-muted">
              {bankTitle} • {formulas.length} Verified Course Equations & Standard Constants
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search formula or topic..."
              className="pl-8 pr-3 py-1.5 bg-sheet border border-ink font-mono-code text-xs text-ink w-48 sm:w-56"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowConstants((v) => !v)}
            className={`px-2.5 py-1.5 border font-mono-code text-xs font-bold cursor-pointer ${
              showConstants
                ? 'bg-ink border-ink text-sheet'
                : 'bg-sheet border-hairline text-pencil'
            }`}
          >
            Constants
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 bg-sheet border border-ink hover:bg-magenta-tint font-mono-code text-xs font-bold text-ink flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Close
          </button>
        </div>
      </div>

      {showConstants && (
        <div className="p-3 bg-sheet border border-hairline">
          <div className="font-mono-code text-xs font-bold text-pencil mb-2">
            UNIVERSAL PHYSICAL & MATHEMATICAL CONSTANTS
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {STANDARD_REFERENCE_CONSTANTS.map((c, idx) => (
              <div
                key={idx}
                className="px-2.5 py-1.5 bg-booklet border border-panel flex items-center justify-between gap-2 text-xs"
              >
                <span className="min-w-0 text-pencil break-words">
                  <strong className="text-ink">
                    <MathText text={c.symbol} />
                  </strong>{' '}
                  ({c.name})
                </span>
                <span className="font-mono-code text-xs font-bold text-ink shrink-0">
                  <MathText text={c.value} />
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <ScrollArea className="max-h-72 pr-1">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {filteredFormulas.map((f, idx) => {
            const isRelevant =
              currentTopic &&
              (f.name.toLowerCase().includes(currentTopic.toLowerCase()) ||
                currentTopic.toLowerCase().includes(f.name.toLowerCase()));
            return (
              <div
                key={idx}
                className={`p-3.5 bg-sheet border flex flex-col justify-between space-y-2 ${
                  isRelevant ? 'border-2 border-magenta bg-magenta-tint/30' : 'border-hairline'
                }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <span
                      {...scriptAttrs(f.name)}
                      className="min-w-0 break-words font-mono-code text-xs font-bold text-ink"
                    >
                      {f.name}
                    </span>
                    {isRelevant && (
                      <span className="font-mono-code text-xs font-bold px-1.5 py-0.5 bg-magenta text-sheet">
                        Current topic
                      </span>
                    )}
                  </div>
                  <ScrollArea className="px-3 py-2 bg-magenta-tint border border-magenta text-sm">
                    <MathText text={`$${sanitizeFormula(f.latex)}$`} />
                  </ScrollArea>
                  <p className="text-xs text-pencil leading-relaxed">
                    <strong className="text-ink">Application:</strong>{' '}
                    <MathText text={f.whenToUse} />
                  </p>
                </div>
                {meaningfulFormulaText(f.variablesMeaning) && (
                  <div className="pt-1.5 border-t border-panel font-mono-code text-xs text-muted">
                    <strong className="text-ink">Parameters:</strong>{' '}
                    <MathText text={meaningfulFormulaText(f.variablesMeaning)} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
};
