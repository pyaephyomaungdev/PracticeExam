import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams
} from 'react-router-dom';
import { ArrowLeft, Settings } from 'lucide-react';
import {
  db,
  type ExamSessionRecord,
  type QuestionBankRecord,
  type QuestionRecord,
  type SelectionStrategy
} from './db/database';
import { loadExampleBank } from './lib/seedBanks';
import { instantiateQuestionItem, selectQuestionsForExam } from './lib/parametricEngine';
import { initAutoBackupCoordinator } from './lib/backup/autoBackupCoordinator';
import { HomeView } from './components/HomeView';
import { BankView } from './components/BankView';
import { ExamSetupView } from './components/ExamSetupView';
import { ReviewDrillLauncher } from './components/ReviewDrillLauncher';
import { ProgressView } from './components/ProgressView';
import { SettingsView } from './components/SettingsView';
import { FeaturesView } from './components/FeaturesView';
import { PrivacyView } from './components/PrivacyView';
import { TermsView } from './components/TermsView';
import { LandingView } from './components/LandingView';
import { MarketingLayout } from './components/MarketingLayout';
import {
  Button,
  Logo,
  LogoLoader,
  MIN_LOGO_LOAD_MS,
  useMinLoadingDuration,
  useNativeDialogLightDismiss
} from './components/ui';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ErrorBoundary } from './components/ErrorBoundary';
// Type-only imports: these views mount through the lazy loaders below, but their prop types
// still describe what the route wrappers pass. Keeps them out of the initial bundle.
import type { GeneratorStudioView } from './components/GeneratorStudioView';
import type { ExamSessionView } from './components/ExamSessionView';
import type { ExamReviewView } from './components/ExamReviewView';

// Route-level splitting: the compiler studio and both exam screens are the heaviest views and are
// only reachable after a deliberate click, so they load on demand instead of blocking first paint.
const loadGeneratorStudioView = () =>
  import('./components/GeneratorStudioView').then((m) => ({ default: m.GeneratorStudioView }));
const loadExamSessionView = () =>
  import('./components/ExamSessionView').then((m) => ({ default: m.ExamSessionView }));
const loadExamReviewView = () =>
  import('./components/ExamReviewView').then((m) => ({ default: m.ExamReviewView }));
const loadChatFullscreenView = () =>
  import('./components/ChatFullscreenView').then((m) => ({ default: m.ChatFullscreenView }));
const loadStudyWorkspaceView = () =>
  import('./components/StudyWorkspaceView').then((m) => ({ default: m.StudyWorkspaceView }));

const ChatFullscreenView = lazy(loadChatFullscreenView);
const StudyWorkspaceView = lazy(loadStudyWorkspaceView);

/**
 * Centred, full-viewport loading state for lazily-loaded routes.
 *
 * Uses the animated falling-blocks LogoLoader on the booklet-paper ground.
 */
function RouteFallback() {
  return <LogoLoader label="Loading" fullscreen />;
}

/** Where the bank list lives. The marketing site owns `/`; everything the user operates lives outside it. */
export const APP_HOME = '/app';

/** Pages with the marketing header and footer. Every other route is the app and never shows a footer. */
const MARKETING_PATHS = ['/', '/features', '/privacy', '/terms'];

function MarketingPage({ children }: { children: React.ReactNode }) {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-10 focus:outline-none"
    >
      {children}
    </main>
  );
}

function HomeRoute() {
  const navigate = useNavigate();
  const [banks, setBanks] = useState<QuestionBankRecord[] | undefined>(undefined);
  const showLoading = useMinLoadingDuration(banks === undefined, MIN_LOGO_LOAD_MS, 'home');

  const loadBanks = async () => {
    setBanks(await db.questionBanks.orderBy('updatedAt').reverse().toArray());
  };

  useEffect(() => {
    void loadBanks();
  }, []);

  if (showLoading || banks === undefined) {
    return <LogoLoader label="Loading question banks" />;
  }

  return (
    <HomeView
      banks={banks}
      onOpenBank={(id) => navigate(`/banks/${id}`)}
      onCreate={() => navigate('/create')}
      onRefresh={loadBanks}
      onOpenProgress={() => navigate('/progress')}
      onLoadExample={async () => {
        const id = await loadExampleBank();
        await loadBanks();
        navigate(`/banks/${id}`);
      }}
    />
  );
}

