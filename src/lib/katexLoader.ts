/**
 * Shared lazy KaTeX loader (PERF-05).
 *
 * KaTeX is a ~262 kB dependency used by math rendering (MathText) and the printed-paper
 * export. Loading it eagerly put `vendor-math` in the first-paint graph of every page.
 * This loader turns it into one on-demand dynamic import shared by both consumers:
 *
 * - `loadKatex()` starts (or joins) the single import and resolves when ready;
 * - `getKatex()` returns the module (null until loaded) for synchronous render paths;
 * - `subscribeKatex`/`getKatexVersion` drive `useSyncExternalStore` so components re-render
 *   the moment the module lands.
 */

// The self-hosted KaTeX stylesheet is imported eagerly in src/main.tsx (fonts fetch on use);
// only the 262 kB JS module is lazy here (PERF-05).

type KatexModule = (typeof import('katex'))['default'];

let loaded: KatexModule | null = null;
let version = 0;
let loadPromise: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function loadKatex(): Promise<void> {
  if (loaded) return Promise.resolve();
  loadPromise ??= import('katex')
    .then((m) => {
      loaded = m.default;
      version += 1;
      for (const listener of listeners) listener();
    })
    .catch((err) => {
      // Allow a retry on the next loadKatex() call instead of caching the failure forever.
      loadPromise = null;
      throw err;
    });
  return loadPromise;
}

export function getKatex(): KatexModule | null {
  return loaded;
}

export function getKatexVersion(): number {
  return version;
}

export function subscribeKatex(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
