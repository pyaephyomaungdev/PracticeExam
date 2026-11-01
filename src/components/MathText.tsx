import React from 'react';
import katex from 'katex';
import { ScrollArea } from '@/components/ui/scroll-area';
import { pickLang, useDisplayLang } from '../lib/lang';
import { fixDoubleEscapes, normalizeInlineMath, sanitizeFormula, wrapBareLatex } from '../lib/mathSanitize';

interface MathTextProps {
  text: string;
  className?: string;
  block?: boolean;
  /**
   * When true, skips the `pickLang` sentence filter.
   *
   * Used for Study Chat / Tutor replies, where the reply language is chosen dynamically from the
   * student's message (`resolveReplyLanguage`) rather than the static UI language setting.
   */
  preserveLang?: boolean;
}

const MathTextComponent: React.FC<MathTextProps> = ({
  text: rawText,
  className = '',
  block = false,
  preserveLang = false
}) => {
  const lang = useDisplayLang();
  // `wrapBareLatex` runs on the raw string first: models often omit the `$...$` delimiters, which
  // left `\frac{...}` / `\cup` / `\neq` showing as literal text. Wrapping before the language split
  // keeps the masked segments intact.
  const base = block ? fixDoubleEscapes(String(rawText ?? '')) : String(rawText ?? '');
  const withMath = wrapBareLatex(base);
  const normalizedRaw = block ? withMath : normalizeInlineMath(withMath);
  const text = block || preserveLang ? normalizedRaw : pickLang(normalizedRaw, lang);
  if (!text) return null;

  if (block) {
    try {
      const html = katex.renderToString(sanitizeFormula(text) || text, {
        displayMode: true,
        throwOnError: false
      });
      return (
        <ScrollArea className={`py-1 ${className}`}>
          <div dangerouslySetInnerHTML={{ __html: html }} />
        </ScrollArea>
      );
    } catch {
      return <pre className={className}>{text}</pre>;
    }
  }

  // Split by $$...$$ or $...$
  const tokens = text.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);

  return (
    <span className={className}>
      {tokens.map((part, idx) => {
        if (part.startsWith('$$') && part.endsWith('$$') && part.length > 4) {
          const expr = fixDoubleEscapes(part.slice(2, -2));
          try {
            const html = katex.renderToString(expr, {
              displayMode: true,
              throwOnError: false
            });
            return (
              <span
                key={idx}
                className="block my-2 overflow-x-auto overflow-y-hidden"
                dangerouslySetInnerHTML={{ __html: html }}
              />
            );
          } catch {
            return <code key={idx}>{part}</code>;
          }
        }
        if (part.startsWith('$') && part.endsWith('$') && part.length > 2) {
          const expr = fixDoubleEscapes(part.slice(1, -1));
          try {
            const html = katex.renderToString(expr, {
              displayMode: false,
              throwOnError: false
            });
            return (
              <span
                key={idx}
                className="inline px-0.5"
                dangerouslySetInnerHTML={{ __html: html }}
              />
            );
          } catch {
            return <code key={idx}>{part}</code>;
          }
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </span>
  );
};

export const MathText = React.memo(MathTextComponent);
