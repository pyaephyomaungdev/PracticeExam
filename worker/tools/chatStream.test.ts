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

/* -------------------------------------------------------------------------- */
/* Reply language                                                             */
/* -------------------------------------------------------------------------- */

import {
  detectMessageLanguage,
  resolveReplyLanguage,
  buildStudyChatSystemPrompt
} from './studyChat';

describe('detectMessageLanguage', () => {
  it('detects Burmese', () => {
    expect(detectMessageLanguage('အပုဒ်မှားနေသလိုပဲ k ကိုရှာခိုင်းတဲ့အပုဒ်နော်')).toBe('my');
  });

  it('detects Burmese mixed with English technical terms', () => {
    expect(detectMessageLanguage('slope ကို ဘယ်လိုရှာလဲ')).toBe('my');
  });

  it('detects English', () => {
    expect(detectMessageLanguage('Why is the answer 1820 J?')).toBe('en');
  });

  it('returns null for empty or symbol-only input', () => {
    expect(detectMessageLanguage('')).toBeNull();
    expect(detectMessageLanguage('   ')).toBeNull();
    expect(detectMessageLanguage('123 + 456')).toBeNull();
  });
});

describe('resolveReplyLanguage', () => {
  it("lets the student's own language win over the UI language (the reported bug)", () => {
    // UI is English, but the student asked in Burmese: the reply must be Burmese.
    expect(resolveReplyLanguage('en', 'ဒီမေးခွန်းကို ရှင်းပြပါ')).toBe('my');
  });

  it('falls back to the UI language when the message has no letters', () => {
    expect(resolveReplyLanguage('my', '123')).toBe('my');
    expect(resolveReplyLanguage('both', '123')).toBe('both');
    expect(resolveReplyLanguage('en', '123')).toBe('en');
  });

  it('switches back to English when the student writes in English', () => {
    expect(resolveReplyLanguage('my', 'Explain this in English please')).toBe('en');
  });

  it('defaults to English with no message and no UI language', () => {
    expect(resolveReplyLanguage('', undefined)).toBe('en');
  });
});

describe('system prompt language rule', () => {
  it('instructs a Burmese answer when the student asked in Burmese', () => {
    const prompt = buildStudyChatSystemPrompt(
      { bankTitle: 'B', displayLanguage: 'en' },
      'ဒီမေးခွန်းကို ရှင်းပြပါ'
    );
    expect(prompt).toContain('formal, polite Burmese');
  });

  it('instructs an English answer when the student asked in English', () => {
    const prompt = buildStudyChatSystemPrompt(
      { bankTitle: 'B', displayLanguage: 'my' },
      'Explain this question'
    );
    expect(prompt).toContain('academic English');
  });

  it('honours the display language when there is no message yet', () => {
    const prompt = buildStudyChatSystemPrompt({ bankTitle: 'B', displayLanguage: 'my' });
    expect(prompt).toContain('formal, polite Burmese');
  });
});

describe('parseOpenRouterStreamLine — tool calls', () => {
  it('extracts tool_call deltas, ids, names and argument chunks', () => {
    const first = parseOpenRouterStreamLine(
      'data: ' +
        JSON.stringify({
          choices: [
            {
              delta: {
                tool_calls: [
                  { index: 0, id: 'call_9', function: { name: 'calculator', arguments: '{"expr' } }
                ]
              }
            }
          ]
        })
    );
    expect(first?.toolDeltas).toEqual([
      { index: 0, id: 'call_9', name: 'calculator', argsChunk: '{"expr' }
    ]);

    const second = parseOpenRouterStreamLine(
      'data: ' +
        JSON.stringify({
          choices: [
            { delta: { tool_calls: [{ index: 0, function: { arguments: 'ession":"2+2"}' } }] } }
          ]
        })
    );
    expect(second?.toolDeltas).toEqual([
      { index: 0, id: undefined, name: undefined, argsChunk: 'ession":"2+2"}' }
    ]);
  });

  it('flags the tool_calls finish reason', () => {
    const parsed = parseOpenRouterStreamLine(
      'data: ' +
        JSON.stringify({
          choices: [{ delta: {}, finish_reason: 'tool_calls' }]
        })
    );
    expect(parsed?.done).toBe(true);
    expect(parsed?.finishReason).toBe('tool_calls');
  });

  it('returns null toolDeltas on plain text deltas', () => {
    const parsed = parseOpenRouterStreamLine(
      'data: ' + JSON.stringify({ choices: [{ delta: { content: 'hello' } }] })
    );
    expect(parsed?.delta).toBe('hello');
    expect(parsed?.toolDeltas).toBeUndefined();
  });
});

/**
 * Reasoning models (common among free endpoints) stream their thinking separately.
 *
 * Before this was parsed, a model that thought first and answered second looked fine by luck, and
 * one that spent its whole budget thinking looked like a broken request with no explanation.
 */
describe('parseOpenRouterStreamLine — reasoning and in-stream errors', () => {
  it('reads a reasoning delta without mistaking it for the answer', () => {
    const parsed = parseOpenRouterStreamLine(
      'data: ' +
        JSON.stringify({ choices: [{ delta: { reasoning: 'Let me expand the bracket…' } }] })
    );
    expect(parsed?.reasoning).toBe('Let me expand the bracket…');
    expect(parsed?.delta).toBeUndefined();
  });

  it('keeps reasoning and content separate in the same frame', () => {
    const parsed = parseOpenRouterStreamLine(
      'data: ' +
        JSON.stringify({ choices: [{ delta: { reasoning: 'thinking', content: 'Answer: 4' } }] })
    );
    expect(parsed?.reasoning).toBe('thinking');
    expect(parsed?.delta).toBe('Answer: 4');
  });

  it('surfaces an error carried inside a 200 stream (mid-stream rate limit)', () => {
    // A rate limit that lands after the headers arrive is an SSE frame, not an HTTP status.
    const parsed = parseOpenRouterStreamLine(
      'data: ' +
        JSON.stringify({
          error: { code: 429, message: 'Rate limit exceeded' },
          choices: [{ delta: { content: '' }, finish_reason: 'error' }]
        })
    );
    expect(parsed?.errorMessage).toBe('Rate limit exceeded');
    expect(parsed?.finishReason).toBe('error');
    expect(parsed?.truncated).toBeUndefined();
  });

  it('ignores an absent reasoning field on ordinary frames', () => {
    const parsed = parseOpenRouterStreamLine(
      'data: ' + JSON.stringify({ choices: [{ delta: { content: 'x' } }] })
    );
    expect(parsed?.reasoning).toBeUndefined();
    expect(parsed?.errorMessage).toBeUndefined();
  });
});
