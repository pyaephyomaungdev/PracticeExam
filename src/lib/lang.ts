import { useSyncExternalStore } from 'react';

export type DisplayLang = 'en' | 'my' | 'both';

const STORAGE_KEY = 'exam-display-lang';
const EVENT_NAME = 'exam-display-lang-change';

export function getDisplayLang(): DisplayLang {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v === 'en' || v === 'my' || v === 'both') return v;
  } catch {
    /* ignore */
  }
  return 'en';
}

export function setDisplayLang(lang: DisplayLang) {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* ignore */
  }
  window.dispatchEvent(new Event(EVENT_NAME));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT_NAME, cb);
  window.addEventListener('storage', cb);
  return () => {
    window.removeEventListener(EVENT_NAME, cb);
    window.removeEventListener('storage', cb);
  };
}

export function useDisplayLang(): DisplayLang {
  return useSyncExternalStore(subscribe, getDisplayLang, () => 'en' as DisplayLang);
}

const MYANMAR = /[\u1000-\u109F\uAA60-\uAA7F]/;

/**
 * Bilingual AI text is stored as one string ("မြန်မာ။ English sentence."). This keeps only the
 * sentences in the chosen language. Sentences without prose (pure math, numbers, short labels)
 * are language-neutral and always kept. Falls back to the original text if filtering would
 * remove everything (e.g. an English-only bank viewed in Myanmar mode).
 */
export function pickLang(text: string, lang: DisplayLang): string {
  if (!text || lang === 'both') return text;

  const mathParts: string[] = [];
  const masked = text.replace(/\$\$[\s\S]+?\$\$|\$[^$\n]+?\$/g, (m) => {
    mathParts.push(m);
    return `\u0001${mathParts.length - 1}\u0001`;
  });

  const sentences = masked.split(/(?<=\u104B)|(?<=[.!?])\s+/).filter((s) => s.trim().length > 0);
  if (sentences.length === 0) return text;

  const kind = (s: string): 'my' | 'en' | 'neutral' => {
    if (MYANMAR.test(s)) return 'my';
    const prose = s.replace(/\u0001\d+\u0001/g, ' ');
    return /[A-Za-z]{3,}(?:\s+[A-Za-z]{2,})+/.test(prose) ? 'en' : 'neutral';
  };

  const kinds = sentences.map(kind);
  const hasMy = kinds.includes('my');
  const hasEn = kinds.includes('en');
  if (!hasMy || !hasEn) return text; // already single-language

  const kept = sentences.filter((_, i) => kinds[i] === 'neutral' || kinds[i] === lang);
  const joined = kept.join(' ').trim();
  if (!joined) return text;
  return joined.replace(/\u0001(\d+)\u0001/g, (_, i) => mathParts[Number(i)]);
}
