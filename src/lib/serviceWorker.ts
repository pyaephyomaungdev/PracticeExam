/**
 * Registers the offline app-shell service worker.
 *
 * Exam data already lives in IndexedDB, so this only makes the *app shell* available offline.
 * Registration is skipped during development because Vite's HMR + a caching worker fight each other.
 */
export function registerServiceWorker(): void {
  if (import.meta.env.DEV) return;
  if (typeof window === 'undefined') return;
  if (!('serviceWorker' in navigator)) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((err) => {
      // Not fatal: the app still works online if registration is blocked.
      console.warn('Offline cache unavailable:', err);
    });
  });
}
