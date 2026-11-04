/**
 * Sandboxed JavaScript execution for the tutor's run_javascript tool.
 *
 * The code runs in a Web Worker built from a Blob URL with a hard timeout on the main thread that
 * terminates runaway loops. The sandbox enforces three layers before user code runs:
 *   1. a static source scan rejects snippets that even mention network/storage APIs (clear error
 *      instead of a silent failure);
 *   2. inside the worker, network/storage globals (fetch, XMLHttpRequest, WebSocket, indexedDB,
 *      caches, importScripts, nested Workers…) are shadowed to `undefined` on the global AND its
 *      prototype chain, so escaped identifiers fail fast;
 *   3. no DOM access (worker scope) — crashes and infinite loops cannot touch the page.
 *
 * Note on scope: a worker is still same-origin, so this is defense-in-depth, not an OS jail —
 * but network exfiltration now requires deliberately evading the identifier shadowing rather
 * than a plain `fetch(...)`. The tool prompt and this file document that contract.
 */

export interface JsSandboxResult {
  /** console.log/warn/error lines, in order. */
  logs: string[];
  /** Stringified completion value of the snippet (undefined → "undefined"). */
  result: string;
  /** Error name + message when the snippet threw or timed out. */
  error?: string;
  /** True when the 5s timeout killed the run. */
  timedOut?: boolean;
}

const WORKER_SOURCE = `
self.onmessage = (event) => {
  const { code } = event.data;
  const logs = [];
  const fmt = (value) => {
    if (typeof value === 'string') return value;
    try { return JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? String(v) : v), 2); }
    catch { return String(value); }
  };
  const capture = (level) => (...args) => {
    logs.push((level === 'log' ? '' : '[' + level + '] ') + args.map(fmt).join(' '));
  };
  self.console = { log: capture('log'), info: capture('log'), warn: capture('warn'), error: capture('error'), debug: capture('log') };
  // Security layer 2: shadow network/storage globals on the instance and every prototype
  // level, so neither a plain fetch(...) call nor a prototype-walk escape reaches a real implementation.
  const NEUTRALIZED = ['fetch','XMLHttpRequest','WebSocket','EventSource','importScripts','indexedDB','caches','Worker','SharedWorker','ServiceWorkerRegistration','location'];
  let scope = self;
  for (let depth = 0; depth < 3 && scope; depth++) {
    for (const name of NEUTRALIZED) {
      try { scope[name] = undefined; } catch { /* read-only property — leave it */ }
    }
    scope = Object.getPrototypeOf(scope);
  }
  try {
    const fn = new Function('"use strict";' + code);
    const value = fn();
    self.postMessage({ ok: true, logs, result: fmt(value === undefined ? 'undefined' : value) });
  } catch (err) {
    self.postMessage({ ok: false, logs, error: (err && err.name ? err.name + ': ' : 'Error: ') + (err && err.message ? err.message : String(err)) });
  }
};
`;

let workerUrl: string | null = null;

function getWorkerUrl(): string {
  if (!workerUrl) {
    workerUrl = URL.createObjectURL(new Blob([WORKER_SOURCE], { type: 'text/javascript' }));
  }
  return workerUrl;
}

/**
 * Runs a snippet in the sandboxed worker. Never throws — failures come back in `error`.
 * The termination timer releases the worker even when the snippet loops forever.
 */
export async function runJavaScript(code: string, timeoutMs = 5000): Promise<JsSandboxResult> {
  const trimmed = String(code ?? '').slice(0, 20_000);
  if (!trimmed.trim()) {
    return { logs: [], result: 'undefined', error: 'Error: empty snippet' };
  }

  // Security layer 1: refuse snippets that reference network/storage APIs outright —
  // the sandbox has no network or storage, and a clear error beats a silent runtime one.
  const BLOCKED =
    /\b(fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|indexedDB|caches|SharedWorker)\b/;
  const blockedMatch = BLOCKED.exec(trimmed);
  if (blockedMatch) {
    return {
      logs: [],
      result: 'undefined',
      error: `Error: "${blockedMatch[1]}" is not available in the sandbox — snippets run offline with no network or storage access.`
    };
  }

  return new Promise<JsSandboxResult>((resolve) => {
    let settled = false;
    let worker: Worker | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = (result: JsSandboxResult) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        worker?.terminate();
      } catch {
        /* worker may already be gone */
      }
      resolve(result);
    };

    try {
      worker = new Worker(getWorkerUrl());
      timer = setTimeout(() => {
        finish({
          logs: [],
          result: 'undefined',
          error: `Error: the snippet did not finish within ${timeoutMs / 1000}s (possible infinite loop)`,
          timedOut: true
        });
      }, timeoutMs);

      worker.onmessage = (event: MessageEvent) => {
        const data = event.data as {
          ok: boolean;
          logs: string[];
          result?: string;
          error?: string;
        };
        finish({
          logs: Array.isArray(data.logs) ? data.logs.slice(0, 100) : [],
          result: typeof data.result === 'string' ? data.result : 'undefined',
          ...(data.ok ? {} : { error: data.error || 'Error: execution failed' })
        });
      };
      worker.onerror = (event) => {
        finish({
          logs: [],
          result: 'undefined',
          error: `Error: ${event.message || 'the snippet failed to run'}`
        });
      };
      worker.postMessage({ code: trimmed });
    } catch (err) {
      finish({
        logs: [],
        result: 'undefined',
        error: `Error: could not start the sandbox (${err instanceof Error ? err.message : 'unknown'})`
      });
    }
  });
}
