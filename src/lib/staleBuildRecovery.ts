/**
 * Self-healing for stale builds.
 *
 * A tab opened before a redeploy still references content-hashed chunks that no
 * longer exist. Cloudflare Pages answers those requests with the SPA shell
 * (200, text/html), so the dynamic import fails with a MIME-type error and the
 * app hangs on its loading screen forever. Reloading once fetches the fresh
 * shell and the matching chunks, so a stale tab repairs itself instead.
 */

const RELOAD_GUARD_KEY = 'practiceexam:stale-build-reload-at';
const RELOAD_COOLDOWN_MS = 10_000;

function isDynamicImportFailure(reason: unknown): boolean {
  const message = reason instanceof Error ? reason.message : String(reason ?? '');
  // Chrome, Firefox and Safari word this failure differently.
  return /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed/i.test(
    message
  );
}

function reloadIntoFreshBuild(): void {
  // An offline reload cannot fetch anything new, so retrying would just loop.
  if (!navigator.onLine) return;
  try {
    const lastAt = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) ?? 0);
    if (Number.isFinite(lastAt) && Date.now() - lastAt < RELOAD_COOLDOWN_MS) {
      return;
    }
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // Storage is blocked or full. Without a stored guard a reload could loop, so stay put.
    return;
  }
  window.location.reload();
}

export function installStaleBuildRecovery(): void {
  if (import.meta.env.DEV) return;
  if (typeof window === 'undefined') return;

  // The guard is not cleared on boot: the timestamp cooldown alone re-arms recovery. Clearing
  // it here let a chunk that keeps failing while online reload the tab forever.

  // Vite dispatches this when a chunk's modulepreload dependencies fail.
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    reloadIntoFreshBuild();
  });

  // Bare `import()` rejections from the route loaders outside React.lazy.
  window.addEventListener('unhandledrejection', (event) => {
    if (isDynamicImportFailure(event.reason)) {
      event.preventDefault();
      reloadIntoFreshBuild();
    }
  });
}
