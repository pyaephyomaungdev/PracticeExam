import React from 'react';
import { Languages } from 'lucide-react';
import { setDisplayLang, useDisplayLang, type DisplayLang } from '../lib/lang';

const OPTIONS: Array<{ id: DisplayLang; label: string }> = [
  { id: 'en', label: 'EN' },
  { id: 'my', label: 'မြန်မာ' },
  { id: 'both', label: 'Both' }
];

export const LangToggle: React.FC = () => {
  const lang = useDisplayLang();
  return (
    <div
      role="group"
      aria-label="Explanation language"
      className="inline-flex items-stretch border border-[#18181B] bg-white font-mono-code text-xs font-bold"
    >
      <span className="px-2 flex items-center bg-[#E4E4E7] border-r border-[#18181B] text-[#18181B]">
        <Languages className="w-3.5 h-3.5" />
      </span>
      {OPTIONS.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={lang === o.id}
          onClick={() => setDisplayLang(o.id)}
          className={`px-2.5 py-1 cursor-pointer transition-colors ${
            lang === o.id ? 'bg-[#18181B] text-white' : 'bg-white text-[#18181B] hover:bg-[#FDF2F8]'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
};
