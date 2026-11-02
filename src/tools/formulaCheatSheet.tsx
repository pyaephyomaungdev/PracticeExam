import React, { useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import type {
  FormulaSheetItem,
  InstantiatedExamItem,
  QuestionBankRecord,
  QuestionRecord
} from '../db/database';
import { sanitizeFormula } from '../lib/mathSanitize';
import { MathText } from '../components/MathText';
import { ScrollArea } from '@/components/ui/scroll-area';

export const STANDARD_REFERENCE_CONSTANTS: Array<{
  symbol: string;
  name: string;
  value: string;
}> = [
    { symbol: '$g$', name: 'Standard gravity', value: '$9.81\\text{ m/s}^2$' },
    { symbol: '$R$', name: 'Universal gas constant', value: '$8.314\\text{ J/(mol}\\cdot\\text{K)}$' },
    { symbol: '$c$', name: 'Speed of light in vacuum', value: '$3.00 \\times 10^8\\text{ m/s}$' },
    { symbol: '$k_B$', name: 'Boltzmann constant', value: '$1.38 \\times 10^{-23}\\text{ J/K}$' },
    { symbol: '$\\varepsilon_0$', name: 'Vacuum permittivity', value: '$8.854 \\times 10^{-12}\\text{ F/m}$' },
    { symbol: '$\\mu_0$', name: 'Vacuum permeability', value: '$4\\pi \\times 10^{-7}\\text{ H/m}$' }
  ];

/**
 * Returns the Question Bank's explicit formulaSheet if available, or synthesizes
 * a comprehensive official formula reference sheet from the questions' topics and general step-1 theorems.
 */
export function synthesizeFormulaSheet(
  bank?: QuestionBankRecord | null,
  questionsOrItems?: Array<QuestionRecord | InstantiatedExamItem>
): FormulaSheetItem[] {
  const existing = bank?.formulaSheet ? [...bank.formulaSheet] : [];
  const seenNames = new Set(existing.map((f) => f.name.toLowerCase()));

  if (questionsOrItems && questionsOrItems.length > 0) {
    for (const q of questionsOrItems) {
      const topic = q.topic || 'Core Principle';
      if (seenNames.has(topic.toLowerCase())) continue;

      const steps = 'renderedSteps' in q ? q.renderedSteps : q.steps;
      const firstFormulaStep = steps?.find(
        (s) =>
          s.formula &&
          !s.formula.includes('{{ans}}') &&
          s.formula.trim().length > 2
      );

      if (firstFormulaStep && firstFormulaStep.formula) {
        // Strip numeric substitutions after second '=' if present so the formula sheet shows the general law
        const parts = firstFormulaStep.formula.split('=');
        const generalLatex =
          parts.length > 2
            ? `${parts[0].trim()} = ${parts[1].trim()}`
            : firstFormulaStep.formula.trim();

        const varMeaning =
          'mutatedVariables' in q && q.mutatedVariables
            ? Object.keys(q.mutatedVariables).join(', ') +
            (q.unit ? ` (Output unit: ${q.unit})` : '')
            : 'parametricSpec' in q && q.parametricSpec
              ? Object.entries(q.parametricSpec.variables)
                .map(([k, v]) => `${k}${v.unit ? ` (${v.unit})` : ''}`)
                .join(', ')
              : 'Standard SI & domain variables';

        seenNames.add(topic.toLowerCase());
        existing.push({
          name: topic,
          latex: generalLatex,
          whenToUse:
            firstFormulaStep.title.replace(/^Step\s*\d+\s*[—:-]\s*/i, '') ||
            `Apply for ${topic} calculations`,
          variablesMeaning: varMeaning
        });
      }
    }
  }

  return existing;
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
    <section className="border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-4 sm:px-5 py-3 bg-white text-[#18181B] hover:bg-[#FDF2F8] flex text-left items-center justify-between gap-3 cursor-pointer border-b border-[#D4D4D8]"
      >
        <div className="flex items-center gap-2.5">
          <span
            className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
            aria-hidden="true"
          >
            <BookOpen className="w-3.5 h-3.5" />
          </span>
          <span className="font-serif-exam text-sm sm:text-base font-bold">
            Official Exam Formula &amp; Reference Sheet ({formulas.length})
          </span>
        </div>
        <div className="flex items-center gap-1 font-mono-code text-xs font-bold text-[#BE185D] shrink-0">
          <span>{open ? 'Hide' : 'Show'}</span>
          {open ? (
            <ChevronUp className="w-4 h-4" />
          ) : (
            <ChevronDown className="w-4 h-4" />
          )}
        </div>
      </button>

      {open && (
        <div className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 bg-[#F4F4F6]">
          {formulas.map((f, idx) => (
            <div
              key={idx}
              className="p-3.5 bg-white border border-[#D4D4D8] flex flex-col justify-between space-y-2.5"
            >
              <div className="space-y-2">
                <div className="font-bold text-xs text-[#18181B] font-mono-code">
                  {f.name}
                </div>
                <ScrollArea className="px-3 py-2 bg-[#FDF2F8] border border-[#BE185D] text-sm">
                  <MathText text={`$${sanitizeFormula(f.latex)}$`} />
                </ScrollArea>
                <p className="text-xs text-[#3F3F46] leading-relaxed">
                  <strong className="text-[#18181B]">When to use:</strong>{' '}
                  <MathText text={f.whenToUse} />
                </p>
              </div>
              <div className="pt-2 border-t border-[#E4E4E7] font-mono-code text-xs text-[#52525B]">
                <strong className="text-[#18181B]">Symbols:</strong>{' '}
                <MathText text={f.variablesMeaning} />
              </div>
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

export const ExamFormulaReferenceDrawer: React.FC<
  ExamFormulaReferenceDrawerProps
> = ({ open, onClose, bankTitle, formulas, currentTopic }) => {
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
    <div className="border-b-2 border-[#18181B] bg-[#F8FAFC] p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#D4D4D8]">
        <div className="flex items-center gap-2.5">
          <span className="p-1.5 bg-[#18181B] text-[#F472B6]">
            <BookOpen className="w-4 h-4" />
          </span>
          <div>
            <h3 className="font-mono-code text-xs sm:text-sm font-bold text-[#18181B]">
              OFFICIAL EXAM FORMULA & CONSTANTS REFERENCE SHEET
            </h3>
            <p className="text-xs text-[#52525B]">
              {bankTitle} • {formulas.length} Verified Course Equations & Standard Constants
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#52525B] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search formula or topic..."
              className="pl-8 pr-3 py-1.5 bg-white border border-[#18181B] font-mono-code text-xs text-[#18181B] w-48 sm:w-56"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowConstants((v) => !v)}
            className={`px-2.5 py-1.5 border font-mono-code text-xs font-bold cursor-pointer ${showConstants
              ? 'bg-[#18181B] border-[#18181B] text-white'
              : 'bg-white border-[#D4D4D8] text-[#3F3F46]'
              }`}
          >
            Constants
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-2.5 py-1.5 bg-white border border-[#18181B] hover:bg-[#FDF2F8] font-mono-code text-xs font-bold text-[#18181B] flex items-center gap-1 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
            Close
          </button>
        </div>
      </div>

      {showConstants && (
        <div className="p-3 bg-white border border-[#D4D4D8]">
          <div className="font-mono-code text-xs font-bold text-[#3F3F46] mb-2">
            UNIVERSAL PHYSICAL & MATHEMATICAL CONSTANTS
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {STANDARD_REFERENCE_CONSTANTS.map((c, idx) => (
              <div
                key={idx}
                className="px-2.5 py-1.5 bg-[#F4F4F6] border border-[#E4E4E7] flex items-center justify-between gap-2 text-xs"
              >
                <span className="text-[#3F3F46] truncate">
                  <strong className="text-[#18181B]">
                    <MathText text={c.symbol} />
                  </strong>{' '}
                  ({c.name})
                </span>
                <span className="font-mono-code text-xs font-bold text-[#18181B] shrink-0">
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
                className={`p-3.5 bg-white border flex flex-col justify-between space-y-2 ${isRelevant
                  ? 'border-2 border-[#BE185D] bg-[#FDF2F8]/30'
                  : 'border-[#D4D4D8]'
                  }`}
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono-code text-xs font-bold text-[#18181B]">
                      {f.name}
                    </span>
                    {isRelevant && (
                      <span className="font-mono-code text-[11px] font-bold px-1.5 py-0.5 bg-[#BE185D] text-white">
                        CURRENT TOPIC
                      </span>
                    )}
                  </div>
                  <ScrollArea className="px-3 py-2 bg-[#FDF2F8] border border-[#BE185D] text-sm">
                    <MathText text={`$${sanitizeFormula(f.latex)}$`} />
                  </ScrollArea>
                  <p className="text-xs text-[#3F3F46] leading-snug">
                    <strong className="text-[#18181B]">Application:</strong>{' '}
                    <MathText text={f.whenToUse} />
                  </p>
                </div>
                <div className="pt-1.5 border-t border-[#E4E4E7] font-mono-code text-xs text-[#52525B]">
                  <strong className="text-[#18181B]">Parameters:</strong>{' '}
                  <MathText text={f.variablesMeaning} />
                </div>
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
};
