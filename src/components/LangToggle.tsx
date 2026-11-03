import React from 'react';
import { Languages } from 'lucide-react';
import { setDisplayLang, useDisplayLang } from '../lib/lang';
import { languageLabel } from '../lib/languages';

interface LangToggleProps {
  /** Language codes that have real translations in the current exam/bank */
  languages: string[];
  className?: string;
}

export const LangToggle: React.FC<LangToggleProps> = ({ languages, className = '' }) => {
  const lang = useDisplayLang();
  // Banks created before translations existed mix Burmese + English in one string,
  // so they get the legacy 'my' / 'both' filter options.
  const options =
    languages.length > 0
      ? Array.from(new Set(['en', ...languages, 'both']))
      : ['en', 'my', 'both'];
  const active = options.includes(lang) ? lang : 'en';

  return (
    <div
      role="group"
      aria-label="Display language"
      className={`inline-flex items-stretch border border-ink shadow-tack bg-white font-mono-code text-xs font-bold ${className}`}
    >
      <span className="px-2 flex items-center bg-panel border-r border-ink text-ink">
        <Languages className="w-3.5 h-3.5" />
      </span>
      {options.map((code) => (
        <button
          key={code}
          type="button"
          lang={code === 'both' ? undefined : code}
          aria-pressed={active === code}
          onClick={() => setDisplayLang(code)}
          // Myanmar glyphs carry tall ascenders/descenders — the old py-1 clipped "မြန်မာ"
          // mid-glyph, so this row gets extra leading and the labels never wrap.
          className={`px-2.5 py-1.5 min-h-[32px] leading-[1.8] whitespace-nowrap flex items-center justify-center cursor-pointer transition-colors ${
            active === code ? 'bg-ink text-white' : 'bg-white text-ink hover:bg-magenta-tint'
          }`}
        >
          {code === 'both' ? 'Both' : languageLabel(code)}
        </button>
      ))}
    </div>
  );
};
