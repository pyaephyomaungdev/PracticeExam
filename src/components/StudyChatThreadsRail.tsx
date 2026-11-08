import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Plus,
  Trash2,
  MessageCircle,
  Pencil,
  Check,
  X,
  Search,
  Download
} from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ConfirmModal } from './ui/ConfirmModal';
import { EmptyNote } from './ui';
import { downloadTextFile } from '../lib/download';
import { scriptAttrs } from '../lib/lang';
import {
  deleteThread,
  listThreads,
  renameThread,
  saveThread,
  createThread,
  searchThreads,
  threadToMarkdown,
  type ChatThread
} from '../lib/chatStore';

interface StudyChatThreadsRailProps {
  bankId: string;
  /** Leaves the tutor and returns to the tool list. Unused in embedded mode. */
  onBack?: () => void;
  /** Called when the student picks a conversation (or starts a new one). */
  onOpenThread?: (threadId: string | null) => void;
  /** Used as the subtitle of an exported conversation. */
  bankTitle?: string;
  /**
   * Embedded inside the tool rail (tools stay visible above): the back button disappears,
   * because the tool list is right there — the two never swap places again.
   */
  embedded?: boolean;
}

/**
 * Conversation list shown in place of the tool rail while the tutor is open.
 *
 * Threads are named by the tutor from the first message (a short topic title, not a copy of the
 * sentence), and can be renamed here. The list is read from IndexedDB on mount so it reflects
 * conversations created in an earlier session.
 */
