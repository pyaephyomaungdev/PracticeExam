import React, { useEffect, useState } from 'react';
import { ArrowLeft, Plus, Trash2, MessageCircle, Pencil, Check, X } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  deleteThread,
  listThreads,
  renameThread,
  saveThread,
  createThread,
  type ChatThread
} from '../lib/chatStore';

interface StudyChatThreadsRailProps {
  bankId: string;
  /** Leaves the tutor and returns to the tool list. */
  onBack: () => void;
  /** Called when the student picks a conversation (or starts a new one). */
  onOpenThread?: (threadId: string | null) => void;
}

/**
 * Conversation list shown in place of the tool rail while the tutor is open.
 *
 * Threads are named after the student's first question, and can be renamed here. The list is read
 * from IndexedDB on mount so it reflects conversations created in an earlier session.
 */
export const StudyChatThreadsRail: React.FC<StudyChatThreadsRailProps> = ({
  bankId,
  onBack,
  onOpenThread
}) => {
  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const refresh = () => {
    void listThreads(bankId).then(setThreads);
  };

  useEffect(() => {
    refresh();
    // The panel saves threads as the student chats; refresh when it announces a change.
    const handler = () => refresh();
    window.addEventListener('study-chat-threads-changed', handler);
    return () => window.removeEventListener('study-chat-threads-changed', handler);
  }, [bankId]);

  const openThread = async (threadId: string | null) => {
    // The transcript lives in the chat panel; announce the selection so it can switch.
    window.dispatchEvent(
      new CustomEvent('study-chat-open-thread', { detail: { threadId } })
    );
    onOpenThread?.(threadId);
  };

  const startNew = async () => {
    const thread = createThread(bankId, { title: 'New conversation' });
    await saveThread(thread);
    refresh();
    await openThread(thread.id);
  };

  const remove = async (thread: ChatThread) => {
    await deleteThread(thread.id);
    refresh();
    // If the deleted thread was open, the panel falls back to the newest remaining one.
    window.dispatchEvent(
      new CustomEvent('study-chat-open-thread', { detail: { threadId: null } })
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
      <div className="shrink-0 px-2 py-2 border-b border-[#D4D4D8] space-y-1.5">
        <button
          type="button"
          onClick={onBack}
          className="w-full text-left px-2 py-1.5 font-mono-code text-[11px] font-bold text-[#18181B] hover:bg-white border border-transparent hover:border-[#D4D4D8] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to tools
        </button>

        <button
          type="button"
          onClick={() => void startNew()}
          className="w-full px-2 py-1.5 bg-[#BE185D] hover:bg-[#9D174D] text-white font-mono-code text-[11px] font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
        >
          <Plus className="w-3.5 h-3.5" /> New conversation
        </button>
      </div>

      <div className="shrink-0 px-2 py-1.5 font-mono-code text-[9px] font-bold text-[#71717A] uppercase tracking-wider">
        Conversations ({threads.length})
      </div>

      <ScrollArea className="flex-1 min-h-0">
        {threads.length === 0 ? (
          <p className="px-2.5 py-2 text-[11px] text-[#71717A] leading-relaxed">
            No conversations yet. Ask the tutor something and it will be saved here, named after
            your first question.
          </p>
        ) : (
          <ul className="divide-y divide-[#E4E4E7]">
            {threads.map((t) => {
              const isEditing = editingId === t.id;
              return (
                <li key={t.id} className="group hover:bg-white transition-colors">
                  <div className="flex items-start gap-1 px-2 py-2">
                    <MessageCircle className="w-3.5 h-3.5 text-[#BE185D] shrink-0 mt-0.5" />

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
                            className="flex-1 min-w-0 px-1 py-0.5 border border-[#18181B] font-mono-code text-[11px] text-[#18181B]"
                          />
                          <button
                            type="button"
                            onClick={() => void commitRename(t)}
                            title="Save name"
                            className="p-0.5 text-[#15803D] cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            title="Cancel"
                            className="p-0.5 text-[#71717A] cursor-pointer"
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
                            <span className="block text-[11px] font-semibold text-[#18181B] break-words leading-snug">
                              {t.title}
                            </span>
                            <span className="block font-mono-code text-[9px] text-[#71717A] mt-0.5">
                              {t.messages.length} message{t.messages.length === 1 ? '' : 's'}
                              {t.questionLabel ? ` · ${t.questionLabel}` : ''}
                            </span>
                          </button>
                        </>
                      )}
                    </div>

                    {!isEditing && (
                      <div className="flex items-center gap-0.5 shrink-0 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(t.id);
                            setDraftTitle(t.title);
                          }}
                          title="Rename conversation"
                          aria-label={`Rename ${t.title}`}
                          className="p-1 text-[#71717A] hover:text-[#18181B] cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void remove(t)}
                          title="Delete conversation"
                          aria-label={`Delete ${t.title}`}
                          className="p-1 text-[#71717A] hover:text-[#B91C1C] cursor-pointer"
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
    </div>
  );
};
