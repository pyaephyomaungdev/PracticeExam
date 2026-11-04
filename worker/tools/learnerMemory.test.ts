import { describe, expect, it } from 'vitest';
import { HttpError } from './guards';
import { buildCondensePrompt, sanitizeCondenseMemoryRequest } from './learnerMemory';

describe('sanitizeCondenseMemoryRequest', () => {
  it('accepts a well-formed request and clamps oversized fields', () => {
    const req = sanitizeCondenseMemoryRequest({
      previousSummary: 'Old summary.',
      entries: [{ topic: 'Quadratics', note: 'Forgets the negative root' }],
      model: 'google/gemini-2.5-flash-lite'
    });
    expect(req.previousSummary).toBe('Old summary.');
    expect(req.entries).toEqual([{ topic: 'Quadratics', note: 'Forgets the negative root' }]);
    expect(req.model).toBe('google/gemini-2.5-flash-lite');
  });

  it('caps the entry list and drops incomplete entries individually', () => {
    const entries: unknown[] = Array.from({ length: 60 }, (_, i) => ({
      topic: `t${i}`,
      note: `n${i}`
    }));
    entries.push({ topic: '', note: 'no topic' }, { topic: 't', note: '' }, null);
    const req = sanitizeCondenseMemoryRequest({ entries });
    expect(req.entries).toHaveLength(40);
    expect(req.entries.every((e) => e.topic && e.note)).toBe(true);
  });

  it('rejects a request with no usable entries', () => {
    expect(() => sanitizeCondenseMemoryRequest({ entries: [] })).toThrow(HttpError);
    expect(() => sanitizeCondenseMemoryRequest({ entries: [{ topic: '', note: '' }] })).toThrow(
      HttpError
    );
    expect(() => sanitizeCondenseMemoryRequest(null)).toThrow(HttpError);
    expect(() => sanitizeCondenseMemoryRequest('nope')).toThrow(HttpError);
  });

  it('treats a blank previous summary as absent', () => {
    const req = sanitizeCondenseMemoryRequest({
      previousSummary: '   ',
      entries: [{ topic: 't', note: 'n' }]
    });
    expect(req.previousSummary).toBeUndefined();
  });
});

describe('buildCondensePrompt', () => {
  it('wraps entries as topic-tagged lines', () => {
    const { userPrompt } = buildCondensePrompt([{ topic: 'Quadratics', note: 'Forgets ±root' }]);
    expect(userPrompt).toContain('<entries>');
    expect(userPrompt).toContain('- [Quadratics] Forgets ±root');
  });

  it('includes the previous summary alongside the new entries when present', () => {
    const { userPrompt } = buildCondensePrompt(
      [{ topic: 'T', note: 'N' }],
      'Existing summary text.'
    );
    expect(userPrompt).toContain('<previous_summary>');
    expect(userPrompt).toContain('Existing summary text.');
    expect(userPrompt).toContain('<new_entries>');
  });

  it("instructs the model to keep the entries' language and reply with JSON", () => {
    const { systemPrompt } = buildCondensePrompt([{ topic: 'T', note: 'N' }]);
    expect(systemPrompt).toContain('"summary"');
    expect(systemPrompt.toLowerCase()).toContain('language');
  });
});
