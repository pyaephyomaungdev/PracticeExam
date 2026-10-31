import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Structural guards for the conversation title/active-state feature.
 *
 * Three components cooperate through window events and no shared state, so every wire below is a
 * silent no-op if it is dropped in a refactor: a missing listener leaves the header permanently on
 * "Ask Tutor", a missing dispatch leaves the rail with no highlighted row. These tests fail loudly
 * instead.
 */
const read = (relative: string) =>
  readFileSync(join(process.cwd(), relative), 'utf8');

const panel = read('src/components/StudyChatPanel.tsx');
const rail = read('src/components/StudyChatThreadsRail.tsx');
const workspace = read('src/components/StudyWorkspaceView.tsx');

describe('conversation title wiring', () => {
  it('the panel announces the active thread and its title', () => {
    expect(panel).toContain("'study-chat-active-thread'");
    // The event must carry the title, not just the id — otherwise the header needs a DB read.
    expect(panel).toMatch(/detail:\s*\{\s*threadId:\s*activeId,\s*title:/);
  });

  it('the section header listens for the announcement', () => {
    expect(workspace).toContain("'study-chat-active-thread'");
    expect(workspace).toContain('setActiveThreadTitle');
  });

  it('the rail mirrors the same announcement so its active row stays in sync', () => {
    expect(rail).toContain("'study-chat-active-thread'");
  });

  it('the header prefers the conversation title only while the tutor is open', () => {
    expect(workspace).toMatch(
      /const headerTitle\s*=\s*[\s\S]*?tool === 'tutor'[\s\S]*?activeThreadTitle[\s\S]*?: activeTool\.label/
    );
  });

  it('never renders the raw placeholder as a heading', () => {
    // A conversation still waiting for its name must fall back to the tool label.
    expect(workspace).toContain("activeThreadTitle !== 'New conversation'");
  });
});

describe('active conversation styling', () => {
  it('the rail tracks an active id and marks it for assistive tech', () => {
    expect(rail).toContain('const [activeId, setActiveId]');
    expect(rail).toContain('aria-current');
  });

  it('the active row is distinguished by more than one cue', () => {
    // Colour alone is not a signal: ring + filled icon + weight all change together.
    expect(rail).toContain('ring-1 ring-[#BE185D]');
    expect(rail).toMatch(/fill=\{isActive \? '#BE185D'/);
    expect(rail).toContain("'font-bold text-[#18181B]'");
    expect(rail).toMatch(/isActive\s*\n?\s*\?\s*'font-bold text-\[#18181B\]'/);
  });
});

describe('AI-generated titles', () => {
  it('the panel asks the model rather than reusing the student text', () => {
    expect(panel).toContain("fetch('/api/study-chat/title'");
    // The old behaviour copied the first message into the title; that must not come back.
    expect(panel).not.toMatch(/title:\s*seedTitle\s*\?\s*deriveThreadTitle/);
  });

  it('a failed naming call falls back to bank topics, not the student sentence', () => {
    expect(panel).toContain('deriveFallbackThreadTitle');
    const fallback = panel.slice(panel.indexOf('deriveFallbackThreadTitle({'));
    expect(fallback).not.toContain('deriveThreadTitle(seedTitle)');
  });

  it('a thread created ahead of time still gets named on its first message', () => {
    // "+ New conversation" makes an empty thread, so `isNewThread` alone was not enough.
    expect(panel).toMatch(/existing\.messages\.length === 0/);
  });
});

describe('message alignment', () => {
  it('student messages sit right and tutor messages sit left', () => {
    expect(panel).toContain("ml-auto max-w-[85%] bg-[#FDF2F8]");
    expect(panel).toContain("mr-auto max-w-[92%]");
  });
});
