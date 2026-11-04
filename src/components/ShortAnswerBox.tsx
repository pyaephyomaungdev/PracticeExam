import React from 'react';

interface ShortAnswerBoxProps {
  value: string | undefined;
  onChange: (next: string) => void;
  wordLimit?: number;
  disabled?: boolean;
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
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
      <label htmlFor="short-answer" className="text-sm font-bold text-ink">
        Your answer
      </label>
      <textarea
        id="short-answer"
        rows={5}
        disabled={disabled}
        value={text}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Write a short concept answer."
        className="w-full px-3.5 py-2.5 bg-white border border-ink text-sm text-ink resize-y min-h-[7rem]"
      />
      <p
        className={`font-mono-code text-xs font-bold ${over ? 'text-crimson' : 'text-muted'}`}
        aria-live="polite"
      >
        {count} word{count === 1 ? '' : 's'}
        {typeof wordLimit === 'number' && wordLimit > 0 ? ` / ${wordLimit}` : ''}
      </p>
    </div>
  );
};
