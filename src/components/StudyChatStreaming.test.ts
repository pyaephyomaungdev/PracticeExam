import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The stream and the thread-reload handler fight over the transcript.
 *
 * `persist()` ends by dispatching `study-chat-threads-changed`, which re-reads the thread from
 * IndexedDB and calls `setMessages(...)`. If that lands while the reply is still streaming, the
 * optimistic user bubble plus the in-progress assistant bubble are replaced by the stored copy —
 * which contains only what had been persisted, and the throttled token flush then writes into a
 * message id that no longer exists. Net effect, exactly as reported:
 *
 *   - the question does not appear immediately,
 *   - the reply never streams,
 *   - a reload shows the finished answer (because IndexedDB did receive it).
 *
 * These guards keep the live transcript authoritative while a reply is in flight.
 */
const panel = readFileSync(join(process.cwd(), 'src/components/StudyChatPanel.tsx'), 'utf8');

describe('streaming vs. thread reload', () => {
  it('the reload handler does not overwrite a transcript mid-stream', () => {
    // The guard must exist and must read a ref (a state value would be stale inside the listener).
    expect(panel).toMatch(/isStreamingRef/);
    const reloadStart = panel.indexOf('const reload = async () => {');
    expect(reloadStart).toBeGreaterThan(-1);
    const reloadBody = panel.slice(reloadStart, reloadStart + 1200);
    expect(reloadBody).toContain('isStreamingRef.current');
  });

  it('keeps a live mirror of the streaming flag for event listeners', () => {
    expect(panel).toMatch(/const isStreamingRef = useRef/);
    // Mirrored on every change, or the guard would latch on.
    expect(panel).toMatch(/isStreamingRef\.current = isStreaming/);
  });

  it('does not persist the empty assistant placeholder', () => {
    // Persisting it means a mid-stream reload shows a blank bubble.
    const sendStart = panel.indexOf('const handleSend = useCallback(');
    const sendBody = panel.slice(sendStart, sendStart + 6000);
    expect(sendBody).toContain('persist(history, activeId, text);');
    expect(sendBody).not.toMatch(/persist\(\[\.\.\.history, assistantMessage\]/);
  });

  it('the token flush targets the live message id', () => {
    // If the id is gone the flush must not silently no-op into a vanished bubble.
    expect(panel).toMatch(/prev\.map\(\(m\) => \(m\.id === assistantMessage\.id/);
  });

  it('every place that clears the streaming flag also clears the mirror', () => {
    /**
     * A latched mirror is worse than no guard: the reload handler would refuse forever, so opening
     * another conversation would show nothing. Every `setIsStreaming(false)` needs its mirror.
     */
    const falseSites = panel.match(/setIsStreaming\(false\)/g) ?? [];
    const mirrorClears = panel.match(/isStreamingRef\.current = false/g) ?? [];
    expect(falseSites.length).toBeGreaterThan(0);
    expect(mirrorClears.length).toBeGreaterThanOrEqual(falseSites.length);
  });

  it('the flag is raised before the first persist dispatches its event', () => {
    // persist() → dispatch → listener. If the mirror is only set in an effect it is one render
    // behind, and the listener reloads the transcript mid-stream — the exact reported bug.
    const sendStart = panel.indexOf('const handleSend = useCallback(');
    const sendBody = panel.slice(sendStart, sendStart + 6000);
    const raise = sendBody.indexOf('isStreamingRef.current = true');
    const firstPersist = sendBody.indexOf('persist(history, activeId, text)');
    expect(raise).toBeGreaterThan(-1);
    expect(firstPersist).toBeGreaterThan(-1);
    expect(raise).toBeLessThan(firstPersist);
  });

  it('renders the finished answer from state, not from a re-read', () => {
    /**
     * The closing persist still runs while the flag is raised, so its change event is ignored. That
     * is only safe because the answer is put on screen from component state first — if the final
     * render depended on the reload, the reply would vanish at the end of every stream.
     */
    const finish = panel.indexOf('setMessages(finished);');
    expect(finish).toBeGreaterThan(-1);
    expect(panel.slice(finish, finish + 120)).toContain('persist(finished, activeId, text);');
  });

  it('re-checks the flag after the async read, not only before it', () => {
    // isStreaming can flip during `await listThreads`; a single pre-await check lets a stale
    // snapshot through and clobbers the transcript anyway.
    const reloadStart = panel.indexOf('const reload = async () => {');
    // The handler now also skips the panel's own dispatches (selfDispatchRef), so it is a block.
    const reloadEnd = panel.indexOf('const handler = () => {', reloadStart);
    expect(reloadEnd).toBeGreaterThan(reloadStart);
    const reloadBody = panel.slice(reloadStart, reloadEnd);
    const checks = reloadBody.match(/isStreamingRef\.current/g) ?? [];
    expect(checks.length).toBeGreaterThanOrEqual(2);
  });

  it('a reload shows the open branch, not the whole stored tree', () => {
    // Stored threads hold every branch. Rendering `messages` as-is put an edited question and
    // its original next to each other after a reload or a rail rename.
    const reloadStart = panel.indexOf('const reload = async () => {');
    const reloadEnd = panel.indexOf('const handler = () => {', reloadStart);
    const reloadBody = panel.slice(reloadStart, reloadEnd);
    expect(reloadBody).toContain(
      'resolveActivePath(stillExists.messages, stillExists.activeLeafId)'
    );
    expect(reloadBody).not.toContain('setMessages(stillExists.messages)');
    expect(panel).toContain('resolveActivePath(chosen.messages, chosen.activeLeafId)');
  });

  it("the panel's own saves do not trigger a transcript re-read", () => {
    // persist() dispatches the change event before its write lands; re-reading then showed a
    // stale or flattened transcript.
    expect(panel).toContain('if (selfDispatchRef.current) return;');
    const persistStart = panel.indexOf('const persist = useCallback(');
    const persistBody = panel.slice(persistStart, persistStart + 5000);
    expect(persistBody).toContain('announceThreadsChanged()');
    expect(persistBody).not.toContain(
      "window.dispatchEvent(new Event('study-chat-threads-changed'))"
    );
  });
});
