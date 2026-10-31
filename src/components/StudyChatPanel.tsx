import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MessageCircle,
  Send,
  X,
  Loader2,
  Trash2,
  Sparkles,
  AlertCircle,
  Settings as SettingsIcon,
  Plus,
  PanelLeft,
  Square,
  RotateCcw
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ModelPicker } from './ui/ModelPicker';
import { ChatMarkdown } from './ChatMarkdown';
import { CopyButton } from './CopyButton';
import { getDecryptedOpenRouterApiKey, db } from '../db/database';
import { cn } from '../lib/utils';
import { DEFAULT_MODEL_ID } from '../lib/aiPricing';
import type { InstantiatedExamItem, QuestionRecord } from '../db/database';
import { GuidedPrompts } from './GuidedPrompts';
import { ChatFlashcards } from './ChatFlashcards';
import { ChatCheckpoint } from './ChatCheckpoint';
import { InteractivePlaygroundCanvas } from '../tools/interactivePlayground';
import { QuestionDiagram } from '../tools/diagramGenerator';
import { normalizeSolutionSteps } from '../lib/parametricEngine';
import { localizeItem } from '../lib/lang';
import {
  createThread,
  deleteThread,
  deriveFallbackThreadTitle,
  getThread,
  listThreads,
  renameThread,
  replayableMessages,
  saveThread,
  type ChatThread,
  type StoredChatMessage
} from '../lib/chatStore';

interface StudyChatPanelProps {
  /** Current question, or null when the student is browsing the bank overview. */
  item?: InstantiatedExamItem | null;
  bankId: string;
  bankTitle: string;
  subject?: string;
  topics: string[];
  /** Topics of questions already answered wrong in this session. */
  recentWrongTopics: string[];
  /** Bank-wide mastery derived from attempt stats, so the tutor can answer "what am I weak at?". */
  masterySummary?: string;
  displayLanguage: string;
  /** Whether the current answer has been revealed, so the tutor may discuss the solution. */
  answerRevealed: boolean;
  onClose: () => void;
  /** Hides only the dark title bar; thread controls stay available unless also hidden. */
  hideHeader?: boolean;
  /** Hides the conversation list and "new chat" controls (used in the exam's narrow column). */
  hideThreadControls?: boolean;
  /** The bank's questions, used to build guided prompts (easiest question, units, variants). */
  bankQuestions?: QuestionRecord[];
}

const REPLAY_TURNS = 12;

interface StreamEvent {
  type: 'delta' | 'done' | 'error';
  text?: string;
  message?: string;
  modelUsed?: string;
  costUsd?: number;
}

