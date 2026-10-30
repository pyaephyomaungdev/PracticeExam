import React from 'react';
import katex from 'katex';
import { ScrollArea } from '@/components/ui/scroll-area';
import { pickLang, useDisplayLang } from '../lib/lang';

interface MathTextProps {
  text: string;
  className?: string;
  block?: boolean;
}

export const MathText: React.FC<MathTextProps> = ({ text: rawText, className = '', block = false }) => {
  const lang = useDisplayLang();
  const text = block ? rawText : pickLang(rawText, lang);
  if (!text) return null;

  if (block) {
    try {
      const html = katex.renderToString(text, {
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
          const expr = part.slice(2, -2);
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
          const expr = part.slice(1, -1);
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