function CreateBankRoute() {
  const navigate = useNavigate();
  const [StudioComponent, setStudioComponent] = useState<React.ComponentType<
    React.ComponentProps<typeof GeneratorStudioView>
  > | null>(null);
  const showLoading = useMinLoadingDuration(StudioComponent === null, MIN_LOGO_LOAD_MS, 'create');

  useEffect(() => {
    let cancelled = false;
    loadGeneratorStudioView().then((m) => {
      if (!cancelled) setStudioComponent(() => m.default);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (showLoading || !StudioComponent) {
    return <LogoLoader label="Loading question bank studio" />;
  }

  return (
    <StudioComponent
      onCancel={() => navigate(APP_HOME)}
      onBankCreated={(id) => navigate(`/banks/${id}`)}
    />
  );
}

function BankDetailRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(undefined);
  const showLoading = useMinLoadingDuration(bank === undefined, MIN_LOGO_LOAD_MS, bankId);

  useEffect(() => {
    setBank(undefined);
    if (!bankId) {
      setBank(null);
      return;
    }
    db.questionBanks.get(bankId).then((record) => setBank(record ?? null));
  }, [bankId]);

  if (showLoading || bank === undefined) {
    return <LogoLoader label="Loading question bank" />;
  }
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return (
    <BankView
      bank={bank}
      onBack={() => navigate(APP_HOME)}
      onTakeExam={() => navigate(`/banks/${bank.id}/setup`)}
      onStudy={() => navigate(`/banks/${bank.id}/study`)}
      onExpandBank={() => navigate(`/banks/${bank.id}/expand`)}
      onReview={(s) => navigate(`/exams/${s.id}/review`)}
      onDrillReview={() => navigate(`/banks/${bank.id}/review`)}
      onDrillTopic={(topic) =>
        navigate(`/banks/${bank.id}/setup?topics=${encodeURIComponent(topic)}`)
      }
      onDeleted={() => navigate(APP_HOME)}
      onOpenTutor={() => navigate(`/banks/${bank.id}/chat`)}
    />
  );
}

/** All-banks progress & readiness dashboard. */
function ProgressRoute() {
  const navigate = useNavigate();
  return (
    <ProgressView
      onBack={() => navigate(APP_HOME)}
      onCreate={() => navigate('/create')}
      onOpenBank={(bankId) => navigate(`/banks/${bankId}`)}
      onDrillReview={(bankId) => navigate(`/banks/${bankId}/review`)}
      onDrillTopic={(bankId, topic) =>
        navigate(`/banks/${bankId}/setup?topics=${encodeURIComponent(topic)}`)
      }
    />
  );
}

/** Study mode: flashcards, a study guide and important notes. No timer, no grading. */
function StudyModeRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(undefined);
  const [questions, setQuestions] = useState<QuestionRecord[] | undefined>(undefined);
  const isDataLoading = bank === undefined || questions === undefined;
  const showLoading = useMinLoadingDuration(isDataLoading, MIN_LOGO_LOAD_MS, bankId);

  useEffect(() => {
    setBank(undefined);
    setQuestions(undefined);
    if (!bankId) {
      setBank(null);
      setQuestions([]);
      return;
    }
    db.questionBanks.get(bankId).then((record) => setBank(record ?? null));
    db.questions.where('bankId').equals(bankId).toArray().then(setQuestions);
  }, [bankId]);

  if (showLoading || bank === undefined || questions === undefined) {
    return <LogoLoader label="Opening study workspace" fullscreen />;
  }
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return (
    <Suspense fallback={<RouteFallback />}>
      <StudyWorkspaceView
        bank={bank}
        questions={questions}
        onBack={() => navigate(`/banks/${bank.id}`)}
      />
    </Suspense>
  );
}

function ExpandBankRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(undefined);
  const [StudioComponent, setStudioComponent] = useState<React.ComponentType<
    React.ComponentProps<typeof GeneratorStudioView>
  > | null>(null);
  const isDataLoading = bank === undefined || StudioComponent === null;
  const showLoading = useMinLoadingDuration(isDataLoading, MIN_LOGO_LOAD_MS, bankId);

  useEffect(() => {
    let cancelled = false;
    setBank(undefined);
    loadGeneratorStudioView().then((m) => {
      if (!cancelled) setStudioComponent(() => m.default);
    });
    if (!bankId) {
      setBank(null);
      return () => {
        cancelled = true;
      };
    }
    db.questionBanks.get(bankId).then((record) => {
      if (!cancelled) setBank(record ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [bankId]);

  if (showLoading || bank === undefined || !StudioComponent) {
    return <LogoLoader label="Loading question bank" />;
  }
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return (
    <StudioComponent
      appendToBank={bank}
      onCancel={() => navigate(`/banks/${bank.id}`)}
      onBankCreated={(id) => navigate(`/banks/${id}`)}
    />
  );
}

/** Review drill launch pad: shows the spaced-repetition queue due for this bank. */
function ReviewDrillRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(undefined);
  const showLoading = useMinLoadingDuration(bank === undefined, MIN_LOGO_LOAD_MS, bankId);

  useEffect(() => {
    setBank(undefined);
    if (!bankId) {
      setBank(null);
      return;
    }
    db.questionBanks.get(bankId).then((record) => setBank(record ?? null));
  }, [bankId]);

  if (showLoading || bank === undefined) {
    return <LogoLoader label="Preparing review drill" />;
  }
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return (
    <ReviewDrillLauncher
      bank={bank}
      onBack={() => navigate(`/banks/${bank.id}`)}
      onStart={(sessionId) => navigate(`/exams/${sessionId}`)}
    />
  );
}

/** Full-page Tutor Q chat: the ChatGPT-style conversation shell for one bank. */
function ChatFullscreenRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(undefined);
  // Waits for the questions too: the view copies them into state once, so mounting before
  // they arrived left topics and mastery empty for the whole visit on slow devices.
  const [questions, setQuestions] = useState<QuestionRecord[] | undefined>(undefined);
  const isDataLoading = bank === undefined || questions === undefined;
  const showLoading = useMinLoadingDuration(isDataLoading, MIN_LOGO_LOAD_MS, bankId);

  useEffect(() => {
    let cancelled = false;
    setBank(undefined);
    setQuestions(undefined);
    if (!bankId) {
      setBank(null);
      setQuestions([]);
      return;
    }
    db.questionBanks
      .get(bankId)
      .then((record) => {
        if (!cancelled) setBank(record ?? null);
      })
      .catch(() => {
        if (!cancelled) setBank(null);
      });
    db.questions
      .where('bankId')
      .equals(bankId)
      .toArray()
      .then((rows) => {
        if (!cancelled) setQuestions(rows);
      })
      .catch(() => {
        if (!cancelled) setQuestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [bankId]);

  if (showLoading || bank === undefined || questions === undefined) {
    return <LogoLoader label="Preparing Tutor Q" />;
  }
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return <ChatFullscreenView bank={bank} questions={questions} />;
}

function ExamSetupRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(undefined);
  const showLoading = useMinLoadingDuration(bank === undefined, MIN_LOGO_LOAD_MS, bankId);

  useEffect(() => {
    setBank(undefined);
    if (!bankId) {
      setBank(null);
      return;
    }
    db.questionBanks.get(bankId).then((record) => setBank(record ?? null));
  }, [bankId]);

  if (showLoading || bank === undefined) {
    return <LogoLoader label="Preparing exam setup" />;
  }
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return (
    <ExamSetupView
      bank={bank}
      onBack={() => navigate(`/banks/${bank.id}`)}
      onStart={(s) => navigate(`/exams/${s.id}`)}
    />
  );
}

function ExamSessionRoute() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const [session, setSession] = useState<ExamSessionRecord | null | undefined>(undefined);
  const [SessionComponent, setSessionComponent] = useState<React.ComponentType<
    React.ComponentProps<typeof ExamSessionView>
  > | null>(null);
  const isDataLoading = session === undefined || SessionComponent === null;
  const showLoading = useMinLoadingDuration(isDataLoading, MIN_LOGO_LOAD_MS, sessionId);
  const timerNormalizedRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSession(undefined);
    loadExamSessionView().then((m) => {
      if (!cancelled) setSessionComponent(() => m.default);
    });
    if (!sessionId) {
      setSession(null);
      return () => {
        cancelled = true;
      };
    }
    db.examSessions.get(sessionId).then((record) => {
      if (!cancelled) setSession(record ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  // Ensure a freshly created timed exam starts its wall-clock timer after the loading screen
  // finishes. Sessions still sitting on the pre-start briefing are skipped — their clock is
  // anchored by the briefing's Begin press, never by the loader.
  useEffect(() => {
    if (
      !showLoading &&
      session &&
      session.elapsedSec === 0 &&
      session.briefedAt &&
      timerNormalizedRef.current !== session.id &&
      Date.now() - session.startedAt < MIN_LOGO_LOAD_MS + 5000
    ) {
      timerNormalizedRef.current = session.id;
      const now = Date.now();
      const updated = { ...session, startedAt: now };
      setSession(updated);
      void db.examSessions.update(session.id, { startedAt: now });
    }
  }, [showLoading, session]);

  if (showLoading || session === undefined || !SessionComponent) {
    return <LogoLoader label="Loading exam session" fullscreen />;
  }
  if (session === null) return <Navigate to={APP_HOME} replace />;
  // A finished paper never renders as a live session again: finalize guards make
  // re-grading a no-op, and routing sends the revisit straight to the review.
  if (session.status === 'completed') {
    return <Navigate to={`/exams/${session.id}/review`} replace />;
  }

  return (
    <SessionComponent
      session={session}
      onSessionCompleted={(completed) => navigate(`/exams/${completed.id}/review`)}
      onExitSession={() => navigate(`/banks/${session.bankId}`)}
    />
  );
}

function ExamReviewRoute() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const [session, setSession] = useState<ExamSessionRecord | null | undefined>(undefined);
  const [ReviewComponent, setReviewComponent] = useState<React.ComponentType<
    React.ComponentProps<typeof ExamReviewView>
  > | null>(null);
  const isDataLoading = session === undefined || ReviewComponent === null;
  const showLoading = useMinLoadingDuration(isDataLoading, MIN_LOGO_LOAD_MS, sessionId);

  useEffect(() => {
    let cancelled = false;
    setSession(undefined);
    loadExamReviewView().then((m) => {
      if (!cancelled) setReviewComponent(() => m.default);
    });
    if (!sessionId) {
      setSession(null);
      return () => {
        cancelled = true;
      };
    }
    db.examSessions.get(sessionId).then((record) => {
      if (!cancelled) setSession(record ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  if (showLoading || session === undefined || !ReviewComponent) {
    return <LogoLoader label="Loading exam results" />;
  }
  if (session === null) return <Navigate to={APP_HOME} replace />;

  const handleRetake = async (strategy: SelectionStrategy) => {
    const qs = await db.questions.where('bankId').equals(session.bankId).toArray();
    // Same topic scope as the paper being retaken (it was dropped before, so a topic drill's
    // retake drew from the whole bank).
    const items = selectQuestionsForExam(qs, session.totalQuestions, strategy, undefined, {
      blueprint: session.blueprint,
      topics: session.topics
    });
    // An emptied bank used to produce a zero-item paper that crashed the exam screen.
    if (items.length === 0) {
      throw new Error('This bank has no questions to build a new paper from.');
    }
    const next: ExamSessionRecord = {
      ...session,
      id: `exam-${Date.now()}`,
      selectionStrategy: strategy,
      elapsedSec: 0,
      startedAt: Date.now(),
      completedAt: undefined,
      status: 'in_progress',
      // The retake is submitted by hand unless its own clock runs out — never
      // inherit the previous paper's auto-submit flag.
      autoSubmitted: false,
      // A new paper starts on its briefing card (the countdown waits for Begin) and with no
      // time analytics from the previous attempt.
      briefedAt: undefined,
      itemDwellSec: undefined,
      score: 0,
      totalQuestions: items.length,
      blueprint: session.blueprint,
      totalMarks: session.blueprint?.totalMarks ?? session.totalMarks,
      maxMarks: session.blueprint?.totalMarks ?? session.maxMarks,
      earnedMarks: 0,
      items
    };
    await db.examSessions.put(next);
    navigate(`/exams/${next.id}`);
  };

  /**
   * "Retry what I missed": an untimed practice paper of exactly the questions missed here,
   * in a new order, with fresh numbers for parametric items. Each item keeps the marks it had
   * on the original paper, so the score means the same thing.
   */
  const handleRetryMissed = async () => {
    const missed = session.items.filter((it) => !it.isCorrect);
    const missedIds = Array.from(new Set(missed.map((it) => it.questionId)));
    if (missedIds.length === 0) {
      throw new Error('You got every question right — there is nothing to retry.');
    }
    const records = (await db.questions.bulkGet(missedIds)).filter((q): q is QuestionRecord =>
      Boolean(q)
    );
    if (records.length === 0) {
      throw new Error('The questions you missed are no longer in this bank.');
    }
    const original = new Map(missed.map((it) => [it.questionId, it]));
    const shuffled = [...records].sort(() => Math.random() - 0.5);
    const items = shuffled.map((q) => {
      const fresh = instantiateQuestionItem(q);
      const was = original.get(q.id);
      return { ...fresh, marks: was?.marks ?? fresh.marks, negativeMarks: was?.negativeMarks };
    });
    const totalMarks = items.reduce((sum, it) => sum + (it.marks ?? 1), 0);
    const next: ExamSessionRecord = {
      id: `exam-${Date.now()}`,
      bankId: session.bankId,
      bankTitle: session.bankTitle,
      mode: 'practice',
      selectionStrategy: 'retry_missed',
      timeLimitSec: session.timeLimitSec,
      elapsedSec: 0,
      startedAt: Date.now(),
      status: 'in_progress',
      score: 0,
      totalQuestions: items.length,
      totalMarks,
      maxMarks: totalMarks,
      topics: session.topics,
      items
    };
    await db.examSessions.put(next);
    navigate(`/exams/${next.id}`);
  };

  return (
    <ReviewComponent
      session={session}
      onRetakeRandomized={handleRetake}
      onRetryMissed={handleRetryMissed}
      onBackToDashboard={() => navigate(`/banks/${session.bankId}`)}
    />
  );
}

function SettingsRoute() {
  const navigate = useNavigate();
  return <SettingsView onBack={() => navigate(APP_HOME)} />;
}

interface HeaderContextInfo {
  backLabel: string;
  backTo: string;
  title: string;
}

export function resetAllScrolls() {
  if (typeof window !== 'undefined') {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }
  const viewports = document.querySelectorAll<HTMLElement>(
    '[data-slot="scroll-area-viewport"], [data-radix-scroll-area-viewport]'
  );
  viewports.forEach((el) => {
    el.scrollTop = 0;
    el.scrollLeft = 0;
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    }
  });
}

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const examScrollContainerRef = useRef<HTMLDivElement>(null);
  const lastLogoClickAtRef = useRef<number>(0);
  const landingDialogRef = useRef<HTMLDialogElement>(null);
  const [scrolledPastBack, setScrolledPastBack] = useState(false);

  useNativeDialogLightDismiss(landingDialogRef);

  const handleAppLogoClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const now = Date.now();
    const elapsed = now - lastLogoClickAtRef.current;
    if (lastLogoClickAtRef.current > 0 && elapsed <= 2000) {
      e.preventDefault();
      lastLogoClickAtRef.current = 0;
      const dialog = landingDialogRef.current;
      if (dialog && !dialog.open) {
        dialog.showModal();
      }
      return;
    }
    lastLogoClickAtRef.current = now;
  };

  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
    const coordinator = initAutoBackupCoordinator(db);
    return () => {
      coordinator.destroy();
    };
  }, []);
  const [headerContext, setHeaderContext] = useState<HeaderContextInfo | null>(null);

  const isActiveExamPage = /^\/exams\/[^/]+\/?$/.test(location.pathname);
  /** Study mode takes over the whole viewport like the exam does, instead of sitting in the app shell. */
  const isStudyPage = /^\/banks\/[^/]+\/study\/?$/.test(location.pathname);
  /** The full-page chat takes over the viewport like study mode — no app header or shell. */
  const isChatPage = /^\/banks\/[^/]+\/chat\/?$/.test(location.pathname);

  // Set history scroll restoration to manual so the browser doesn't retain old scroll positions on navigation
  useEffect(() => {
    if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
      window.history.scrollRestoration = 'manual';
    }
  }, []);

  // Reset body scroll position & resolve route title/back target when route changes
  useEffect(() => {
    setScrolledPastBack(false);
    resetAllScrolls();

    // Re-verify scroll at top on next animation frame and after short microtasks for async view rendering
    const rafId = requestAnimationFrame(resetAllScrolls);
    const timers = [setTimeout(resetAllScrolls, 40), setTimeout(resetAllScrolls, 150)];

    // The bank/session lookups below are async: a slow result must never paint the previous
    // route's title and back target onto the page the student has already moved to.
    let cancelled = false;
    const cleanup = () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      timers.forEach(clearTimeout);
    };
    const setHeaderIfCurrent = (next: HeaderContextInfo) => {
      if (!cancelled) setHeaderContext(next);
    };

    const path = location.pathname;
    if (path === '/create') {
      setHeaderContext({
        backLabel: 'Cancel',
        backTo: APP_HOME,
        title: 'Add your study materials'
      });
      return cleanup;
    }
    if (path === '/settings') {
      setHeaderContext({ backLabel: 'Back', backTo: APP_HOME, title: 'Settings' });
      return cleanup;
    }
    if (path === '/progress') {
      setHeaderContext({ backLabel: 'All banks', backTo: APP_HOME, title: 'Progress & readiness' });
      return cleanup;
    }

    const setupMatch = path.match(/^\/banks\/([^/]+)\/setup\/?$/);
    if (setupMatch) {
      const bId = setupMatch[1];
      setHeaderContext(null);
      db.questionBanks
        .get(bId)
        .then((b) => {
          setHeaderIfCurrent({
            backLabel: 'Back',
            backTo: `/banks/${bId}`,
            title: b ? `Set up your exam — ${b.title}` : 'Set up your exam'
          });
        })
        .catch(() => {});
      return cleanup;
    }

    const bankMatch = path.match(/^\/banks\/([^/]+)\/?$/);
    if (bankMatch) {
      const bId = bankMatch[1];
      setHeaderContext(null);
      db.questionBanks
        .get(bId)
        .then((b) => {
          setHeaderIfCurrent({
            backLabel: 'All banks',
            backTo: APP_HOME,
            title: b ? b.title : 'Question Bank'
          });
        })
        .catch(() => {});
      return cleanup;
    }

    const reviewMatch = path.match(/^\/exams\/([^/]+)\/review\/?$/);
    if (reviewMatch) {
      const sId = reviewMatch[1];
      setHeaderContext(null);
      db.examSessions
        .get(sId)
        .then((s) => {
          // Same destination as the page's own button: the bank the paper came from.
          setHeaderIfCurrent({
            backLabel: s ? 'Back to bank' : 'All banks',
            backTo: s ? `/banks/${s.bankId}` : APP_HOME,
            title: s ? `Results — ${s.bankTitle}` : 'Results'
          });
        })
        .catch(() => {});
      return cleanup;
    }

    setHeaderContext(null);
    return cleanup;
  }, [location.pathname, location.search, location.key]);

  const handleBodyScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const top = e.currentTarget.scrollTop;
    const shouldShow = top > 44;
    if (shouldShow !== scrolledPastBack) {
      setScrolledPastBack(shouldShow);
    }
  };

  const normalizedPath = location.pathname.replace(/\/+$/, '') || '/';
  if (MARKETING_PATHS.includes(normalizedPath)) {
    return (
      <MarketingLayout>
        <Routes>
          <Route path="/" element={<LandingView />} />
          <Route
            path="/features"
            element={
              <MarketingPage>
                <FeaturesView />
              </MarketingPage>
            }
          />
          <Route
            path="/privacy"
            element={
              <MarketingPage>
                <PrivacyView />
              </MarketingPage>
            }
          />
          <Route
            path="/terms"
            element={
              <MarketingPage>
                <TermsView />
              </MarketingPage>
            }
          />
        </Routes>
      </MarketingLayout>
    );
  }

  if (isActiveExamPage) {
    return (
      <ScrollArea viewportRef={examScrollContainerRef} className="h-dvh bg-booklet text-ink">
        <Routes>
          <Route
            path="/exams/:sessionId"
            element={
              <ErrorBoundary
                title="This exam screen could not be displayed"
                description="Your answers are saved in this browser. Reload the page to return to your exam in progress — nothing you entered is lost."
              >
                <Suspense fallback={<RouteFallback />}>
                  <ExamSessionRoute />
                </Suspense>
              </ErrorBoundary>
            }
          />
        </Routes>
      </ScrollArea>
    );
  }

  if (isStudyPage) {
    return (
      <div className="h-dvh bg-booklet text-ink overflow-hidden">
        <Routes>
          <Route
            path="/banks/:bankId/study"
            element={
              <ErrorBoundary
                title="Study mode could not be displayed"
                description="Your question banks are stored in this browser. Reload, or go back to your banks and try again."
              >
                <Suspense fallback={<RouteFallback />}>
                  <StudyModeRoute />
                </Suspense>
              </ErrorBoundary>
            }
          />
        </Routes>
      </div>
    );
  }

  if (isChatPage) {
    return (
      <div className="h-dvh bg-booklet text-ink overflow-hidden">
        <Routes>
          <Route
            path="/banks/:bankId/chat"
            element={
              <ErrorBoundary
                title="The chat could not be displayed"
                description="Your conversations are stored in this browser. Reload, or go back to your banks and try again."
              >
                <Suspense fallback={<RouteFallback />}>
                  <ChatFullscreenRoute />
                </Suspense>
              </ErrorBoundary>
            }
          />
        </Routes>
      </div>
    );
  }

  const showContextualHeader = Boolean(headerContext && scrolledPastBack);

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden overscroll-none bg-booklet text-ink">
      {/* Fixed Top Header — Never Overlapped by Body Scrollbar */}
      <header className="shrink-0 bg-ink text-white border-b border-pencil z-30 pt-[env(safe-area-inset-top)]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          {/* Animated Morph Slot: [Logo + Practice Exam] <-> [Back Button + Page/Form Title] */}
          <div className="relative h-9 flex-1 min-w-0 overflow-hidden flex items-center">
            {/* Layer 1: Default Brand Logo & Title */}
            <div
              className={`absolute inset-0 flex items-center transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none ${
                showContextualHeader
                  ? '-translate-y-full opacity-0 pointer-events-none'
                  : 'translate-y-0 opacity-100'
              }`}
            >
              <Link
                to={APP_HOME}
                onClick={handleAppLogoClick}
                title="Click twice within 2 seconds to return to the Landing Page"
                className="font-serif-exam text-lg font-bold cursor-pointer inline-flex items-center gap-2.5 sm:gap-3 text-white"
              >
                <Logo />
                <span>Practice Exam</span>
              </Link>
            </div>

            {/* Layer 2: Contextual Back Button + Page/Form Title (When Scrolled Past Back Button) */}
            <div
              className={`absolute inset-0 flex items-center gap-2.5 sm:gap-3 min-w-0 transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none ${
                showContextualHeader
                  ? 'translate-y-0 opacity-100'
                  : 'translate-y-full opacity-0 pointer-events-none'
              }`}
            >
              {headerContext && (
                <>
                  <button
                    type="button"
                    onClick={() => navigate(headerContext.backTo)}
                    className="px-2.5 py-1 bg-ink-raised hover:bg-magenta border border-muted hover:border-magenta text-xs font-mono-code font-bold text-booklet inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{headerContext.backLabel}</span>
                  </button>
                  <span aria-hidden="true" className="h-4 w-px bg-pencil shrink-0" />
                  <span className="font-serif-exam text-sm sm:text-base font-bold text-booklet truncate">
                    {headerContext.title}
                  </span>
                </>
              )}
            </div>
          </div>

          <Link
            to="/settings"
            aria-current={location.pathname === '/settings' ? 'page' : undefined}
            className="text-sm text-panel hover:text-white inline-flex items-center gap-1.5 min-h-10 px-1 cursor-pointer shrink-0"
          >
            <Settings className="w-4 h-4" /> Settings
          </Link>
        </div>
      </header>

      {/* Body Scroll Container — Scrollbar lives strictly inside the body below the fixed header */}
      <ScrollArea
        viewportRef={scrollContainerRef}
        onViewportScroll={handleBodyScroll}
        className="flex-1 min-h-0"
      >
        <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-8">
          {/* Keyed by path so moving to another page clears a caught error. Without it, one
              malformed imported record blanked the whole app, header included. */}
          <ErrorBoundary key={location.pathname}>
            <Routes>
              <Route path={APP_HOME} element={<HomeRoute />} />
              <Route path="/progress" element={<ProgressRoute />} />
              <Route
                path="/create/*"
                element={
                  <Suspense fallback={<RouteFallback />}>
                    <CreateBankRoute />
                  </Suspense>
                }
              />
              <Route path="/banks/:bankId" element={<BankDetailRoute />} />
              {/* Study mode is rendered in its own full-screen frame above, not in the app shell. */}
              <Route
                path="/banks/:bankId/expand/*"
                element={
                  <Suspense fallback={<RouteFallback />}>
                    <ExpandBankRoute />
                  </Suspense>
                }
              />
              <Route path="/banks/:bankId/setup" element={<ExamSetupRoute />} />
              <Route path="/banks/:bankId/review" element={<ReviewDrillRoute />} />
              <Route
                path="/exams/:sessionId/review"
                element={
                  <Suspense fallback={<RouteFallback />}>
                    <ExamReviewRoute />
                  </Suspense>
                }
              />
              <Route path="/settings" element={<SettingsRoute />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </ErrorBoundary>
        </main>
      </ScrollArea>

      {/* Native modal <dialog> for returning to the Landing Page on double-click (within 2s) */}
      <dialog
        ref={landingDialogRef}
        id="return-to-landing-dialog"
        closedby="any"
        aria-labelledby="return-to-landing-title"
        className="m-auto w-[calc(100%-2rem)] max-w-md p-0 bg-white border-2 border-ink text-ink shadow-lift"
      >
        <div className="px-5 py-3.5 bg-ink text-booklet flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Logo size={22} />
            <h2
              id="return-to-landing-title"
              className="font-serif-exam text-base sm:text-lg font-bold"
            >
              Leave the app?
            </h2>
          </div>
        </div>

        <div className="p-5 space-y-2.5 text-sm text-ink leading-relaxed">
          <p>
            This leaves the app and opens the public landing page. Your banks stay saved in this
            browser.
          </p>
        </div>

        <form
          method="dialog"
          className="px-5 py-3.5 bg-panel border-t border-hairline flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5"
        >
          <Button
            type="submit"
            value="cancel"
            variant="secondary"
            autoFocus
            className="hover:bg-booklet"
          >
            Stay
          </Button>
          <Button type="submit" value="confirm" variant="primary" onClick={() => navigate('/')}>
            Leave
          </Button>
        </form>
      </dialog>
    </div>
  );
}

export default App;
