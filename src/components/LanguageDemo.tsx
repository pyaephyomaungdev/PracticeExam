import { useState } from 'react';

const STEP = {
  title: 'Why greedy fails on 0/1 Knapsack',
  en: 'Greedy and Dynamic Programming both need optimal substructure. Greedy also needs the greedy choice property: a locally best pick must belong to a globally best solution. The 0/1 Knapsack problem has optimal substructure but breaks that second rule, so it needs Dynamic Programming.',
  my: 'Optimal Substructure ရှိတိုင်း Greedy ဖြင့် အဖြေမှန် မရနိုင်ပါ၊ ဥပမာ 0/1 Knapsack ပုစ္ဆာတွင် Dynamic Programming လိုအပ်ပါသည်။'
};

const TABS = [
  { code: 'en' as const, label: 'English', lang: 'en' },
  { code: 'my' as const, label: 'မြန်မာ', lang: 'my' }
];

/** Landing-page demo of switching a worked step between English and Myanmar. Text comes from the app's sample bank. */
export function LanguageDemo() {
  const [active, setActive] = useState<'en' | 'my'>('my');

  return (
    <div className="bg-white border border-[#18181B]">
      <div className="flex items-stretch justify-between border-b border-[#18181B] bg-[#E4E4E7]">
        <p className="px-4 py-2.5 text-xs font-bold self-center">Worked step</p>
        <div role="group" aria-label="Explanation language" className="inline-flex border-l border-[#18181B]">
          {TABS.map((t) => (
            <button
              key={t.code}
              type="button"
              aria-pressed={active === t.code}
              onClick={() => setActive(t.code)}
              lang={t.lang}
              className={`px-4 py-2.5 font-mono-code text-xs font-bold cursor-pointer transition-colors ${
                active === t.code
                  ? 'bg-[#18181B] text-white'
                  : 'bg-white text-[#18181B] hover:bg-[#FDF2F8]'
              } ${t.code === 'my' ? 'border-l border-[#18181B]' : ''}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>
      <div className="p-5 sm:p-6 space-y-3 min-h-[13rem]">
        <p className="font-mono-code text-xs font-bold">{STEP.title}</p>
        <p
          key={active}
          lang={active}
          className="roll-in text-base sm:text-lg leading-[1.75] text-[#18181B]"
        >
          {STEP[active]}
        </p>
      </div>
    </div>
  );
}
