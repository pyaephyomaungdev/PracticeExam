import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatMarkdown } from './ChatMarkdown';
import type { ChatVisual } from '../lib/chatVisuals';

/**
 * End-to-end for the reported bug: a real tutor reply whose checkpoint JSON contained `\circ`.
 * `JSON.parse` threw, the fence fell back to text, and the student saw the raw JSON above an
 * empty CODE box instead of the Quick Check widget. This renders the same reply through the
 * real component tree.
 */
const reportedReply = [
  'ဒီမှာ ပေါင်းစပ်ဖန်ရှင် (Composite Function) ကို လေ့ကျင့်ကြည့်ရအောင်။',
  '',
  '```pe:checkpoint',
  '{"title": "Quick check", "questions": [{"prompt": "$f(x) = 2x - 1$ နဲ့ $g(x) = x^2$ ဆိုရင် $(g \\circ f)(x)$ က ဘာဖြစ်မလဲ။", "options": ["$2x^2 - 1$", "$(2x - 1)^2$", "$4x^2 - 4x + 1$"], "correctIndex": 1, "explanation": "$(g \\circ f)(x)$ ဆိုတာ $g(f(x))$ ကို ဆိုလိုတာပါ။"}]}',
  '```'
].join('\n');

function renderReply(renderVisual?: (visual: ChatVisual) => React.ReactNode) {
  return renderToStaticMarkup(<ChatMarkdown text={reportedReply} renderVisual={renderVisual} />);
}

describe('ChatMarkdown — checkpoint rendering', () => {
  it('renders the Quick Check widget instead of the raw fence', () => {
    const seen: ChatVisual[] = [];
    const html = renderReply((visual) => {
      seen.push(visual);
      return <div data-testid="widget">widget</div>;
    });

    expect(seen).toHaveLength(1);
    expect(seen[0].kind).toBe('checkpoint');

    // The widget is mounted…
    expect(html).toContain('data-testid="widget"');
    // …and the raw block is gone: no fence, no JSON payload, no stray copy-code box.
    expect(html).not.toContain('pe:checkpoint');
    expect(html).not.toContain('correctIndex');
    expect(html).not.toContain('&quot;questions&quot;');
    // Surrounding prose still renders.
    expect(html).toContain('Composite Function');
  });

  it('keeps the block readable as one code block when no renderer is supplied', () => {
    const html = renderReply();
    // Rendered as a single fenced code block, not split into loose prose plus an empty box.
    expect(html).toContain('pe:checkpoint');
    expect(html).toContain('correctIndex');
  });
});

describe('ChatMarkdown: tables', () => {
  const table = ['| Method | Cost |', '| --- | ---: |', '| Substitution | low |'].join('\n');

  it('renders a table with header cells instead of raw pipes', () => {
    const html = renderToStaticMarkup(<ChatMarkdown text={table} />);
    expect(html).toContain('<table');
    expect(html).toContain('scope="col"');
    expect(html).toContain('Substitution');
    expect(html).not.toContain('| ---');
    expect(html).toContain('text-align:right');
  });

  it('scrolls inside a labelled, keyboard-focusable region', () => {
    const html = renderToStaticMarkup(<ChatMarkdown text={table} />);
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Table (scrolls sideways)"');
    expect(html).toContain('tabindex="0"');
  });

  it('makes code blocks keyboard-scrollable too', () => {
    const html = renderToStaticMarkup(<ChatMarkdown text={'```js\nconst a = 1;\n```'} />);
    expect(html).toContain('aria-label="Code (scrolls sideways)"');
    expect(html).toContain('tabindex="0"');
  });
});
