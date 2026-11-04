import { describe, expect, it } from 'vitest';
import { HttpError } from './guards';
import {
  buildChatToolsPromptAddendum,
  CHAT_TOOLS,
  isChatToolName,
  sanitizeChatToolCalls,
  sanitizeChatWebSearch
} from './chatTools';

describe('CHAT_TOOLS schemas', () => {
  it('declares every client-executed tool', () => {
    const names = CHAT_TOOLS.map((t) => t.function.name);
    expect(names).toEqual([
      'web_search',
      'calculator',
      'run_javascript',
      'lookup_bank',
      'create_artifact',
      'read_webpage',
      'youtube_transcript',
      'formula_sheet',
      'save_flashcard'
    ]);
    for (const tool of CHAT_TOOLS) {
      expect(Object.keys(tool.function.parameters.properties ?? {})).not.toHaveLength(0);
    }
  });

  it('generates the prompt addendum from the registry, so new tools ride along', () => {
    const addendum = buildChatToolsPromptAddendum();
    for (const name of ['read_webpage', 'youtube_transcript', 'formula_sheet', 'save_flashcard']) {
      expect(addendum).toContain(name);
    }
  });
});

describe('sanitizeChatToolCalls', () => {
  it('keeps valid calls with known names', () => {
    const calls = sanitizeChatToolCalls([
      { id: 'call_1', function: { name: 'calculator', arguments: '{"expression":"2+2"}' } },
      {
        id: 'call_2',
        function: { name: 'web_search', arguments: '{"query":"MATH 1201 syllabus"}' }
      }
    ]);
    expect(calls).toEqual([
      { id: 'call_1', name: 'calculator', argsJson: '{"expression":"2+2"}' },
      { id: 'call_2', name: 'web_search', argsJson: '{"query":"MATH 1201 syllabus"}' }
    ]);
  });

  it('drops unknown tools, duplicate ids, and malformed entries', () => {
    const calls = sanitizeChatToolCalls([
      { id: 'a', function: { name: 'delete_everything', arguments: '{}' } },
      { id: 'b', function: { name: 'calculator', arguments: '{}' } },
      { id: 'b', function: { name: 'calculator', arguments: '{"expression":"1"}' } },
      { id: 'c', function: { name: 'calculator' } },
      null,
      { id: 'd' }
    ]);
    expect(calls).toEqual([{ id: 'b', name: 'calculator', argsJson: '{}' }]);
  });

  it('caps the number of calls per turn and the argument size', () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      id: `call_${i}`,
      function: { name: 'calculator', arguments: '{"expression":"1"}' }
    }));
    expect(sanitizeChatToolCalls(many)).toHaveLength(6);

    const huge = {
      id: 'x',
      function: { name: 'run_javascript', arguments: `{"code":"${'a'.repeat(40000)}"}` }
    };
    expect(sanitizeChatToolCalls([huge])[0].argsJson.length).toBeLessThanOrEqual(30000);
  });

  it('accepts fragments streamed as argsJson instead of OpenRouter shape', () => {
    expect(
      sanitizeChatToolCalls([{ id: 'z', argsJson: '{"expression":"1+1"}', name: 'calculator' }])
    ).toEqual([{ id: 'z', name: 'calculator', argsJson: '{"expression":"1+1"}' }]);
  });
});

describe('sanitizeChatWebSearch', () => {
  it('returns a cleaned single-line query', () => {
    expect(sanitizeChatWebSearch({ query: '  linear\nalgebra  basis  ' })).toBe(
      'linear algebra basis'
    );
  });

  it('rejects empty or malformed bodies', () => {
    expect(() => sanitizeChatWebSearch({ query: '   ' })).toThrow(HttpError);
    expect(() => sanitizeChatWebSearch({})).toThrow(HttpError);
    expect(() => sanitizeChatWebSearch(null)).toThrow(HttpError);
  });
});

describe('tool prompt addendum', () => {
  it('names every tool and bounds the rounds', () => {
    const addendum = buildChatToolsPromptAddendum();
    for (const name of [
      'web_search',
      'calculator',
      'run_javascript',
      'lookup_bank',
      'create_artifact'
    ]) {
      expect(addendum).toContain(name);
    }
    expect(addendum).toContain('three tool rounds');
  });

  it('isChatToolName guards the union', () => {
    expect(isChatToolName('calculator')).toBe(true);
    expect(isChatToolName('rm_rf')).toBe(false);
    expect(isChatToolName(42)).toBe(false);
  });
});
