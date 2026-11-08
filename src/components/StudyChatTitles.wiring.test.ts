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
const read = (relative: string) => readFileSync(join(process.cwd(), relative), 'utf8');

const panel = read('src/components/StudyChatPanel.tsx');
const rail = read('src/components/StudyChatThreadsRail.tsx');
const workspace = read('src/components/StudyWorkspaceView.tsx');

describe('conversation title wiring', () => {
  it('the panel announces the active thread and its title', () => {
    expect(panel).toContain("'study-chat-active-thread'");
    // The event must carry the title, not just the id — otherwise the header needs a DB read.
    // It reads the ref rather than the render value so a late listener still gets the live thread.
    expect(panel).toMatch(/detail:\s*\{\s*threadId:\s*activeIdRef\.current,\s*title:/);
  });

  it('the section header listens for the announcement', () => {
    expect(workspace).toContain("'study-chat-active-thread'");
    expect(workspace).toContain('setActiveThreadTitle');
  });

  it('the rail mirrors the same announcement so its active row stays in sync', () => {
    expect(rail).toContain("'study-chat-active-thread'");
  });

  it('the header always names the tool; the conversation title sits above the transcript', () => {
    // A header that swapped to the thread title changed height with every Myanmar title and
    // moved everything under it. The open conversation now has its own bar.
    expect(workspace).toMatch(/<h1[^>]*>\s*\{activeTool\.label\}\s*<\/h1>/);
    expect(workspace).not.toContain('headerTitle');
    expect(workspace).toMatch(/<h2\s+\{\.\.\.scriptAttrs\(conversationTitle\)\}/);
  });

  it('never renders the raw placeholder as a heading', () => {
    // A conversation still waiting for its name shows muted text, not a heading.
    expect(workspace).toContain("activeThreadTitle !== 'New conversation'");
    expect(workspace).toMatch(/hasConversationTitle \? \(\s*<h2/);
  });
});

describe('active conversation styling', () => {
  it('the rail tracks an active id and marks it for assistive tech', () => {
    expect(rail).toContain('const [activeId, setActiveId]');
    expect(rail).toContain('aria-current');
  });

  it('the active row is distinguished by more than one cue', () => {
    // Colour alone is not a signal: ring + filled icon + weight all change together.
    expect(rail).toContain('ring-1 ring-magenta');
    // Filled icon via the fill-magenta token (was a raw '#BE185D' fill attribute).
    expect(rail).toMatch(/isActive \? 'text-magenta fill-magenta'/);
    expect(rail).toContain("'font-bold text-ink'");
    expect(rail).toMatch(/isActive\s*\n?\s*\?\s*'font-bold text-ink'/);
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
  it('every message is a full-width box, so their edges line up with each other and the composer', () => {
    // They were right- and left-aligned at 85% and 92%, which staggered the transcript.
    expect(panel).toContain("'w-full p-3 border border-ink shadow-tack min-w-0 break-words'");
    expect(panel).not.toContain('ml-auto max-w-[85%]');
    expect(panel).not.toContain('mr-auto max-w-[92%]');
  });

  it('the transcript, the composer and the key panel share one 760px column', () => {
    expect(panel.match(/max-w-\[760px\]/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

/**
 * Guards for five bugs found by reading the chat flow end to end. Each one was silent — the UI
 * looked fine and only the stored data was wrong — so they are pinned at the source level.
 */
describe('regressions', () => {
  it('stopping a reply keeps the partial answer instead of erasing it', () => {
    // The abort path used to discard `acc` while an empty bubble had already been persisted.
    const abortBlock = panel.slice(panel.indexOf("err.name === 'AbortError'"));
    expect(abortBlock).toContain('acc');
    expect(abortBlock).toContain('setMessages(stopped)');
    expect(abortBlock).not.toMatch(/const partial = messages;\s*void partial;/);
  });

  it('regenerate re-sends the question, not the tutor answer', () => {
    // It used to call `handleSend(entry.content)` on an assistant message.
    expect(panel).not.toMatch(/onClick=\{\(\) => void handleSend\(entry\.content\)\}/);
    expect(panel).toContain('const regenerate =');
    const regen = panel.slice(panel.indexOf('const regenerate ='));
    expect(regen.slice(0, 1200)).toMatch(/role !== 'user'/);
  });

  it('deleting one conversation does not close the open one', () => {
    expect(rail).toContain('const wasOpen = activeId === thread.id');
    expect(rail).toMatch(/if \(wasOpen\)/);
  });

  it('"New conversation" reuses an empty thread instead of piling them up', () => {
    expect(rail).toContain('t.messages.length === 0');
    expect(rail).toMatch(/const empty = threads\.find/);
  });

  it('deleting a bank also deletes its chats and artefacts', () => {
    for (const file of ['src/components/HomeView.tsx', 'src/components/BankView.tsx']) {
      const source = read(file);
      expect(source, file).toContain('deleteThreadsForBank');
      expect(source, file).toContain('deleteArtifactsForBank');
    }
  });
});

describe('added capabilities', () => {
  it('conversations can be searched by title and transcript', () => {
    expect(rail).toContain('searchThreads');
    expect(rail).toContain('type="search"');
    expect(rail).toContain('snippet');
  });

  it('conversations can be exported as Markdown', () => {
    expect(rail).toContain('threadToMarkdown');
    expect(rail).toContain('downloadTextFile');
    expect(panel).toContain('exportConversation');
  });

  it('spend is tracked per conversation, not just per bank', () => {
    expect(panel).toContain('addThreadCost');
    expect(rail).toContain('costUsd');
  });

  it('a student question can be edited and resent', () => {
    expect(panel).toContain('submitEdit');
    expect(panel).toContain('editingMessageId');
    // Resending rewinds the visible path to before the edited turn AND branches: the new turn
    // becomes a sibling (branchParentId) so the old answer stays reachable via the arrows.
    expect(panel).toMatch(
      /handleSend\(next, \{\s*history: messages\.slice\(0, index\),\s*branchParentId: messages\[index\]\.parentId\s*\}\)/
    );
  });

  it('a conversation can become a practice exam on its topics', () => {
    expect(panel).toContain('onPractiseTopic');
    expect(workspace).toMatch(/setup\?/);
    const setup = read('src/components/ExamSetupView.tsx');
    expect(setup).toContain('topics');
    expect(setup).toContain('selectQuestionsForExam');
  });

  it('guards against silent empty assistant responses and provides recovery', () => {
    // 1. Sending does not persist empty assistant message ahead of stream tokens
    expect(panel).toContain('persist(history, activeId, text)');
    // 2. Stream end validates non-empty accumulated text
    expect(panel).toMatch(/if \(!acc\.trim\(\)\)/);
    // 3. Fallback UI renders error and Retry button when content is empty
    expect(panel).toContain('The tutor returned an empty reply.');
  });
});

describe('Tutor Q round 4 fixes', () => {
  it('the no-key panel is one labelled path, with a how-to and a quiet Settings link', () => {
    const gate = panel.slice(
      panel.indexOf('{hasKey === false ? ('),
      panel.indexOf('onDragOver={(e) => {')
    );
    expect(gate).toContain('htmlFor={`tutor-key-${bankId}`}');
    expect(gate).toContain('How do I get a key?');
    expect(gate).toContain('https://openrouter.ai/settings/keys');
    // One Save button: the second, competing "Add a key in Settings" button is gone.
    expect(gate).not.toContain('Add a key in Settings');
    // The pale-orange disabled block with white text read as broken.
    expect(gate).not.toContain('bg-amber hover:bg-amber-deep disabled:opacity-50');
    // The key is checked before it is saved, as in Settings.
    expect(panel).toContain('await verifyOpenRouterKey(trimmed)');
  });

  it('calls the tutor Tutor Q, never "Study Chat"', () => {
    expect(panel).not.toContain('Study Chat runs');
    expect(panel).not.toContain('Close study chat');
  });

  it('transcript rows get stable callbacks, so a streamed token re-renders one row', () => {
    expect(panel).toContain('onAsk={askFromRow}');
    expect(panel).toContain('onRegenerate={regenerateFromRow}');
    expect(panel).toContain('onCommitEdit={commitEditFromRow}');
    expect(panel).not.toContain('onAsk={handleSend}');
  });

  it('a double tap on Send cannot post the same question twice', () => {
    const start = panel.indexOf('const handleSend = useCallback(');
    const body = panel.slice(start, panel.indexOf('const regenerate = useCallback(', start));
    const lock = body.indexOf('sendLockRef.current = true');
    const firstAwait = body.indexOf('await getDecryptedOpenRouterApiKey()');
    expect(lock).toBeGreaterThan(-1);
    expect(lock).toBeLessThan(firstAwait);
    expect(body).toContain('sendLockRef.current = false');
  });

  it('a new conversation starts with an empty branch tree', () => {
    // persist() merges into treeRef; a stale tree copied the previous conversation in.
    const start = panel.indexOf('const startNewThread = () => {');
    expect(panel.slice(start, start + 600)).toContain('treeRef.current = [];');
  });

  it('conversation titles in the panel list wrap instead of truncating', () => {
    expect(panel).not.toContain("'block text-xs truncate'");
    expect(panel).toContain('{...scriptAttrs(t.title)}');
  });
});
