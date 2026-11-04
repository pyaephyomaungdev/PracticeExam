import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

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
