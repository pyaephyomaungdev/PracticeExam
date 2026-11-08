import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, MessageCircle, PanelLeft, X } from 'lucide-react';
import { useDialogFocusTrap } from '../hooks/useUIPrimitives';
import { useKeyboardSafeShellStyle } from '../hooks/useChatViewport';
import type { QuestionBankRecord, QuestionRecord } from '../db/database';
import { db } from '../db/database';
import { formatMasteryForPrompt, summarizeMastery } from '../lib/mastery';
import { getDisplayLang, scriptAttrs } from '../lib/lang';
import { TUTOR_NAME } from '../lib/tutorIdentity';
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

  const location = useLocation();
  // Back goes where the student came from (the bank page's "Ask Tutor Q" or the study
  // workspace); a direct visit with no in-app history falls back to the workspace.
  const backToStudy = () =>
    location.key !== 'default' ? navigate(-1) : navigate(`/banks/${bank.id}/study`);

  // Mobile drawer a11y: the shared dialog trap keeps Tab inside the drawer (it used to escape
  // to the page behind an aria-modal dialog), Escape closes it, and focus returns to the
  // button that opened it.
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  useDialogFocusTrap(sidebarOpen, mobileSidebarRef, closeSidebar);
  // With the on-screen keyboard open, pin the shell to the visible area so the Send row and the
  // latest reply are not hidden under the keyboard.
  const keyboardSafeStyle = useKeyboardSafeShellStyle();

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
    <div className="h-dvh flex overflow-hidden bg-sheet" style={keyboardSafeStyle}>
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
            {/* Its own header row: the floating ✕ used to sit on top of the rail's full-width
                "New conversation" button, so a tap on its right end closed the drawer. */}
            <div className="shrink-0 h-11 px-3 flex items-center justify-between border-b-2 border-ink bg-ink text-white">
              <span className="font-mono-code text-xs font-bold">Conversations</span>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                aria-label="Close conversations"
                className="min-h-8 min-w-8 inline-flex items-center justify-center border border-white/30 hover:bg-pencil cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden />
              </button>
            </div>
            <div className="flex-1 min-h-0 flex flex-col">{rail}</div>
          </aside>
        </div>
      )}

      {/* The page's main landmark, with its one h1. */}
      <main className="flex-1 flex flex-col min-w-0">
        {/* Slim toolbar: sidebar toggle (mobile), identity, back to study. */}
        <div className="shrink-0 px-3 py-2 bg-ink text-booklet flex items-start justify-between gap-2">
          <div className="flex items-start gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open conversations"
              aria-haspopup="dialog"
              className="lg:hidden min-h-11 min-w-11 sm:min-h-8 sm:min-w-8 -ml-1.5 inline-flex items-center justify-center hover:bg-pencil cursor-pointer shrink-0"
            >
              <PanelLeft className="w-4 h-4" aria-hidden />
            </button>
            <span
              className="mt-2.5 sm:mt-1 w-6 h-6 bg-magenta border border-ink text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <MessageCircle className="w-3.5 h-3.5" />
            </span>
            {/* Wraps instead of truncating: at 390 px "Tutor Q — {bank}" lost most of the bank
                name, and Myanmar titles need the taller line box. */}
            <div className="min-w-0">
              {/* On a phone the bank's name is left for the code line below: a long title took five
                  lines of a 640px screen. Screen readers still hear it. */}
              <h1 className="font-serif-exam text-sm font-bold min-w-0 break-words">
                {TUTOR_NAME}
                <span {...scriptAttrs(bank.title)} className="sr-only sm:not-sr-only">
                  {' — '}
                  {bank.title}
                </span>
              </h1>
              <div className="font-mono-code text-xs text-border min-w-0 break-words">
                {bank.code}
                {bank.subject ? (
                  <>
                    {' · '}
                    <span {...scriptAttrs(bank.subject)}>{bank.subject}</span>
                  </>
                ) : null}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={backToStudy}
            className="shrink-0 min-h-11 sm:min-h-9 px-2.5 py-1 bg-white text-ink hover:bg-magenta-tint border border-ink font-mono-code text-xs font-bold cursor-pointer transition-colors inline-flex items-center gap-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden />
            Back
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
      </main>
    </div>
  );
};