export const StudyChatThreadsRail: React.FC<StudyChatThreadsRailProps> = ({
  bankId,
  onBack,
  onOpenThread,
  bankTitle,
  embedded = false
}) => {
  const [threads, setThreads] = useState<ChatThread[]>([]);
  /** False until the first read: "No conversations yet" used to flash before the list came in. */
  const [loaded, setLoaded] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [query, setQuery] = useState('');
  /**
   * The open conversation. The rail and the transcript are separate columns, so the active id is
   * mirrored here from the same `study-chat-open-thread` event the panel listens to. Without this
   * the list had no idea which conversation was showing and every row looked identical.
   */
  const [activeId, setActiveId] = useState<string | null>(null);
  /** Deleting a conversation is instant and irreversible — it deserves one confirmation. */
  const [deleteTarget, setDeleteTarget] = useState<ChatThread | null>(null);

  /**
   * Rows to show, in search order.
   *
   * Filtering happens in memory: a bank has tens of conversations at most, and an IndexedDB
   * search across message bodies would need a second index for no visible gain.
   */
  const visible = useMemo(() => searchThreads(threads, query), [threads, query]);

  const refresh = () => {
    void listThreads(bankId).then((list) => {
      setThreads(list);
      setLoaded(true);
      // Fall back to the newest thread when nothing (or a deleted one) is selected.
      setActiveId((current) =>
        current && list.some((t) => t.id === current) ? current : (list[0]?.id ?? null)
      );
    });
  };

  useEffect(() => {
    refresh();
    // The panel saves threads as the student chats; refresh when it announces a change.
    const handler = () => refresh();
    window.addEventListener('study-chat-threads-changed', handler);

    // Track the open conversation so the active row stays in sync even when the panel initiates
    // the switch (e.g. after a reply creates a new thread).
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId?: string | null }>).detail;
      if (detail) setActiveId(detail.threadId ?? null);
    };
    // The panel is the authority on which transcript is open — it also knows when the model has
    // finished naming a new conversation. Trust it over our own optimistic guess.
    const onActive = (event: Event) => {
      const detail = (event as CustomEvent<{ threadId?: string | null }>).detail;
      if (detail) setActiveId(detail.threadId ?? null);
    };
    window.addEventListener('study-chat-open-thread', onOpen);
    window.addEventListener('study-chat-active-thread', onActive);

    /**
     * Ask which thread is open now.
     *
     * This rail can mount late — the mobile drawer is created only when the student opens it — and
     * by then the panel has already announced the active thread. Without this request the list
     * would guess "newest" and highlight the wrong row.
     */
    window.dispatchEvent(new Event('study-chat-request-active'));

    return () => {
      window.removeEventListener('study-chat-threads-changed', handler);
      window.removeEventListener('study-chat-open-thread', onOpen);
      window.removeEventListener('study-chat-active-thread', onActive);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh closes over bankId (already a dep) but is re-created every render; listing it would re-dispatch study-chat-request-active on every render
  }, [bankId]);

  const openThread = async (threadId: string | null) => {
    // The transcript lives in the chat panel; announce the selection so it can switch.
    window.dispatchEvent(new CustomEvent('study-chat-open-thread', { detail: { threadId } }));
    onOpenThread?.(threadId);
  };

  /**
   * Starts a blank conversation.
   *
   * Reuses an existing empty thread instead of creating another one: pressing the button twice
   * used to leave two identical "New conversation" rows that could never be told apart, and an
   * abandoned empty thread is not worth a database row.
   */
  const startNew = async () => {
    const empty = threads.find((t) => t.messages.length === 0);
    if (empty) {
      await openThread(empty.id);
      return;
    }
    const thread = createThread(bankId, { title: 'New conversation' });
    await saveThread(thread);
    refresh();
    await openThread(thread.id);
  };

  const remove = async (thread: ChatThread) => {
    // Only the open conversation needs to be closed. Unconditionally sending `null` used to wipe
    // the transcript the student was reading whenever they deleted a different entry.
    const wasOpen = activeId === thread.id;
    setDeleteTarget(null);
    await deleteThread(thread.id);
    refresh();
    if (wasOpen) {
      window.dispatchEvent(
        new CustomEvent('study-chat-open-thread', { detail: { threadId: null } })
      );
    }
  };

  /**
   * Saves one conversation as a Markdown file.
   *
   * Students revise away from the app — printing it, dropping it in Notion, or mailing it to a
   * classmate. A file name built from the title keeps a folder of exports readable.
   */
  const exportThread = (thread: ChatThread) => {
    const safeName =
      thread.title
        .replace(/[^\p{L}\p{N}\s-]/gu, '')
        .trim()
        .replace(/\s+/g, '-')
        .slice(0, 60) || 'conversation';
    downloadTextFile(
      `${safeName}.md`,
      threadToMarkdown(thread, bankTitle),
      'text/markdown;charset=utf-8'
    );
  };

  const commitRename = async (thread: ChatThread) => {
    const next = draftTitle.trim();
    setEditingId(null);
    if (!next || next === thread.title) return;
    await renameThread(thread.id, next);
    refresh();
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="shrink-0 px-2.5 py-2 border-b border-hairline space-y-1.5 bg-booklet">
        {!embedded && onBack && (
          <button
            type="button"
            onClick={onBack}
            className="w-full text-left px-2.5 py-1.5 font-mono-code text-xs font-bold text-ink bg-white border border-ink shadow-tack hover:bg-magenta-tint inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to tools
          </button>
        )}

        <button
          type="button"
          onClick={() => void startNew()}
          className="w-full px-2.5 py-2 bg-magenta hover:bg-magenta-deep border border-ink shadow-tack press-tack text-white font-mono-code text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> New conversation
        </button>
      </div>

      <h2 className="shrink-0 px-3 py-1.5 font-mono-code text-xs font-bold text-pencil uppercase tracking-wider flex items-center gap-2">
        <span>Conversations ({threads.length})</span>
      </h2>

      {/* Search matters once a bank has more than a screenful of conversations: the generated
          titles are short, so the topic the student remembers is usually only in the transcript.
          16px text on phones: iOS zooms the page into any smaller field on focus. */}
      {threads.length > 2 && (
        <div className="shrink-0 px-2.5 pb-2 relative">
          <Search
            className="w-3.5 h-3.5 text-muted absolute left-4.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations"
            aria-label="Search conversations"
            className="w-full min-h-9 pl-7 pr-2 py-1.5 bg-white border border-ink shadow-tack text-base sm:text-sm text-ink outline-none focus:border-magenta"
          />
        </div>
      )}

      <ScrollArea className="flex-1 min-h-0">
        {!loaded ? (
          <p role="status" className="px-3 py-2 text-xs text-muted">
            Loading conversations…
          </p>
        ) : threads.length === 0 ? (
          <div className="p-2.5">
            <p className="p-3 bg-white border border-hairline text-xs text-muted leading-relaxed">
              No conversations yet. Ask Tutor Q something and the conversation is saved here, named
              after your first question.
            </p>
          </div>
        ) : visible.length === 0 ? (
          <EmptyNote className="px-3 py-2 text-xs leading-relaxed">
            Nothing matches “{query}”.{' '}
            <button
              type="button"
              onClick={() => setQuery('')}
              className="min-h-6 inline-flex items-center underline font-bold text-magenta cursor-pointer"
            >
              Clear search
            </button>
          </EmptyNote>
        ) : (
          <ul className="p-2 space-y-1.5">
            {visible.map(({ thread: t, snippet }) => {
              const isEditing = editingId === t.id;
              const isActive = activeId === t.id;
              return (
                <li key={t.id} className="group" aria-current={isActive ? 'true' : undefined}>
                  <div
                    className={`flex items-start gap-2 px-2.5 py-2 transition-colors ${
                      isActive
                        ? 'bg-magenta-tint ring-1 ring-magenta border border-ink border-l-magenta shadow-tack'
                        : 'bg-white border border-hairline hover:border-ink hover:shadow-tack'
                    }`}
                  >
                    <MessageCircle
                      className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                        isActive ? 'text-magenta fill-magenta' : 'text-border fill-none'
                      }`}
                    />

                    <div className="flex-1 min-w-0">
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <input
                            autoFocus
                            value={draftTitle}
                            onChange={(e) => setDraftTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitRename(t);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            maxLength={80}
                            aria-label="Conversation name"
                            {...scriptAttrs(draftTitle)}
                            className="flex-1 min-w-0 min-h-8 px-1.5 py-0.5 border border-ink text-base sm:text-sm text-ink"
                          />
                          <button
                            type="button"
                            onClick={() => void commitRename(t)}
                            title="Save name"
                            aria-label="Save name"
                            className="min-h-6 min-w-6 p-1 inline-flex items-center justify-center text-emerald cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            title="Cancel"
                            aria-label="Cancel rename"
                            className="min-h-6 min-w-6 p-1 inline-flex items-center justify-center text-muted cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => void openThread(t.id)}
                            className="block w-full text-left cursor-pointer"
                          >
                            <span
                              {...scriptAttrs(t.title)}
                              className={`block text-xs break-words leading-snug ${
                                isActive ? 'font-bold text-ink' : 'font-semibold text-pencil'
                              }`}
                            >
                              {t.title}
                            </span>
                            <span
                              {...scriptAttrs(t.questionLabel)}
                              className="block font-mono-code text-xs text-muted mt-0.5 break-words"
                            >
                              {t.messages.length} message{t.messages.length === 1 ? '' : 's'}
                              {t.costUsd && t.costUsd > 0
                                ? ` · $${t.costUsd.toFixed(t.costUsd < 0.01 ? 4 : 2)}`
                                : ''}
                              {t.questionLabel ? ` · ${t.questionLabel}` : ''}
                            </span>
                            {/* Why this row matched: the remembered topic is usually buried in
                                the transcript, not in the generated title. */}
                            {snippet && (
                              <span
                                {...scriptAttrs(snippet)}
                                className="block text-xs text-muted mt-0.5 break-words"
                              >
                                {snippet}
                              </span>
                            )}
                          </button>
                        </>
                      )}
                    </div>

                    {/* On touch there is no hover — keep the row actions quietly visible
                        instead of gated behind a gesture phones don't have. Keyed on the input
                        (pointer-fine), not the width: a wide touch tablet has no hover either. */}
                    {!isEditing && (
                      <div className="flex items-center gap-0.5 shrink-0 opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 focus-within:opacity-100 transition-opacity motion-reduce:transition-none">
                        <button
                          type="button"
                          onClick={() => exportThread(t)}
                          title="Save this conversation as Markdown"
                          aria-label={`Export ${t.title}`}
                          className="min-h-6 min-w-6 p-1 inline-flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(t.id);
                            setDraftTitle(t.title);
                          }}
                          title="Rename conversation"
                          aria-label={`Rename ${t.title}`}
                          className="min-h-6 min-w-6 p-1 inline-flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(t)}
                          title="Delete conversation"
                          aria-label={`Delete ${t.title}`}
                          className="min-h-6 min-w-6 p-1 inline-flex items-center justify-center text-muted hover:text-crimson cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </ScrollArea>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete this conversation?"
        description={`"${deleteTarget?.title ?? ''}" and its full transcript will be permanently deleted. This cannot be undone.`}
        confirmLabel="Delete conversation"
        cancelLabel="Keep it"
        variant="danger"
        onConfirm={() => {
          if (deleteTarget) void remove(deleteTarget);
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
