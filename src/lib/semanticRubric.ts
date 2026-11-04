/**
 * Offline short-answer grading against a keyword/synonym rubric.
 *
 * Deterministic: no model call at grading time. A later optional "AI re-check" button
 * can sit on top of this without changing the stored mark.
 */

import type { RubricKeyword } from '../db/database';

export interface RubricMatch {
  keyword: string;
  matched: boolean;
  matchedVia?: string;
  weight: number;
}

export interface RubricScore {
  /** 0..1 of total weight, or 0 when minKeywords is unmet. */
  ratio: number;
  matches: RubricMatch[];
  matchedCount: number;
  totalWeight: number;
  earnedWeight: number;
}

function normalizeHaystack(raw: unknown): string {
  return String(raw ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s.+-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function escapeRegExp(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function includesTerm(haystack: string, term: string): boolean {
  const t = term.trim().toLowerCase();
  if (!t) return false;
  if (/\s/.test(t) || /[^\p{L}\p{N}]/u.test(t)) {
    return haystack.includes(t);
  }
  return new RegExp(`\\b${escapeRegExp(t)}\\b`, 'iu').test(haystack);
}

export function matchSemanticRubric(
  text: unknown,
  rubric: RubricKeyword[] | undefined
): RubricMatch[] {
  const haystack = normalizeHaystack(text);
  return (rubric ?? []).map((row) => {
    const weight = Number.isFinite(row.weight) ? row.weight : 1;
    const terms = [row.keyword, ...(row.synonyms ?? [])]
      .map((t) => String(t ?? '').trim())
      .filter(Boolean);
    for (const term of terms) {
      if (includesTerm(haystack, term)) {
        return { keyword: row.keyword, matched: true, matchedVia: term, weight };
      }
    }
    return { keyword: row.keyword, matched: false, weight };
  });
}

export function scoreSemanticRubric(
  text: unknown,
  rubric: RubricKeyword[] | undefined,
  minKeywords?: number
): RubricScore {
  const matches = matchSemanticRubric(text, rubric);
  const matchedCount = matches.filter((m) => m.matched).length;
  const totalWeight = matches.reduce((sum, m) => sum + Math.max(0, m.weight), 0);
  const earnedWeight = matches.reduce((sum, m) => sum + (m.matched ? Math.max(0, m.weight) : 0), 0);
  if (matches.length === 0 || totalWeight <= 0) {
    return { ratio: 0, matches, matchedCount, totalWeight: 0, earnedWeight: 0 };
  }
  if (typeof minKeywords === 'number' && minKeywords > 0 && matchedCount < minKeywords) {
    return { ratio: 0, matches, matchedCount, totalWeight, earnedWeight: 0 };
  }
  return {
    ratio: Math.max(0, Math.min(1, earnedWeight / totalWeight)),
    matches,
    matchedCount,
    totalWeight,
    earnedWeight
  };
}
