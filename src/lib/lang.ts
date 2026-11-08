import { useSyncExternalStore } from 'react';
import type {
  InstantiatedExamItem,
  Eli5IntuitionSpec,
  InteractivePlaygroundSpec,
  SocraticHintsSpec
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

/** Myanmar script detector, shared by every i18n path (exam picker + on-demand sub-agent). */
export const MYANMAR_RE = /[\u1000-\u109F\uAA60-\uAA7F]/;
const MYANMAR = MYANMAR_RE;

const MYANMAR_CHAR_G = /[\u1000-\u109F\uAA60-\uAA7F\uA9E0-\uA9FF]/g;
const LATIN_LETTER_G = /[A-Za-z\u00C0-\u024F]/g;

export interface ScriptAttrs {
  lang?: 'my';
  'data-script'?: 'my';
}

/**
 * Attributes for any element that shows student or AI text that may be Myanmar: bank titles,
 * topics, questions, options, explanations, chat, flashcards, file names.
 *
 * Mostly-Myanmar text gets `lang="my"`, so screen readers switch to a Myanmar voice. Text that
 * only contains some Myanmar (an English stem with a Myanmar gloss) gets `data-script="my"`, so
 * the English words keep the English voice. Both raise the line height in index.css, which keeps
 * stacked medials and vowel signs from being clipped. Plain English returns no attributes.
 *
 * Usage: `<span {...scriptAttrs(topic)}>{topic}</span>`.
 */
export function scriptAttrs(text: unknown): ScriptAttrs {
  if (typeof text !== 'string' || !MYANMAR_RE.test(text)) return {};
  const myanmar = text.match(MYANMAR_CHAR_G)?.length ?? 0;
  const latin = text.match(LATIN_LETTER_G)?.length ?? 0;
  return myanmar >= latin ? { lang: 'my' } : { 'data-script': 'my' };
}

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
    // eslint-disable-next-line no-control-regex -- input sanitization: matching/stripping control chars is intentional
    const prose = s.replace(/\u0001\d+\u0001/g, ' ');
    return /[A-Za-z]{3,}(?:\s+[A-Za-z]{2,})+/.test(prose) ? 'en' : 'neutral';
  };

  const kinds = sentences.map(kind);
  if (!kinds.includes('my') || !kinds.includes('en')) return text; // already single-language

  const kept = sentences.filter((_, i) => kinds[i] === 'neutral' || kinds[i] === lang);
  const joined = kept.join(' ').trim();
  if (!joined) return text;
  // eslint-disable-next-line no-control-regex -- input sanitization: matching/stripping control chars is intentional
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
  if (!item || lang === 'en') return item;

  if (lang === 'both') {
    const trMap = item.renderedTranslations || {};
    const primaryLang = trMap.my ? 'my' : Object.keys(trMap)[0];
    const tr = primaryLang ? trMap[primaryLang] : undefined;
    if (!tr) return item;

    const combineText = (en?: string, translated?: string, sep = '\n\n') => {
      if (!en) return translated || '';
      if (!translated || translated.trim() === en.trim()) return en;
      return `${en}${sep}${translated}`;
    };

    const combinedOptionLabels: Record<string, string> = {};
    if (tr.optionLabels) {
      for (const [opt, translatedOpt] of Object.entries(tr.optionLabels)) {
        combinedOptionLabels[opt] =
          translatedOpt && translatedOpt.trim() !== opt.trim() ? `${opt} — ${translatedOpt}` : opt;
      }
    }

    const combinedSteps =
      tr.steps && tr.steps.length > 0
        ? item.renderedSteps.map((enStep, idx) => {
            const trStep = tr.steps?.[idx];
            if (!trStep) return enStep;
            return {
              title:
                trStep.title && trStep.title.trim() !== enStep.title.trim()
                  ? `${enStep.title} • ${trStep.title}`
                  : enStep.title,
              formula: enStep.formula,
              explanation: combineText(enStep.explanation, trStep.explanation, '\n\n')
            };
          })
        : item.renderedSteps;

    const combinedEli5: Eli5IntuitionSpec | undefined =
      item.eli5Spec && tr.eli5Spec
        ? {
            analogyTitle: combineText(item.eli5Spec.analogyTitle, tr.eli5Spec.analogyTitle, ' • '),
            analogyBody: combineText(item.eli5Spec.analogyBody, tr.eli5Spec.analogyBody, '\n\n'),
            mentalModel: combineText(item.eli5Spec.mentalModel, tr.eli5Spec.mentalModel, '\n'),
            commonTrap: combineText(item.eli5Spec.commonTrap, tr.eli5Spec.commonTrap, '\n\n')
          }
        : item.eli5Spec;

    const combinedSocratic: SocraticHintsSpec | undefined =
      item.socraticHints && tr.socraticHints
        ? {
            nudge: combineText(item.socraticHints.nudge, tr.socraticHints.nudge, '\n\n'),
            conceptClue: combineText(
              item.socraticHints.conceptClue,
              tr.socraticHints.conceptClue,
              '\n\n'
            ),
            derivationBlueprint: combineText(
              item.socraticHints.derivationBlueprint,
              tr.socraticHints.derivationBlueprint,
              '\n\n'
            )
          }
        : item.socraticHints;

    return {
      ...item,
      renderedQuestionText: combineText(item.renderedQuestionText, tr.questionText, '\n\n'),
      renderedSteps: combinedSteps,
      answerRemark: combineText(item.answerRemark, tr.answerRemark, ' • ') || undefined,
      eli5Spec: combinedEli5,
      socraticHints: combinedSocratic,
      optionLabels: Object.keys(combinedOptionLabels).length > 0 ? combinedOptionLabels : undefined
    };
  }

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

  let socraticHints: SocraticHintsSpec | undefined = item.socraticHints;
  if (item.socraticHints && tr.socraticHints) {
    socraticHints = {
      nudge: tr.socraticHints.nudge || item.socraticHints.nudge,
      conceptClue: tr.socraticHints.conceptClue || item.socraticHints.conceptClue,
      derivationBlueprint:
        tr.socraticHints.derivationBlueprint || item.socraticHints.derivationBlueprint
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
    socraticHints,
    playgroundSpec,
    optionLabels: tr.optionLabels
  };
}
