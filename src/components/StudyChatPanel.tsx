import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MessageCircle,
  Send,
  X,
  Loader2,
  Trash2,
  Sparkles,
  AlertCircle,
  Settings as SettingsIcon
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ModelPicker } from './ui/ModelPicker';
import { MathText } from './MathText';
import { getDecryptedOpenRouterApiKey, db } from '../db/database';
import { safeFetchJson, cn } from '../lib/utils';
import { DEFAULT_MODEL_ID } from '../lib/aiPricing';
import type { InstantiatedExamItem } from '../db/database';
import { normalizeSolutionSteps } from '../lib/parametricEngine';
import { localizeItem } from '../lib/lang';

interface StudyChatPanelProps {
  /** Current question, or null when the student is browsing the bank overview. */
  item?: InstantiatedExamItem | null;
  bankId: string;
  bankTitle: string;
  subject?: string;
  topics: string[];
  /** Topics of questions already answered wrong in this session. */
  recentWrongTopics: string[];
  displayLanguage: string;
  /** Whether the current answer has been revealed, so the tutor may discuss the solution. */
  answerRevealed: boolean;
  onClose: () => void;
  /** Set when embedded in a page that already provides a section title. */
  hideHeader?: boolean;
}

interface ChatEntry {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  error?: boolean;
}

const MAX_TURNS_SENT = 12;

