import { useSyncExternalStore } from 'react';
import type {
  InstantiatedExamItem,
  Eli5IntuitionSpec,
  InteractivePlaygroundSpec
} from '../db/database';

/** 'en' = primary English, language code = translation, 'both' = legacy mixed-text bilingual view */
export type DisplayLang = string;

const STORAGE_KEY = 'exam-display-lang';
const EVENT_NAME = 'exam-display-lang-change';

export function getDisplayLang(): DisplayLang {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (v) return v;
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
  return useSyncExternalStore(subscribe, getDisplayLang, () => 'en');
}

const MYANMAR = /[\u1000-\u109F\uAA60-\uAA7F]/;

/**
 * Legacy banks store bilingual text as one string ("မြန်မာ။ English sentence."). This keeps only
 * the sentences in the chosen language (en | my). Sentences without prose (pure math, numbers,
 * short labels) are language-neutral and always kept.
 */
export function pickLang(text: string, lang: DisplayLang): string {
  if (!text || (lang !== 'en' && lang !== 'my')) return text;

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
  if (!kinds.includes('my') || !kinds.includes('en')) return text; // already single-language

  const kept = sentences.filter((_, i) => kinds[i] === 'neutral' || kinds[i] === lang);
  const joined = kept.join(' ').trim();
  if (!joined) return text;
  return joined.replace(/\u0001(\d+)\u0001/g, (_, i) => mathParts[Number(i)]);
}

/** Languages that have real translations stored on at least one of the items. */
export function availableTranslationLanguages(items: InstantiatedExamItem[]): string[] {
  const set = new Set<string>();
  for (const it of items) {
    for (const k of Object.keys(it.renderedTranslations || {})) set.add(k);
  }
  return Array.from(set);
}

export type LocalizedItem = InstantiatedExamItem & {
  /** English option text -> translated option text (display only) */
  optionLabels?: Record<string, string>;
};

/** Returns a display copy of the item in the requested language (falls back to English per field). */
export function localizeItem(item: InstantiatedExamItem, lang: DisplayLang): LocalizedItem {
  const tr = item.renderedTranslations?.[lang];
  if (!tr) return item;

  let eli5Spec: Eli5IntuitionSpec | undefined = item.eli5Spec;
  if (item.eli5Spec && tr.eli5Spec) {
    eli5Spec = {
      analogyTitle: tr.eli5Spec.analogyTitle || item.eli5Spec.analogyTitle,
      analogyBody: tr.eli5Spec.analogyBody || item.eli5Spec.analogyBody,
      mentalModel: tr.eli5Spec.mentalModel || item.eli5Spec.mentalModel,
      commonTrap: tr.eli5Spec.commonTrap || item.eli5Spec.commonTrap
    };
  }

  let playgroundSpec: InteractivePlaygroundSpec | undefined = item.playgroundSpec;
  if (item.playgroundSpec && tr.playground) {
    const pg = tr.playground;
    playgroundSpec = {
      ...item.playgroundSpec,
      title: pg.title || item.playgroundSpec.title,
      description: pg.description || item.playgroundSpec.description,
      outputLabel: pg.outputLabel || item.playgroundSpec.outputLabel,
      sliders: item.playgroundSpec.sliders.map((sl, i) => ({
        ...sl,
        label: pg.sliderLabels?.[i] || sl.label
      }))
    };
  }

  return {
    ...item,
    renderedQuestionText: tr.questionText || item.renderedQuestionText,
    renderedSteps: tr.steps && tr.steps.length > 0 ? tr.steps : item.renderedSteps,
    answerRemark: tr.answerRemark || item.answerRemark,
    eli5Spec,
    playgroundSpec,
    optionLabels: tr.optionLabels
  };
}