export const StudyChatPanel: React.FC<StudyChatPanelProps> = ({
  item,
  bankId,
  bankTitle,
  subject,
  topics,
  recentWrongTopics,
  masterySummary,
  displayLanguage,
  answerRevealed,
  onClose,
  hideHeader = false,
  hideThreadControls = false,
  bankQuestions
}) => {
  const navigate = useNavigate();

  const [threads, setThreads] = useState<ChatThread[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<StoredChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [model, setModel] = useState(DEFAULT_MODEL_ID);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const [showThreads, setShowThreads] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  /**
   * Mirrors `activeId` so `persist` always sees the thread it just created.
   *
   * Without this, the first message creates a thread and the second message (sent before React
   * re-renders) sees `activeId === null` and creates a second thread — splitting one conversation
   * into two history entries.
   */
  const activeIdRef = useRef<string | null>(null);
  const threadsRef = useRef<ChatThread[]>([]);

  useEffect(() => {
    activeIdRef.current = activeId;
  }, [activeId]);

  useEffect(() => {
    threadsRef.current = threads;
  }, [threads]);

  // Preferred model + whether an API key exists.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const settings = await db.settings.get('default');
      if (!cancelled && settings?.preferredModel) setModel(settings.preferredModel);
      const key = await getDecryptedOpenRouterApiKey();
      if (!cancelled) setHasKey(Boolean(key));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load saved conversations for this bank and open the most relevant one.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const stored = await listThreads(bankId);
      if (cancelled) return;
      setThreads(stored);
      threadsRef.current = stored;
      if (stored.length === 0) return;

      // Prefer the thread anchored to this question, so reopening the tutor resumes the
      // conversation about the question the student is looking at.
      const forQuestion = item
        ? stored.find((t) => t.questionId === item.questionId)
        : undefined;
      const chosen = forQuestion ?? stored[0];
      setActiveId(chosen.id);
      activeIdRef.current = chosen.id;
      setMessages(chosen.messages);
    })();
    return () => {
      cancelled = true;
    };
    // Re-run only when the bank or the question changes, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bankId, item?.questionId]);

  /**
   * React to the conversation rail: it can start a new thread, open an existing one, or delete
   * the active one. The rail owns the list UI, so the panel mirrors it here.
   */
  useEffect(() => {
    const reload = async () => {
      const stored = await listThreads(bankId);
      setThreads(stored);
      threadsRef.current = stored;

      const stillExists = stored.find((t) => t.id === activeIdRef.current);
      if (stillExists) {
        // Refresh the transcript in case the thread was continued elsewhere.
        setMessages(stillExists.messages);
        return;
      }
      if (stored.length > 0) {
        setActiveId(stored[0].id);
        activeIdRef.current = stored[0].id;
        setMessages(stored[0].messages);
      } else {
        setActiveId(null);
        activeIdRef.current = null;
        setMessages([]);
      }
    };

    const handler = () => void reload();
    window.addEventListener('study-chat-threads-changed', handler);
    return () => window.removeEventListener('study-chat-threads-changed', handler);
  }, [bankId]);

  /**
   * Opens a specific conversation on request from the rail.
   *
   * The rail lives in the workspace's left column and the transcript here, so the two coordinate
   * through a window event. Without this the rail's "click a conversation" did nothing: the
   * workspace never passed `onOpenThread`, so the optional call was a silent no-op.
   */
  useEffect(() => {
    const open = async (event: Event) => {
      const detail = (event as CustomEvent<{ threadId?: string | null }>).detail;
      if (!detail) return;

      // Abandon any in-flight reply before switching transcripts.
      abortRef.current?.abort();
      setIsStreaming(false);

      if (!detail.threadId) {
        setMessages([]);
        setActiveId(null);
        activeIdRef.current = null;
        return;
      }

      const thread = await getThread(detail.threadId);
      if (!thread) return;
      setActiveId(thread.id);
      activeIdRef.current = thread.id;
      setMessages(thread.messages);
    };

    window.addEventListener('study-chat-open-thread', open);
    return () => window.removeEventListener('study-chat-open-thread', open);
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isStreaming]);

  /**
   * Announce which conversation is open, so the section header and the conversation rail can show
   * its title.
   *
   * Deliberately a different event from `study-chat-open-thread`: that one asks this panel to
   * switch transcripts, and echoing it back would make the panel abort its own reply.
   */
  useEffect(() => {
    const active = activeId ? threads.find((t) => t.id === activeId) : null;
    window.dispatchEvent(
      new CustomEvent('study-chat-active-thread', {
        detail: { threadId: activeId, title: active?.title ?? null }
      })
    );
  }, [activeId, threads]);

  /**
   * Applies a new title locally as well as in storage.
   *
   * `renameThread` only writes to IndexedDB; the header reads the title from component state, so
   * without this the rail would update (it re-reads on the change event) while the section header
   * kept showing "New conversation" until a reload.
   */
  const applyThreadTitle = useCallback(async (threadId: string, title: string) => {
    await renameThread(threadId, title);
    threadsRef.current = threadsRef.current.map((t) =>
      t.id === threadId ? { ...t, title } : t
    );
    setThreads(threadsRef.current);
    window.dispatchEvent(new Event('study-chat-threads-changed'));
  }, []);

  /**
   * Replaces the placeholder title with one the model derives from the first message.
   *
   * Returns false when the model could not be reached (no key, offline, bad JSON) so the caller
   * can install a short fallback — a conversation must never stay labelled "New conversation".
   */
  const nameThread = useCallback(
    async (threadId: string, firstMessage: string): Promise<boolean> => {
      try {
        const apiKey = await getDecryptedOpenRouterApiKey();
        if (!apiKey) return false;

        const response = await fetch('/api/study-chat/title', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-OpenRouter-Key': apiKey },
          body: JSON.stringify({ firstMessage, subject, model })
        });
        if (!response.ok) return false;

        const data = (await response.json()) as { title?: string | null; costUsd?: number };
        const title = data?.title?.trim();
        if (!title) return false;

        await applyThreadTitle(threadId, title);

        if (data.costUsd && data.costUsd > 0) {
          const bank = await db.questionBanks.get(bankId);
          if (bank) {
            await db.questionBanks.put({
              ...bank,
              actualCostUsd: (bank.actualCostUsd || 0) + data.costUsd,
              updatedAt: Date.now()
            });
          }
        }
        return true;
      } catch {
        return false;
      }
    },
    [bankId, subject, model, applyThreadTitle]
  );

  const persist = useCallback(
    (nextMessages: StoredChatMessage[], threadId: string | null, seedTitle?: string) => {      const id = threadId ?? activeIdRef.current;
      const existing = id ? threadsRef.current.find((t) => t.id === id) : null;
      const thread: ChatThread =
        existing ??
        createThread(bankId, {
          ...(item
            ? {
              questionId: item.questionId,
              questionLabel: `${item.serialCode} · ${item.topic}`
            }
            : {})
        });

      const updated: ChatThread = {
        ...thread,
        /**
         * The title is written by the model from the first message (see `nameThread`), never a
         * copy of what the student typed — a pasted question is unreadable in the narrow rail.
         * Until the model answers we keep a neutral placeholder, and a manual rename is never
         * overwritten.
         */
        title: thread.title,
        messages: nextMessages
      };

      void saveThread(updated);
      // Let the conversation rail (which lists threads) refresh without prop drilling.
      window.dispatchEvent(new Event('study-chat-threads-changed'));
      activeIdRef.current = updated.id;
      threadsRef.current = [updated, ...threadsRef.current.filter((t) => t.id !== updated.id)];
      setThreads(threadsRef.current);
      if (!id) setActiveId(updated.id);

      // Name a conversation once, from the message that started it. A thread the rail created
      // ahead of time ("+ New conversation") is still empty here, so an empty transcript counts
      // as new — otherwise that path never got an AI title. A manual rename is never overwritten.
      const needsName =
        Boolean(seedTitle) &&
        (!existing || existing.messages.length === 0) &&
        (!thread.title.trim() || thread.title === 'New conversation');

      if (needsName && seedTitle) {
        void nameThread(updated.id, seedTitle).then((named) => {
          if (named) return;
          const fallback = deriveFallbackThreadTitle({
            firstMessage: seedTitle,
            topics,
            subject,
            questionTopic: item?.topic
          });
          void applyThreadTitle(updated.id, fallback);
        });
      }
    },
    [bankId, item, topics, subject, nameThread, applyThreadTitle]
  );

  const startNewThread = () => {
    abortRef.current?.abort();
    setMessages([]);
    setActiveId(null);
    activeIdRef.current = null;
    setError(null);
    setShowThreads(false);
    inputRef.current?.focus();
  };

  const openThread = (thread: ChatThread) => {
    abortRef.current?.abort();
    setActiveId(thread.id);
    activeIdRef.current = thread.id;
    setMessages(thread.messages);
    setError(null);
    setShowThreads(false);
  };

  const removeThread = async (thread: ChatThread) => {
    await deleteThread(thread.id);
    const remaining = threads.filter((t) => t.id !== thread.id);
    setThreads(remaining);
    if (activeId === thread.id) {
      if (remaining.length > 0) {
        setActiveId(remaining[0].id);
        setMessages(remaining[0].messages);
      } else {
        setActiveId(null);
        setMessages([]);
      }
    }
  };

  const buildContext = useCallback(() => {
    const localized = item ? localizeItem(item, displayLanguage) : null;
    return {
      bankTitle,
      subject,
      topics: topics.slice(0, 40),
      displayLanguage,
      recentWrongTopics: recentWrongTopics.slice(0, 12),
      masterySummary,
      currentQuestion:
        localized && item
          ? {
            serialCode: localized.serialCode,
            type: localized.type,
            topic: localized.topic,
            difficulty: localized.difficulty,
            questionText: localized.renderedQuestionText,
            options: localized.shuffledOptions,
            // Never leak the answer before the student has checked it in practice mode.
            correctAnswer: answerRevealed ? localized.resolvedCorrectAnswer : undefined,
            unit: localized.unit,
            answerRemark: answerRevealed ? localized.answerRemark : undefined,
            steps: answerRevealed
              ? normalizeSolutionSteps(localized.renderedSteps).map((s) => ({
                title: s.title,
                explanation: s.explanation,
                formula: s.formula
              }))
              : undefined
          }
          : undefined
    };
  }, [item, displayLanguage, bankTitle, subject, topics, recentWrongTopics, masterySummary, answerRevealed]);

  /**
   * Sends a message and streams the reply.
   *
   * The assistant message is created empty and appended token-by-token, so the student sees the
   * answer forming instead of waiting on a spinner for the whole reply.
   */
  const handleSend = useCallback(
    async (rawText?: string) => {
      const text = (rawText ?? input).trim();
      if (!text || isStreaming) return;

      const apiKey = await getDecryptedOpenRouterApiKey();
      if (!apiKey) {
        setHasKey(false);
        const failed: StoredChatMessage[] = [
          ...messages,
          { id: `u-${Date.now()}`, role: 'user', content: text, createdAt: Date.now() },
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            error: true,
            createdAt: Date.now(),
            content:
              'Study Chat needs your own OpenRouter API key. Add one in Settings, then ask again. Your question bank stays on this device either way.'
          }
        ];
        setMessages(failed);
        persist(failed, activeId, text);
        setInput('');
        return;
      }

      const userMessage: StoredChatMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        content: text,
        createdAt: Date.now()
      };
      const assistantMessage: StoredChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: '',
        createdAt: Date.now()
      };

      const history = [...messages, userMessage];
      setMessages([...history, assistantMessage]);
      setInput('');
      setIsStreaming(true);
      setError(null);

      persist([...history, assistantMessage], activeId, text);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const response = await fetch('/api/study-chat?stream=1', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-OpenRouter-Key': apiKey
          },
          signal: controller.signal,
          body: JSON.stringify({
            model,
            messages: replayableMessages(history, REPLAY_TURNS),
            context: buildContext()
          })
        });

        if (!response.ok) {
          const body = await response.text();
          let message = body.slice(0, 300);
          try {
            message = JSON.parse(body)?.error || message;
          } catch {
            /* keep the slice */
          }
          throw new Error(message);
        }
        if (!response.body) throw new Error('The tutor returned an empty stream.');

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let acc = '';
        let cost = 0;

        const applyDelta = (delta: string) => {
          acc += delta;
          setMessages((prev) =>
            prev.map((m) => (m.id === assistantMessage.id ? { ...m, content: acc } : m))
          );
        };

        outer: for (; ;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data:')) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload) continue;
            let event: StreamEvent;
            try {
              event = JSON.parse(payload);
            } catch {
              continue;
            }

            if (event.type === 'delta' && event.text) {
              applyDelta(event.text);
            } else if (event.type === 'error') {
              throw new Error(event.message || 'The tutor could not answer.');
            } else if (event.type === 'done') {
              if (typeof event.costUsd === 'number') cost = event.costUsd;
              break outer;
            }
          }
        }

        // Persist the finished reply so it survives navigation and reload.
        const finished = [...history, { ...assistantMessage, content: acc }];
        setMessages(finished);
        persist(finished, activeId, text);

        if (cost > 0) {
          const bank = await db.questionBanks.get(bankId);
          if (bank) {
            await db.questionBanks.put({
              ...bank,
              actualCostUsd: (bank.actualCostUsd || 0) + cost,
              updatedAt: Date.now()
            });
          }
        }
      } catch (err) {
        // An abort is the student stopping the reply, not a failure.
        if (err instanceof DOMException && err.name === 'AbortError') {
          const partial = messages;
          void partial;
        } else {
          const message = err instanceof Error ? err.message : 'The tutor could not be reached.';
          setError(message);
          const failed = [
            ...history,
            {
              id: assistantMessage.id,
              role: 'assistant' as const,
              error: true,
              createdAt: Date.now(),
              content: message
            }
          ];
          setMessages(failed);
          persist(failed, activeId, text);
        }
      } finally {
        abortRef.current = null;
        setIsStreaming(false);
        inputRef.current?.focus();
      }
    },
    [input, isStreaming, messages, model, buildContext, persist, activeId, bankId]
  );

  const stopStreaming = () => {
    abortRef.current?.abort();
    setIsStreaming(false);
  };

  const suggestions = item
    ? answerRevealed
      ? [
        'Why is this the answer?',
        'Where would I lose marks on this question?',
        'Explain step 2 in simpler words.',
        `What else in ${item.topic} should I revise?`
      ]
      : [
        'What concept does this question test?',
        'Give me a hint without the answer.',
        'What formula am I expected to know here?',
        `What else in ${item.topic} should I revise?`
      ]
    : [
      'What should I revise first in this bank?',
      'Which topics am I weakest at?',
      'Make me a two-day revision plan.',
      'What is the most common mistake in this course?'
    ];

  return (
    <div
      className={cn(
        'flex flex-col h-full bg-white',
        !hideHeader && 'border-[#18181B] border-t lg:border-t-0 lg:border-l'
      )}
    >
      {/* Conversation toolbar. Present whenever thread controls are enabled — including when the
          dark header is hidden — so "conversations" and "new chat" never disappear. */}
      {!hideThreadControls && (
        <div
          className={cn(
            'shrink-0 px-2 py-1.5 flex items-center justify-between gap-2 border-b border-[#D4D4D8]',
            hideHeader ? 'bg-white' : 'bg-[#27272A] text-[#F4F4F6] border-b-[#3F3F46]'
          )}
        >
          <button
            type="button"
            onClick={() => setShowThreads((v) => !v)}
            aria-pressed={showThreads}
            aria-label="Conversations"
            title="Conversations"
            className={cn(
              'inline-flex items-center gap-1.5 font-mono-code text-[10px] font-bold px-1.5 py-1 cursor-pointer transition-colors',
              hideHeader
                ? showThreads
                  ? 'text-[#BE185D] bg-[#FDF2F8]'
                  : 'text-[#3F3F46] hover:text-[#BE185D]'
                : 'hover:bg-[#3F3F46]'
            )}
          >
            <PanelLeft className="w-3.5 h-3.5" />
            CONVERSATIONS ({threads.length})
          </button>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={startNewThread}
              title="New conversation"
              aria-label="New conversation"
              className={cn(
                'inline-flex items-center gap-1 font-mono-code text-[10px] font-bold px-1.5 py-1 cursor-pointer transition-colors',
                hideHeader ? 'text-[#BE185D] hover:underline' : 'hover:bg-[#3F3F46]'
              )}
            >
              <Plus className="w-3.5 h-3.5" /> New
            </button>
            {!hideHeader && (
              <button
                type="button"
                onClick={onClose}
                title="Close study chat"
                aria-label="Close study chat"
                className="p-1 hover:bg-[#3F3F46] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {!hideHeader && (
        <div className="px-3 py-2.5 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <MessageCircle className="w-4 h-4 text-[#F472B6] shrink-0" />
            <div className="min-w-0">
              <div className="font-mono-code text-xs font-bold">STUDY CHAT</div>
              <div className="font-mono-code text-[10px] text-[#A1A1AA] truncate">
                {item ? `${item.serialCode} · ${item.topic}` : bankTitle}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onClose}
              title="Close study chat"
              className="p-1 hover:bg-[#3F3F46] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Conversation list */}
      {showThreads && (
        <div className="shrink-0 border-b border-[#D4D4D8] bg-[#F4F4F6] max-h-[40%] overflow-y-auto">
          <div className="px-2 py-1.5 flex items-center justify-between">
            <span className="font-mono-code text-[10px] font-bold text-[#52525B]">
              CONVERSATIONS ({threads.length})
            </span>
            <button
              type="button"
              onClick={startNewThread}
              className="font-mono-code text-[10px] font-bold text-[#BE185D] underline cursor-pointer"
            >
              New
            </button>
          </div>
          {threads.length === 0 && (
            <p className="px-2 pb-2 text-[11px] text-[#71717A]">No saved conversations yet.</p>
          )}
          {threads.map((t) => (
            <div
              key={t.id}
              className={cn(
                'flex items-start gap-1 px-2 py-1.5 border-t border-[#E4E4E7]',
                t.id === activeId
                  ? 'bg-white ring-1 ring-inset ring-[#BE185D]'
                  : 'hover:bg-white/60'
              )}
            >
              <button
                type="button"
                onClick={() => openThread(t)}
                aria-current={t.id === activeId ? 'true' : undefined}
                className="flex-1 min-w-0 text-left cursor-pointer inline-flex items-start gap-1.5"
              >
                <MessageCircle
                  className={cn(
                    'w-3 h-3 shrink-0 mt-0.5',
                    t.id === activeId ? 'text-[#BE185D]' : 'text-[#A1A1AA]'
                  )}
                  fill={t.id === activeId ? '#BE185D' : 'none'}
                />
                <span className="min-w-0">
                  <span
                    className={cn(
                      'block text-[11px] truncate',
                      t.id === activeId
                        ? 'font-bold text-[#18181B]'
                        : 'font-semibold text-[#3F3F46]'
                    )}
                  >
                    {t.title}
                  </span>
                  <span className="block font-mono-code text-[9px] text-[#71717A] truncate">
                    {t.messages.length} messages
                    {t.questionLabel ? ` · ${t.questionLabel}` : ''}
                  </span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => void removeThread(t)}
                title="Delete conversation"
                className="p-1 text-[#71717A] hover:text-[#B91C1C] cursor-pointer shrink-0"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {hasKey === false && (
        <div className="p-3 bg-[#FFFBEB] border-b border-[#B45309] flex items-start gap-2 shrink-0">
          <AlertCircle className="w-3.5 h-3.5 text-[#B45309] shrink-0 mt-0.5" />
          <div className="text-[11px] text-[#18181B] leading-relaxed">
            Study Chat uses your own OpenRouter key so it never drains the shared quota.{' '}
            <button
              type="button"
              onClick={() => navigate('/settings')}
              className="underline font-bold text-[#B45309] cursor-pointer inline-flex items-center gap-1"
            >
              <SettingsIcon className="w-3 h-3" /> Add a key
            </button>
          </div>
        </div>
      )}

      <ScrollArea className="flex-1 min-h-0">
        <div className="py-3 px-6 space-y-3">
          {messages.length === 0 && (
            <div className="space-y-2.5">
              <p className="text-xs text-[#3F3F46] leading-relaxed">
                {item ? (
                  <>
                    Ask anything about <strong className="text-[#18181B]">this question</strong>.{' '}
                    {answerRevealed
                      ? 'The tutor can see the question, its options and the verified solution.'
                      : 'The tutor can see the question and its options — but not the answer, so it will guide you instead of telling you.'}
                  </>
                ) : (
                  <>
                    Ask anything about{' '}
                    <strong className="text-[#18181B]">this question bank</strong> — what to
                    revise first, which topics are weakest, or how the exam is structured.
                  </>
                )}
              </p>
              <div className="space-y-1.5">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void handleSend(s)}
                    disabled={isStreaming}
                    className="w-full text-left px-2.5 py-2 bg-[#FDF2F8] border border-[#BE185D]/40 hover:border-[#BE185D] font-mono-code text-[11px] text-[#9D174D] cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {s}
                  </button>
                ))}
              </div>

              {/* Guided prompts built from the student's own bank: easiest question to start
                  with, likely exam variants, and which unit to study first. */}
              {bankQuestions && bankQuestions.length > 0 && (
                <GuidedPrompts
                  questions={bankQuestions}
                  currentQuestion={null}
                  onAsk={(prompt) => void handleSend(prompt)}
                  disabled={isStreaming}
                />
              )}
            </div>
          )}

          {messages.map((entry) => {
            const isPending =
              isStreaming &&
              entry.role === 'assistant' &&
              messages[messages.length - 1]?.id === entry.id &&
              !entry.content;

            return (
              <div
                key={entry.id}
                /**
                 * Back-and-forth layout: the student's own words sit right, the tutor answers on
                 * the left, so a long tutoring session reads as a dialogue instead of one wall of
                 * text. Widths differ because tutor replies carry maths, diagrams and cards.
                 */
                className={cn(
                  'p-2.5 border',
                  entry.role === 'user'
                    ? 'ml-auto max-w-[85%] bg-[#FDF2F8] border-[#BE185D]/40'
                    : cn(
                      'mr-auto max-w-[92%]',
                      entry.error
                        ? 'bg-[#FEF2F2] border-[#B91C1C]'
                        : 'bg-[#F4F4F6] border-[#D4D4D8]'
                    )
                )}
              >
                <div className="flex items-start justify-between gap-2 mb-1">
                  <div
                    className={cn(
                      'font-mono-code text-[9px] font-bold',
                      entry.role === 'user'
                        ? 'text-[#BE185D]'
                        : entry.error
                          ? 'text-[#B91C1C]'
                          : 'text-[#52525B]'
                    )}
                  >
                    {entry.role === 'user' ? 'YOU' : entry.error ? 'ERROR' : 'TUTOR'}
                  </div>

                  {!isPending && entry.content.trim() && (
                    <div className="flex items-center gap-2">
                      <CopyButton
                        text={entry.content}
                        title={
                          entry.role === 'assistant' ? 'Copy this answer' : 'Copy your message'
                        }
                      />
                      {entry.role === 'assistant' && !isStreaming && (
                        <button
                          type="button"
                          onClick={() => void handleSend(entry.content)}
                          disabled={isStreaming}
                          title="Ask the tutor to redo this answer"
                          className="inline-flex items-center gap-1 font-mono-code text-[10px] font-bold text-[#71717A] hover:text-[#18181B] cursor-pointer transition-colors"
                        >
                          <RotateCcw className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {isPending ? (
                  <div className="flex items-center gap-1.5 text-[#52525B] font-mono-code text-[11px]">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Thinking…
                  </div>
                ) : (
                  <div className="text-xs sm:text-[13px] text-[#18181B]">
                    <ChatMarkdown
                      text={entry.content}
                      renderVisual={(visual) => {
                        if (visual.kind === 'playground') {
                          return (
                            <InteractivePlaygroundCanvas spec={visual.spec} />
                          );
                        }
                        if (visual.kind === 'diagram') {
                          return <QuestionDiagram spec={visual.spec} />;
                        }
                        if (visual.kind === 'checkpoint') {
                          return (
                            <ChatCheckpoint
                              title={visual.title}
                              questions={visual.questions}
                              onAnswered={(result) => {
                                // Let the student continue the lesson from the check itself.
                                if (result.correct < result.total) {
                                  void handleSend(
                                    `I got ${result.correct} of ${result.total} on your check. Please explain the ones I missed: ${result.missed.join('; ')}`
                                  );
                                }
                              }}
                            />
                          );
                        }
                        return (
                          <ChatFlashcards
                            cards={visual.cards}
                            title="Flashcards from this answer"
                          />
                        );
                      }}
                    />
                  </div>
                )}
              </div>
            );
          })}

          {isStreaming && messages[messages.length - 1]?.content && (
            <div className="flex items-center gap-1.5 font-mono-code text-[10px] text-[#71717A]">
              <Sparkles className="w-3 h-3 animate-pulse" />
              Tutor is writing…
            </div>
          )}

          {error && !isStreaming && (
            <div className="p-2 bg-[#FEF2F2] border border-[#B91C1C] text-[11px] text-[#18181B] flex items-start gap-1.5">
              <AlertCircle className="w-3.5 h-3.5 text-[#B91C1C] shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      <div className="p-2.5 border-t border-[#18181B] shrink-0 space-y-1.5">
        <textarea
          ref={inputRef}
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void handleSend();
            }
          }}
          placeholder="Ask about this question, or what to revise next…"
          className="w-full px-2.5 py-2 bg-white border border-[#18181B] text-xs text-[#18181B] resize-none"
        />
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1 flex items-center gap-1">
            <ModelPicker
              value={model}
              onChange={(id) => setModel(id)}
              variant="compact"
              placement="up"
              bordered={true}
            />
          </div>
          {isStreaming ? (
            <button
              type="button"
              onClick={stopStreaming}
              className="px-3 py-1.5 bg-[#18181B] hover:bg-[#3F3F46] text-white font-mono-code text-[11px] font-bold flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <Square className="w-3 h-3 fill-current" /> Stop
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={!input.trim()}
              className="px-3 py-1.5 bg-[#BE185D] hover:bg-[#9D174D] disabled:opacity-40 disabled:cursor-not-allowed text-white font-mono-code text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
