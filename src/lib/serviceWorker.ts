import { useSyncExternalStore } from 'react';

/**
 * Registers the offline app-shell service worker and reports, in plain states, whether this
 * device can open the app without a connection.
 *
 * Exam data already lives in IndexedDB, so the worker only makes the *app itself* available
 * offline. Registration is skipped during development because Vite's HMR and a caching worker
 * fight each other.
 *
 * States:
 *  - `unsupported`   no service worker (dev build, old browser, blocked by the browser)
 *  - `installing`    first visit: the app is still being saved for offline use
 *  - `ready`         a worker controls this page and nothing newer is waiting
 *  - `update-ready`  a newer build is installed; it takes over after `applyUpdate()`
 *  - `error`         registration or the first install failed
 */
export type OfflineStatus = 'unsupported' | 'installing' | 'ready' | 'update-ready' | 'error';

const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000;

function supported(): boolean {
  return !import.meta.env.DEV && typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
}

function initialStatus(): OfflineStatus {
  if (!supported()) return 'unsupported';
  return navigator.serviceWorker.controller ? 'ready' : 'installing';
}

let status: OfflineStatus = initialStatus();
const listeners = new Set<() => void>();
let registration: ServiceWorkerRegistration | null = null;
let registerRequested = false;
let lastUpdateCheck = 0;

function setStatus(next: OfflineStatus): void {
  if (next === status) return;
  status = next;
  listeners.forEach((listener) => listener());
}

export function getOfflineStatus(): OfflineStatus {
  return status;
}

export function subscribeOfflineStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Re-renders when the offline state changes (Settings row, update strip). */
export function useOfflineStatus(): OfflineStatus {
  return useSyncExternalStore(subscribeOfflineStatus, getOfflineStatus, () => 'unsupported');
}

function trackInstalling(worker: ServiceWorker): void {
  worker.addEventListener('statechange', () => {
    if (worker.state === 'installed') {
      // A controller means an older build is running this page, so the new one waits.
      setStatus(navigator.serviceWorker.controller ? 'update-ready' : 'ready');
    } else if (worker.state === 'activated' && status === 'installing') {
      setStatus('ready');
    } else if (worker.state === 'redundant' && status === 'installing') {
      setStatus('error');
    }
  });
}

function watchRegistration(reg: ServiceWorkerRegistration): void {
  registration = reg;
  const controlled = Boolean(navigator.serviceWorker.controller);
  if (reg.waiting && controlled) {
    setStatus('update-ready');
  } else if (reg.installing) {
    if (!controlled) setStatus('installing');
    trackInstalling(reg.installing);
  } else if (reg.active) {
    setStatus('ready');
  }
  reg.addEventListener('updatefound', () => {
    const worker = reg.installing;
    if (!worker) return;
    if (!navigator.serviceWorker.controller) setStatus('installing');
    trackInstalling(worker);
  });
}

/** Idempotent. Call it from the app shell; marketing visitors never download the offline cache. */
export function registerServiceWorker(): void {
  if (!supported() || registerRequested) return;
  registerRequested = true;

  const start = () => {
    navigator.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        // Some embedded browsers and test harnesses block workers without rejecting.
        if (reg) watchRegistration(reg);
        else setStatus('unsupported');
      })
      .catch((err) => {
        // Not fatal: the app still works online if registration is blocked.
        console.warn('Offline cache unavailable:', err);
        setStatus('error');
      });

    // Phones keep a tab open for days. Look for a new build when the student comes back.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !registration) return;
      const now = Date.now();
      if (now - lastUpdateCheck < UPDATE_CHECK_INTERVAL_MS) return;
      lastUpdateCheck = now;
      registration.update().catch(() => {});
    });
  };

  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}

/** Switches to the waiting build and reloads once it controls the page. */
export function applyUpdate(): void {
  const waiting = registration?.waiting;
  if (!waiting) {
    window.location.reload();
    return;
  }
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return;
    reloaded = true;
    window.location.reload();
  });
  waiting.postMessage({ type: 'SKIP_WAITING' });
}
