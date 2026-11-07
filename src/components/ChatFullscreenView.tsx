import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MessageCircle, PanelLeft, X } from 'lucide-react';
import type { QuestionBankRecord, QuestionRecord } from '../db/database';
import { db } from '../db/database';
import { formatMasteryForPrompt, summarizeMastery } from '../lib/mastery';
import { getDisplayLang } from '../lib/lang';
import { StudyChatPanel } from './StudyChatPanel';
import { StudyChatThreadsRail } from './StudyChatThreadsRail';

/**
 * Full-page Tutor Q chat — the ChatGPT-style layout: conversation sidebar on the left, the
 * transcript column in the middle. Everything the in-workspace panel does (streaming,
 * attachments, checkpoints, tool chips) works here; this shell only changes the frame.
 *
 * Thread selection stays synced through the existing `study-chat-open-thread` /
 * `study-chat-active-thread` DOM events, so the rail and the panel never drift apart.
 */

interface ChatFullscreenViewProps {
  bank: QuestionBankRecord;
  /** Bank questions, reloaded live so mastery data stays current. */
  questions: QuestionRecord[];
}

export const ChatFullscreenView: React.FC<ChatFullscreenViewProps> = ({
  bank,
  questions: initialQuestions
}) => {
  const navigate = useNavigate();
  const [questions, setQuestions] = useState<QuestionRecord[]>(initialQuestions);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  /** The mobile drawer dialog; it receives focus when the drawer opens. */
  const mobileSidebarRef = useRef<HTMLElement>(null);
  /** The control that opened the drawer, so closing it can hand focus back. */
  const sidebarOpenerRef = useRef<HTMLButtonElement | null>(null);

  // The tutor reads attempt stats from these records; checkpoints update them mid-session.
  useEffect(() => {
    let cancelled = false;
    const reload = () => {
      db.questions
        .where('bankId')
        .equals(bank.id)
        .toArray()
        .then((rows) => {
          if (!cancelled) setQuestions(rows);
        })
        .catch(() => {});
    };
    window.addEventListener('study-chat-mastery-updated', reload);
    return () => {
      cancelled = true;
      window.removeEventListener('study-chat-mastery-updated', reload);
    };
  }, [bank.id]);

  const topics = useMemo(
    () => Array.from(new Set(questions.map((q) => q.topic).filter(Boolean))),
    [questions]
  );
  const mastery = useMemo(() => summarizeMastery(questions), [questions]);
  const masterySummary = useMemo(() => formatMasteryForPrompt(mastery), [mastery]);
  const recentWrongTopics = useMemo(() => mastery.weakestTopics, [mastery]);

  const backToStudy = () => navigate(`/banks/${bank.id}/study`);

  // Mobile drawer a11y: Escape closes it (same close the scrim's tap uses), focus moves into
  // the drawer while it is open, and on close it returns to the button that opened it.
  useEffect(() => {
    if (!sidebarOpen) return;
    mobileSidebarRef.current?.focus();

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const opener = sidebarOpenerRef.current;
      sidebarOpenerRef.current = null;
      if (opener && opener.isConnected) opener.focus();
    };
  }, [sidebarOpen]);

  const rail = (
    <StudyChatThreadsRail
      bankId={bank.id}
      bankTitle={bank.title}
      // embedded: the rail's own "Back to tools" button is suppressed — the main toolbar's
      // single "← Study workspace" button is the one way back (two back buttons confused).
      embedded
      // Picking a conversation closes the mobile drawer; it used to stay over 85% of the
      // screen while the transcript switched behind it.
      onOpenThread={() => setSidebarOpen(false)}
    />
  );

  return (
    // h-dvh, not h-screen: 100vh is taller than the visible area while mobile browser
    // toolbars show, which pushed the composer's Send row out of reach (the shell is fixed).
    <div className="h-dvh flex overflow-hidden bg-sheet">
      {/* Desktop sidebar — persistent, ChatGPT-style. */}
      <aside className="hidden lg:flex lg:flex-col w-80 shrink-0 border-r-2 border-ink bg-white">
        {rail}
      </aside>

      {/* Mobile sidebar — overlay drawer, same rail. */}
      {sidebarOpen && (
        <div className="lg:hidden fixed inset-0 z-40 flex">
          <div
            className="absolute inset-0 bg-ink/50"
            aria-hidden="true"
            onClick={() => setSidebarOpen(false)}
          />
          <aside
            ref={mobileSidebarRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Conversations"
            className="relative flex flex-col w-[85%] max-w-xs bg-white border-r-2 border-ink"
          >
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close conversations"
              className="absolute top-2 right-2 z-10 p-1.5 hover:bg-booklet cursor-pointer"
            >
              <X className="w-4 h-4 text-pencil" />
            </button>
            {rail}
          </aside>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0">
        {/* Slim toolbar: sidebar toggle (mobile), identity, back to study. */}
        <div className="shrink-0 px-3 py-2 bg-ink text-booklet flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={(event) => {
                sidebarOpenerRef.current = event.currentTarget;
                setSidebarOpen(true);
              }}
              aria-label="Open conversations"
              aria-haspopup="dialog"
              className="lg:hidden p-1 hover:bg-pencil cursor-pointer"
            >
              <PanelLeft className="w-4 h-4" />
            </button>
            <span
              className="w-6 h-6 bg-magenta border border-ink text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <MessageCircle className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <div className="font-serif-exam text-sm font-bold truncate">
                Tutor Q — {bank.title}
              </div>
              <div className="font-mono-code text-caption text-border truncate">
                {bank.code}
                {bank.subject ? ` · ${bank.subject}` : ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={backToStudy}
            className="shrink-0 px-2.5 py-1 bg-white text-ink hover:bg-magenta-tint border border-ink font-mono-code text-xs font-bold cursor-pointer transition-colors"
          >
            ← Study workspace
          </button>
        </div>

        <div className="flex-1 min-h-0">
          <StudyChatPanel
            variant="fullscreen"
            item={null}
            bankId={bank.id}
            bankTitle={bank.title}
            subject={bank.subject}
            topics={topics}
            recentWrongTopics={recentWrongTopics}
            masterySummary={masterySummary}
            displayLanguage={getDisplayLang()}
            answerRevealed={false}
            onClose={backToStudy}
            hideHeader
            hideThreadControls
            bankQuestions={questions}
            onPractiseTopic={(topicList) => {
              // Same handoff the workspace tutor uses: the topics ride the URL so the
              // flow survives a reload and the student can still adjust the exam.
              const params = new URLSearchParams();
              params.set('topics', topicList.join('|'));
              navigate(`/banks/${bank.id}/setup?${params.toString()}`);
            }}
          />
        </div>
      </div>
    </div>
  );
};
