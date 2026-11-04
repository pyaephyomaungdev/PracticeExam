import { describe, expect, it } from 'vitest';
import { cn } from './utils';

/**
 * Reported: text inside small chips rendered oversized and clipped by its pill.
 *
 * Cause: `text-caption` / `text-micro` are this project's font-size steps, but `text-*` is
 * ambiguous to tailwind-merge, which guesses *colour*. It therefore dropped `text-caption`
 * whenever a colour class like `text-pencil` sat beside it, and the element inherited 16px.
 */
describe('cn — project font-size steps', () => {
  it('keeps text-caption when a text colour is also present', () => {
    expect(cn('text-caption text-pencil')).toBe('text-caption text-pencil');
    expect(cn('text-pencil text-caption')).toBe('text-pencil text-caption');
  });

  it('keeps text-micro alongside a colour', () => {
    expect(cn('text-micro text-muted')).toBe('text-micro text-muted');
  });

  it('does not break real colour override behaviour', () => {
    // Two colours still collapse to the last one.
    expect(cn('text-pencil text-magenta')).toBe('text-magenta');
    // Two sizes still collapse to the last one.
    expect(cn('text-xs text-caption')).toBe('text-caption');
    expect(cn('text-caption text-xs')).toBe('text-xs');
  });

  it('survives a realistic chip class list', () => {
    const merged = cn(
      'h-6 px-1.5 font-mono-code text-caption font-bold border whitespace-nowrap',
      'bg-white border-hairline text-pencil hover:border-ink'
    );
    expect(merged).toContain('text-caption');
    expect(merged).toContain('text-pencil');
  });
});
