import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The composer's attachment state and `handleSend` live in the same component, so the callback's
 * dependency list is the only thing keeping them in sync. A missing `attachments` entry makes the
 * send button look enabled while `handleSend` still sees the empty first-render list — the
 * attachment is silently dropped, with no error to notice.
 */
const panel = readFileSync(join(process.cwd(), 'src/components/StudyChatPanel.tsx'), 'utf8');

describe('attachment send wiring', () => {
  it('handleSend reads the pending attachments', () => {
    expect(panel).toContain('const pending = options?.history ? [] : attachments;');
  });

  it('handleSend re-creates when the attachment list changes', () => {
    // Slice from handleSend to its dependency array so an unrelated `attachments` mention cannot
    // satisfy this check.
    const start = panel.indexOf('const handleSend = useCallback(');
    expect(start).toBeGreaterThan(-1);
    // Bounded by the next callback rather than a character count: the tool-calling loop, the
    // send lock and the key-decrypt guard all live inside handleSend and kept pushing the deps
    // array past a fixed window.
    const end = panel.indexOf('const regenerate = useCallback(', start);
    expect(end).toBeGreaterThan(start);
    const body = panel.slice(start, end);
    // Indentation-tolerant: Prettier may wrap the deps list one-item-per-line at any indent.
    const depsMatch = /\[\s*input,[\s\S]*?\]\s*\);/.exec(body);
    expect(depsMatch, 'no dependency array found for handleSend').toBeTruthy();
    expect(depsMatch![0]).toContain('attachments');
  });

  it('an attachment-only message is allowed to send', () => {
    expect(panel).toContain('(!typed && pending.length === 0)');
  });

  it('the composer is cleared after sending', () => {
    const start = panel.indexOf('const handleSend = useCallback(');
    const body = panel.slice(start, start + 12000);
    expect(body).toContain('setAttachments([])');
  });

  it('images are attached to the newest turn only', () => {
    expect(panel).toContain('attachImagesToLastUserTurn');
    // Tool rounds re-send without images: only the original turn (round 0) carries them.
    expect(panel).toContain('imageDataUrls(round === 0 ? pending : [])');
  });
});

describe('the three ways to attach', () => {
  it('paste is handled on the composer textarea', () => {
    expect(panel).toContain('onPaste=');
    expect(panel).toContain('filesFromClipboard');
  });

  it('drag and drop is handled on the composer container', () => {
    expect(panel).toContain('onDrop=');
    expect(panel).toContain("e.dataTransfer?.types.includes('Files')");
    expect(panel).toContain('DropHint');
  });

  it('the paperclip opens a file picker', () => {
    expect(panel).toContain('<AttachButton');
  });

  it('dropping a file does not navigate away from the app', () => {
    // Without preventDefault on dragover the browser opens the dropped file as a new page.
    const start = panel.indexOf('onDragOver=');
    const block = panel.slice(start, start + 400);
    expect(block).toContain('preventDefault()');
  });
});
