import React from 'react';
import { scriptAttrs } from '../lib/lang';

interface ShortAnswerBoxProps {
  value: string | undefined;
  onChange: (next: string) => void;
  wordLimit?: number;
  disabled?: boolean;
}

/**
 * Word count that works for Myanmar. Myanmar puts spaces between phrases, not words, so
 * splitting on spaces counted a whole phrase as one word. `Intl.Segmenter` knows real word
 * boundaries (and skips punctuation such as ။); the space split stays as the fallback for
 * browsers without it.
 */
function wordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    try {
      const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
      let count = 0;
      for (const segment of segmenter.segment(trimmed)) {
        if (segment.isWordLike) count += 1;
      }
      return count;
    } catch {
      /* fall through to the space split */
    }
  }
  return trimmed.split(/\s+/).length;
}

export const ShortAnswerBox: React.FC<ShortAnswerBoxProps> = ({
  value,
  onChange,
  wordLimit,
  disabled
}) => {
  const text = value ?? '';
  const count = wordCount(text);
  const over = typeof wordLimit === 'number' && wordLimit > 0 && count > wordLimit;

  return (
    <div className="p-5 bg-booklet border border-ink max-w-2xl space-y-2">
      <label htmlFor="short-answer" className="block text-sm font-bold text-ink">
        Your answer
      </label>
      {/* 16px on phones: iOS Safari zooms into any field under 16px when it gets focus.
          scriptAttrs gives a Myanmar answer the taller line box so its marks are not clipped. */}
      <textarea
        id="short-answer"
        rows={5}
        disabled={disabled}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Write a short concept answer."
        aria-describedby="short-answer-count"
        {...scriptAttrs(text)}
        className="w-full px-3.5 py-2.5 bg-white border border-ink text-base sm:text-sm text-ink resize-y min-h-[7rem]"
      />
      {/* Described by the textarea instead of a live region: a polite live counter was
          announced after every word typed. Only crossing the limit is announced. */}
      <p
        id="short-answer-count"
        className={`font-mono-code text-xs font-bold ${over ? 'text-crimson' : 'text-muted'}`}
      >
        {count} word{count === 1 ? '' : 's'}
        {typeof wordLimit === 'number' && wordLimit > 0 ? ` / ${wordLimit}` : ''}
      </p>
      {over && (
        <span role="alert" className="sr-only">
          Over the {wordLimit}-word limit.
        </span>
      )}
    </div>
  );
};
