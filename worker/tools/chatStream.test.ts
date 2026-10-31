import { describe, expect, it } from 'vitest';
import { parseOpenRouterStreamLine } from './studyChat';

/**
 * Guards the streaming frame format.
 *
 * If this parser silently returns null for every frame, the student sees a permanently empty
 * reply — a failure mode that looks like "the tutor is broken" rather than a parsing bug.
 */
describe('parseOpenRouterStreamLine', () => {
  const delta = (text: string) =>
    `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}`;

  it('extracts a content delta', () => {
    expect(parseOpenRouterStreamLine(delta('Hello'))).toMatchObject({ delta: 'Hello' });
  });

  it('detects the [DONE] terminator', () => {
    expect(parseOpenRouterStreamLine('data: [DONE]')).toEqual({ done: true });
  });

  it('ignores non-data lines and blanks', () => {
    expect(parseOpenRouterStreamLine('')).toBeNull();
    expect(parseOpenRouterStreamLine(': keepalive')).toBeNull();
    expect(parseOpenRouterStreamLine('event: message')).toBeNull();
    expect(parseOpenRouterStreamLine('data:')).toBeNull();
  });

  it('reads the model name from a frame', () => {
    const line = `data: ${JSON.stringify({
      model: 'google/gemini-2.5-flash',
      choices: [{ delta: { content: 'x' } }]
    })}`;
    expect(parseOpenRouterStreamLine(line)?.model).toBe('google/gemini-2.5-flash');
  });

  it('reads the cost when the provider reports usage', () => {
    const line = `data: ${JSON.stringify({
      choices: [{ delta: { content: '' } }],
      usage: { cost: 0.0012 }
    })}`;
    expect(parseOpenRouterStreamLine(line)?.cost).toBeCloseTo(0.0012);
  });

  it('treats finish_reason as done', () => {
    const line = `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}`;
    expect(parseOpenRouterStreamLine(line)?.done).toBe(true);
  });

  it('returns no delta for an empty content field', () => {
    const line = `data: ${JSON.stringify({ choices: [{ delta: { content: '' } }] })}`;
    expect(parseOpenRouterStreamLine(line)?.delta).toBeUndefined();
  });

  it('survives malformed JSON without throwing', () => {
    expect(() => parseOpenRouterStreamLine('data: {not json')).not.toThrow();
    expect(parseOpenRouterStreamLine('data: {not json')).toBeNull();
  });

  it('tolerates leading whitespace', () => {
    expect(parseOpenRouterStreamLine(`   ${delta('x')}`)).toMatchObject({ delta: 'x' });
  });

  it('keeps multi-byte (Burmese) characters intact', () => {
    expect(parseOpenRouterStreamLine(delta('ဖန်ရှင်များ'))).toMatchObject({
      delta: 'ဖန်ရှင်များ'
    });
  });
});
