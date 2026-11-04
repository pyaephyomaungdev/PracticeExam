import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * `text-caption` and `text-micro` are this project's own font-size steps (see `index.css`), but
 * tailwind-merge cannot know that: `text-*` is ambiguous, and it guesses *colour*. So
 * `cn('text-caption text-pencil')` dropped `text-caption` and the element fell back to the
 * inherited 16px — which is why small chips rendered oversized and clipped inside their pills.
 *
 * Declaring them in the font-size group makes merge treat them as sizes, so a colour class beside
 * them no longer wins by accident.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'font-size': ['text-caption', 'text-micro']
    }
  }
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export async function safeFetchJson<T = any>(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{ ok: boolean; status: number; data: T; error?: string }> {
  try {
    const resp = await fetch(input, init);
    const text = await resp.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { error: text.slice(0, 300) || `HTTP ${resp.status} ${resp.statusText}` };
    }
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        data,
        error:
          data.error ||
          `Server returned HTTP ${resp.status}${resp.statusText ? ` (${resp.statusText})` : ''}`
      };
    }
    return { ok: true, status: resp.status, data };
  } catch (netErr: any) {
    return {
      ok: false,
      status: 0,
      data: {} as T,
      error: netErr?.message || 'Network request failed'
    };
  }
}
