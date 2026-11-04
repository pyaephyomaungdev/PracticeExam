import { describe, it, expect } from 'vitest';
import { extractResponsesOutput, RESEARCH_EXCLUDED_DOMAINS } from './webSearchTool';

describe('extractResponsesOutput', () => {
  it('reads text and url citations from a Responses API message', () => {
    const { text, citations } = extractResponsesOutput({
      output: [
        {
          type: 'message',
          content: [
            {
              type: 'output_text',
              text: '{"digest":"x","sources":[]}',
              annotations: [
                {
                  type: 'url_citation',
                  url: 'https://math.libretexts.org/a',
                  title: 'LibreTexts',
                  content: 'excerpt'
                }
              ]
            }
          ]
        }
      ]
    });
    expect(text).toBe('{"digest":"x","sources":[]}');
    expect(citations).toEqual([
      { title: 'LibreTexts', url: 'https://math.libretexts.org/a', snippet: 'excerpt' }
    ]);
  });

  it('accepts nested url_citation objects and prefers output_text when present', () => {
    const { text, citations } = extractResponsesOutput({
      output_text: 'hello',
      output: [
        {
          type: 'message',
          content: [
            {
              type: 'output_text',
              text: 'ignored',
              annotations: [
                {
                  type: 'url_citation',
                  url_citation: { url: 'https://openstax.org/x', title: 'OpenStax' }
                }
              ]
            }
          ]
        }
      ]
    });
    expect(text).toBe('hello');
    expect(citations[0].url).toBe('https://openstax.org/x');
  });

  it('ignores non-message items and non-citation annotations', () => {
    const { citations } = extractResponsesOutput({
      output: [
        { type: 'web_search_call' },
        {
          type: 'message',
          content: [{ type: 'output_text', annotations: [{ type: 'file_citation', url: 'x' }] }]
        }
      ]
    });
    expect(citations).toEqual([]);
  });

  it('excludes answer-sharing sites from research', () => {
    expect(RESEARCH_EXCLUDED_DOMAINS).toContain('studypool.com');
    expect(RESEARCH_EXCLUDED_DOMAINS).toContain('docsity.com');
  });
});
