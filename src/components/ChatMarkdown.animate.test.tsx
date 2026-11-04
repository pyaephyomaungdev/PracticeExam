import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatMarkdown } from './ChatMarkdown';

/**
 * animate-text `soft-blur-in`, applied to streamed tutor replies.
 *
 * The reveal must fire per Markdown block (once, when it mounts) instead of per token, or a
 * streaming reply would flicker on every chunk. These assert the contract the CSS owns:
 * opt-in per reply, caret only on the live block, and nothing animated for history.
 */
const reply = ['## Vertex form', '', 'The vertex is at $x = -b/2a$.', '', '- Shift left', '- Shift right'].join(
  '\n'
);

describe('ChatMarkdown — animate-text blocks', () => {
  it('leaves history static when animation is not requested', () => {
    const html = renderToStaticMarkup(<ChatMarkdown text={reply} />);
    expect(html).not.toContain('chat-block-in');
    expect(html).not.toContain('chat-caret');
  });

  it('tags every block when animation is requested', () => {
    const html = renderToStaticMarkup(<ChatMarkdown text={reply} animateBlocks />);
    // heading, paragraph, list — three blocks, each with the reveal class.
    expect(html.match(/chat-block-in/g)).toHaveLength(3);
  });

  it('shows the caret only while streaming, and only once', () => {
    const live = renderToStaticMarkup(<ChatMarkdown text={reply} animateBlocks streaming />);
    expect(live.match(/chat-caret/g)).toHaveLength(1);

    const done = renderToStaticMarkup(<ChatMarkdown text={reply} animateBlocks />);
    expect(done).not.toContain('chat-caret');
  });

  it('keeps the caret on the final list item, not after the list', () => {
    const html = renderToStaticMarkup(
      <ChatMarkdown text={'- first\n- second'} animateBlocks streaming />
    );
    const lastItem = html.slice(html.lastIndexOf('<li'));
    expect(lastItem).toContain('chat-caret');
  });

  it('never animates a visual block container', () => {
    const withVisual = 'Intro.\n\n```pe:checkpoint\n{"questions":[{"prompt":"Q","options":["a","b"],"correctIndex":0}]}\n```';
    const html = renderToStaticMarkup(
      <ChatMarkdown
        text={withVisual}
        animateBlocks
        renderVisual={() => <div data-testid="w" />}
      />
    );
    expect(html).toContain('data-testid="w"');
    // Only the prose segment animates.
    expect(html.match(/chat-block-in/g)).toHaveLength(1);
  });
});
