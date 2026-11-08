import React from 'react';
import { countFillBlanks, splitFillBlankPrompt } from '../lib/answerMatching';
import { scriptAttrs } from '../lib/lang';
import { MathText } from './MathText';

interface FillBlankPromptProps {
  text: string;
  value: string | string[] | undefined;
  onChange: (next: string | string[]) => void;
  disabled?: boolean;
}

function tokensFor(value: string | string[] | undefined, blanks: number): string[] {
  const src = Array.isArray(value) ? value : value !== undefined ? [String(value)] : [];
  const out = Array.from({ length: blanks }, (_, i) => src[i] ?? '');
  return out;
}

export const FillBlankPrompt: React.FC<FillBlankPromptProps> = ({
  text,
  value,
  onChange,
  disabled
}) => {
  const marked = Math.max(1, countFillBlanks(text));
  const parts = countFillBlanks(text) > 0 ? splitFillBlankPrompt(text) : [text, ''];
  const tokens = tokensFor(value, marked);

  const setAt = (index: number, nextVal: string) => {
    if (marked === 1) {
      onChange(nextVal);
      return;
    }
    const next = [...tokens];
    next[index] = nextVal;
    onChange(next);
  };

  return (
    <div className="font-serif-exam text-lg sm:text-xl leading-relaxed text-ink max-w-[70ch]">
      {parts.map((part, i) => (
        <React.Fragment key={i}>
          {part ? (
            <span className="whitespace-pre-line">
              <MathText text={part} />
            </span>
          ) : null}
          {i < marked && (
            // Grows with the answer (the `size` attribute counts characters) instead of a fixed
            // width that hid the end of longer or Myanmar answers; never wider than the column.
            <input
              type="text"
              value={tokens[i] ?? ''}
              disabled={disabled}
              onChange={(e) => setAt(i, e.target.value)}
              aria-label={`Blank ${i + 1} of ${marked}`}
              size={Math.max(8, (tokens[i] ?? '').length + 2)}
              {...scriptAttrs(tokens[i])}
              className="inline-block mx-1 w-auto min-w-[7rem] max-w-full px-2 py-1 bg-white border-b-2 border-ink font-mono-code text-base font-bold text-ink align-baseline"
            />
          )}
        </React.Fragment>
      ))}
    </div>
  );
};