export const StudyChatPanel: React.FC<StudyChatPanelProps> = ({
  item,
  bankId,
  bankTitle,
  subject,
  topics,
  recentWrongTopics,
  displayLanguage,
  answerRevealed,
  onClose,
  hideHeader = false
}) => {
  const navigate = useNavigate();
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [model, setModel] = useState(DEFAULT_MODEL_ID);
  const [hasKey, setHasKey] = useState<boolean | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Load the preferred model once, and check whether an API key exists.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const settings = await db.settings.get('default');
      if (cancelled) return;
      if (settings?.preferredModel) setModel(settings.preferredModel);
      const key = await getDecryptedOpenRouterApiKey();
      if (!cancelled) setHasKey(Boolean(key));
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [entries, isSending]);

  // Reset the thread whenever the student moves to a different question, so an answer about
  // question 3 is never mistaken for an answer about question 7.
  const questionKey = item?.questionId ?? 'bank-overview';
  const firstKeyRef = useRef(questionKey);
  useEffect(() => {
    if (firstKeyRef.current !== questionKey) {
      firstKeyRef.current = questionKey;
      setEntries([]);
    }
  }, [questionKey]);

  const handleSend = useCallback(
    async (rawText?: string) => {
      const text = (rawText ?? input).trim();
      if (!text || isSending) return;

      const apiKey = await getDecryptedOpenRouterApiKey();
      if (!apiKey) {
        setHasKey(false);
        setEntries((prev) => [
          ...prev,
          { id: `u-${Date.now()}`, role: 'user', content: text },
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            error: true,
            content:
              'Study Chat needs your own OpenRouter API key. Add one in Settings, then ask again. Your question bank stays on this device either way.'
          }
        ]);
        setInput('');
        return;
      }

      const userEntry: ChatEntry = { id: `u-${Date.now()}`, role: 'user', content: text };
      const history = [...entries, userEntry];
      setEntries(history);
      setInput('');
      setIsSending(true);

      try {
        const localized = item ? localizeItem(item, displayLanguage) : null;

        const payload = {
          model,
          messages: history
            .filter((e) => !e.error)
            .slice(-MAX_TURNS_SENT)
            .map((e) => ({ role: e.role, content: e.content })),
          context: {
            bankTitle,
            subject,
            topics: topics.slice(0, 40),
            displayLanguage,
            recentWrongTopics: recentWrongTopics.slice(0, 12),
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
          }
        };

        const { ok, data, error } = await safeFetchJson<{
          reply?: string;
          costUsd?: number;
          error?: string;
        }>('/api/study-chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-OpenRouter-Key': apiKey },
          body: JSON.stringify(payload)
        });

        if (!ok || !data?.reply) {
          throw new Error(error || data?.error || 'The tutor did not respond.');
        }

        setEntries((prev) => [
          ...prev,
          { id: `a-${Date.now()}`, role: 'assistant', content: data.reply! }
        ]);

        // Chat spend is real money; add it to the bank's running total like other AI calls.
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
      } catch (err) {
        setEntries((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            error: true,
            content: err instanceof Error ? err.message : 'The tutor could not be reached.'
          }
        ]);
      } finally {
        setIsSending(false);
        inputRef.current?.focus();
      }
    },
    [
      input,
      isSending,
      entries,
      model,
      bankTitle,
      subject,
      topics,
      displayLanguage,
      recentWrongTopics,
      item,
      answerRevealed,
      bankId
    ]
  );

  const suggestions = item
    ? answerRevealed
      ? [
        `Why is the answer ${Array.isArray(item.resolvedCorrectAnswer) ? item.resolvedCorrectAnswer.join(', ') : item.resolvedCorrectAnswer}?`,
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
        // In the exam it is a right-hand column on desktop and a stacked block on mobile, so the
        // border follows the layout instead of being supplied by the parent (which lost it once).
        // Embedded mode gets no border: the host page already frames the panel.
        !hideHeader && 'border-[#18181B] border-t lg:border-t-0 lg:border-l'
      )}
    >
      {/* Header — omitted when the host page already shows a section title. */}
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
          {entries.length > 0 && (
            <button
              type="button"
              onClick={() => setEntries([])}
              title="Clear this conversation"
              className="p-1 hover:bg-[#3F3F46] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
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

      {/* Model picker lives under the composer, like other chat UIs. */}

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

      {/* Conversation */}
      <ScrollArea className="flex-1 min-h-0">
        <div className="p-3 space-y-3">
          {entries.length === 0 && (
            <div className="space-y-2.5">
              <p className="text-xs text-[#3F3F46] leading-relaxed">
                {item ? (
                  <>
                    Ask anything about <strong className="text-[#18181B]">this question</strong>.{' '}
                    The tutor can see{' '}
                    {answerRevealed
                      ? 'the full question, its options and the verified solution.'
                      : 'the question and its options — but not the answer, so it will guide you instead of telling you.'}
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
                    disabled={isSending}
                    className="w-full text-left px-2.5 py-2 bg-[#FDF2F8] border border-[#BE185D]/40 hover:border-[#BE185D] font-mono-code text-[11px] text-[#9D174D] cursor-pointer transition-colors disabled:opacity-50"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {entries.map((entry) => (
            <div
              key={entry.id}
              className={`p-2.5 border ${entry.role === 'user'
                ? 'bg-[#FDF2F8] border-[#BE185D]/40'
                : entry.error
                  ? 'bg-[#FEF2F2] border-[#B91C1C]'
                  : 'bg-[#F4F4F6] border-[#D4D4D8]'
                }`}
            >
              <div
                className={`font-mono-code text-[9px] font-bold mb-1 ${entry.role === 'user'
                  ? 'text-[#BE185D]'
                  : entry.error
                    ? 'text-[#B91C1C]'
                    : 'text-[#52525B]'
                  }`}
              >
                {entry.role === 'user' ? 'YOU' : entry.error ? 'ERROR' : 'TUTOR'}
              </div>
              <div className="text-xs sm:text-[13px] text-[#18181B] leading-relaxed whitespace-pre-line break-words">
                <MathText text={entry.content} />
              </div>
            </div>
          ))}

          {isSending && (
            <div className="flex items-center gap-2 text-[#52525B] font-mono-code text-[11px]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Tutor is thinking…
            </div>
          )}
          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      {/* Composer */}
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
          {/* Minimal model switcher: one small pill, no labels or pricing chrome. */}
          <div className="min-w-0 flex-1 flex items-center gap-1">
            <ModelPicker
              value={model}
              onChange={(id) => setModel(id)}
              variant="compact"
              bordered={true}
              placement="up"
            />
          </div>
          <button
            type="button"
            onClick={() => void handleSend()}
            disabled={isSending || !input.trim()}
            className="px-3 py-1.5 bg-[#BE185D] hover:bg-[#9D174D] disabled:opacity-40 disabled:cursor-not-allowed text-white font-mono-code text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            {isSending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            Send
          </button>
        </div>
      </div>
    </div>
  );
};
