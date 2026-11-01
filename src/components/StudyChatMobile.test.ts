import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The conversation list on mobile.
 *
 * On lg+ the list is the left rail, but that rail is `hidden lg:flex`. On a phone there was
 * therefore *no* way to see or switch conversations: the transcript rendered and the only
 * conversation-shaped control was behind a breakpoint that never matched. These guards keep the
 * mobile path from silently disappearing again.
 */
const read = (relative: string) => readFileSync(join(process.cwd(), relative), 'utf8');

const workspace = read('src/components/StudyWorkspaceView.tsx');
const rail = read('src/components/StudyChatThreadsRail.tsx');
const panel = read('src/components/StudyChatPanel.tsx');

describe('mobile conversation drawer', () => {
  it('the desktop rail is still desktop-only', () => {
    expect(workspace).toContain('hidden lg:flex flex-col w-[var(--study-rail)]');
  });

  it('a mobile-only trigger opens the drawer', () => {
    // The trigger lives in the ink title bar now. On phones it is always visible; on desktop
    // it only appears when the rail (and with it the conversation list) is hidden.
    expect(workspace).toMatch(/railHidden \? '' : 'lg:hidden'/);
    expect(workspace).toMatch(/onClick=\{\(\) => setMobileThreadsOpen\(true\)\}/);
    // The trigger only makes sense while the tutor is open.
    expect(workspace).toMatch(/tool === 'tutor' && \(/);
  });

  it('the trigger is announced as a disclosure', () => {
    expect(workspace).toContain('aria-expanded={mobileThreadsOpen}');
    expect(workspace).toContain('aria-controls="mobile-threads-drawer"');
  });

  it('the drawer is a labelled modal dialog', () => {
    expect(workspace).toContain('id="mobile-threads-drawer"');
    expect(workspace).toContain('role="dialog"');
    expect(workspace).toContain('aria-modal="true"');
    expect(workspace).toContain('aria-label="Conversations"');
  });

  it('the drawer renders the same rail, so both lists behave identically', () => {
    const drawerStart = workspace.indexOf('id="mobile-threads-drawer"');
    const drawer = workspace.slice(drawerStart);
    expect(drawer).toContain('<StudyChatThreadsRail');
  });

  it('selecting a conversation closes the drawer', () => {
    // Without this the student taps a chat and keeps staring at the drawer.
    expect(workspace).toMatch(/onOpenThread=\{\(\) => setMobileThreadsOpen\(false\)\}/);
  });

  it('a scrim closes it on tap', () => {
    const drawerStart = workspace.indexOf('id="mobile-threads-drawer"');
    const drawer = workspace.slice(drawerStart);
    expect(drawer).toContain('bg-[#18181B]/45');
  });

  it('Escape closes it', () => {
    expect(workspace).toMatch(/event\.key === 'Escape'/);
  });

  it('switching tools closes it', () => {
    // A conversation list floating over a flashcard screen would be a dead control.
    expect(workspace).toContain('if (tool !== \'tutor\') setMobileThreadsOpen(false);');
  });
});

describe('late-mounted rail keeps the right row highlighted', () => {
  it('the rail asks which thread is open', () => {
    // The drawer mounts after the panel already announced, so it must ask rather than guess.
    expect(rail).toContain("dispatchEvent(new Event('study-chat-request-active'))");
  });

  it('the panel answers that request', () => {
    expect(panel).toContain("addEventListener('study-chat-request-active', announce)");
  });

  it('the answer reports the live thread, not a stale render value', () => {
    // The listener is registered once, so it must read the ref rather than the closed-over state.
    const start = panel.indexOf("addEventListener('study-chat-request-active'");
    const around = panel.slice(Math.max(0, start - 700), start);
    expect(around).toContain('activeIdRef.current');
  });

  it('the request handler is removed on unmount', () => {
    expect(panel).toContain("removeEventListener('study-chat-request-active', announce)");
  });
});
