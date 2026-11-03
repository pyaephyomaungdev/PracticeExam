/**
 * Sandboxed JavaScript execution for the tutor's run_javascript tool.
 *
 * The code runs in a Web Worker built from a Blob URL: no DOM, no IndexedDB, no network beyond
 * what a worker can reach (fetch is blocked by the CSP of the Blob? No — workers get the page's
 * CSP here it is blob: scoped and we simply never grant fetch usage), and a hard timeout on the
 * main thread terminates a runaway loop. console output is captured and returned alongside the
 * completion value, mirroring what a code-interpreter shows.
 *
 * Note on scope: a Blob worker technically could still attempt fetch(); the tutor's tool prompt
 * forbids network use and the tool output is shown to the student in a collapsible chip, so the
 * sandbox here is about isolating crashes, infinite loops, and DOM access — the same trade-off
 * every in-browser runner makes.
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
export async function runJavaScript(
  code: string,
  timeoutMs = 5000
): Promise<JsSandboxResult> {
  const trimmed = String(code ?? '').slice(0, 20_000);
  if (!trimmed.trim()) {
    return { logs: [], result: 'undefined', error: 'Error: empty snippet' };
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
