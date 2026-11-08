import React, { useMemo, useState } from 'react';
import type { MatchingPair } from '../db/database';
import { normalizeOptionText } from '../lib/answerMatching';
import { MathText } from './MathText';
import { CustomSelect } from './ui/CustomSelect';

interface MatchingAnswerProps {
  pairs: MatchingPair[];
  rights: string[];
  value: string[] | undefined;
  onChange: (next: string[]) => void;
  disabled?: boolean;
}

export const MatchingAnswer: React.FC<MatchingAnswerProps> = ({
  pairs,
  rights,
  value,
  onChange,
  disabled
}) => {
  const chosen = useMemo(() => {
    const next = Array.from({ length: pairs.length }, (_, i) => value?.[i] ?? '');
    return next;
  }, [pairs.length, value]);

  const unused = rights.filter((r) => !chosen.includes(r));
  const [selectedLeft, setSelectedLeft] = useState<number | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);

  const assign = (leftIndex: number, right: string) => {
    if (disabled) return;
    const next = [...chosen];
    const alreadyAt = next.indexOf(right);
    if (alreadyAt >= 0 && alreadyAt !== leftIndex) next[alreadyAt] = '';
    next[leftIndex] = right;
    onChange(next);
    setSelectedLeft(null);
  };

  const clear = (leftIndex: number) => {
    if (disabled) return;
    const next = [...chosen];
    next[leftIndex] = '';
    onChange(next);
  };

  return (
    <div className="space-y-4 max-w-2xl">
      {/* Drag and drop only works with a mouse or trackpad, so touch screens get tap wording. */}
      <p className="text-sm text-pencil leading-relaxed">
        <span className="pointer-fine:hidden">
          Choose an answer for each prompt from its list, or tap a prompt and then tap an answer
          below.
        </span>
        <span className="hidden pointer-fine:inline">
          Choose an answer for each prompt from its list, click a prompt and then an answer below,
          or drag an answer onto a prompt.
        </span>
      </p>

      <ol className="space-y-2">
        {pairs.map((pair, i) => {
          const selected = chosen[i];
          const isTarget = selectedLeft === i;
          return (
            <li
              key={`${pair.left}-${i}`}
              className={`flex flex-col sm:flex-row sm:items-center gap-2 p-3 border ${
                isTarget ? 'border-magenta bg-magenta-tint' : 'border-ink bg-white'
              }`}
              onDragOver={(e) => {
                e.preventDefault();
              }}
              onDrop={(e) => {
                e.preventDefault();
                const text = e.dataTransfer.getData('text/plain') || dragging;
                if (text) assign(i, text);
                setDragging(null);
              }}
            >
              <button
                type="button"
                disabled={disabled}
                aria-pressed={isTarget}
                onClick={() => setSelectedLeft((prev) => (prev === i ? null : i))}
                className="flex-1 text-left min-h-11 sm:min-h-0 cursor-pointer"
              >
                <span className="font-mono-code text-xs font-bold text-muted mr-2">
                  {String(i + 1).padStart(2, '0')}.
                </span>
                <span className="font-serif-exam text-base text-ink">
                  <MathText text={pair.left} />
                </span>
              </button>
              <div className="flex items-center gap-2 sm:w-64 shrink-0">
                <label className="sr-only" htmlFor={`match-select-${i}`}>
                  Match for {pair.left}
                </label>
                {/* Design-system select (DESIGN.md forbids native <select>). Answers already
                    paired with another prompt are left out, as the native list disabled them. */}
                <CustomSelect
                  id={`match-select-${i}`}
                  disabled={disabled}
                  value={selected}
                  wrapLabels
                  className="flex-1 min-w-0"
                  options={[
                    { value: '', label: 'Choose…' },
                    ...rights
                      .filter((right) => right === selected || !chosen.includes(right))
                      .map((right) => ({ value: right, label: right }))
                  ]}
                  onChange={(v) => {
                    if (!v) clear(i);
                    else assign(i, v);
                  }}
                />
                {selected && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => clear(i)}
                    className="min-h-11 min-w-11 sm:min-h-6 sm:min-w-6 px-2 inline-flex items-center justify-center font-mono-code text-xs font-bold text-muted hover:text-crimson cursor-pointer"
                    aria-label={`Clear match for item ${i + 1}`}
                  >
                    ×
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {unused.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-bold text-ink">Answers not used yet</p>
          <div className="flex flex-wrap gap-2">
            {unused.map((right) => (
              <button
                key={right}
                type="button"
                draggable={!disabled}
                disabled={disabled}
                onDragStart={(e) => {
                  setDragging(right);
                  e.dataTransfer.setData('text/plain', right);
                }}
                onDragEnd={() => setDragging(null)}
                onClick={() => {
                  if (selectedLeft === null) {
                    const empty = chosen.findIndex((c) => !c);
                    if (empty >= 0) assign(empty, right);
                  } else {
                    assign(selectedLeft, right);
                  }
                }}
                className="min-h-11 px-3 py-1.5 bg-white border border-ink shadow-tack font-mono-code text-xs font-bold text-ink cursor-grab active:cursor-grabbing"
              >
                <MathText text={right} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * Read-only matching pairs for the results page and the practice check.
 *
 * With `answers`, each row reads "prompt → the student's answer" with ✓ or × (a blank answer
 * shows "—"). Rows compare the way grading does (normalizeOptionText), so a ✓ always agrees with
 * the marks awarded. Without `answers` it prints the answer key, "prompt → correct answer".
 * Everything goes through MathText, so formulas render and Myanmar text gets its script attrs.
 */
export const MatchingPairsList: React.FC<{
  pairs: MatchingPair[];
  /** The student's answers by prompt position. Omit to print the answer key. */
  answers?: unknown;
}> = ({ pairs, answers }) => {
  const showMarks = answers !== undefined;
  const given = Array.isArray(answers) ? answers.map((a) => String(a ?? '').trim()) : [];
  return (
    <ul className="space-y-1.5">
      {pairs.map((pair, i) => {
        const answer = showMarks ? (given[i] ?? '') : pair.right;
        const correct =
          answer !== '' && normalizeOptionText(answer) === normalizeOptionText(pair.right);
        return (
          <li key={`${pair.left}-${i}`} className="flex items-start gap-2">
            {showMarks && (
              <span
                aria-hidden="true"
                className={`shrink-0 w-4 text-center ${correct ? 'text-emerald' : 'text-crimson'}`}
              >
                {correct ? '✓' : '×'}
              </span>
            )}
            <span className="min-w-0 break-words">
              <MathText text={pair.left} />
              <span aria-hidden="true"> → </span>
              <span className="sr-only">: </span>
              {answer ? <MathText text={answer} /> : <span aria-hidden="true">—</span>}
              {showMarks && (
                <span className="sr-only">
                  {correct ? ' (correct)' : answer ? ' (wrong)' : 'no answer'}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
};
