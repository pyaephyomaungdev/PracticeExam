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
import { selectQuestionsForExam } from './lib/parametricEngine';
import { HomeView } from './components/HomeView';
import { BankView } from './components/BankView';
import { ExamSetupView } from './components/ExamSetupView';
import { StudyWorkspaceView } from './components/StudyWorkspaceView';
import { SettingsView } from './components/SettingsView';
import { FeaturesView } from './components/FeaturesView';
import { PrivacyView } from './components/PrivacyView';
import { TermsView } from './components/TermsView';
import { LandingView } from './components/LandingView';
import { MarketingLayout } from './components/MarketingLayout';
import { Logo } from './components/Logo';
import { ScrollArea } from '@/components/ui/scroll-area';
import { ErrorBoundary } from './components/ErrorBoundary';

// Route-level splitting: the compiler studio and both exam screens are the heaviest views and are
// only reachable after a deliberate click, so they load on demand instead of blocking first paint.
const GeneratorStudioView = lazy(() =>
  import('./components/GeneratorStudioView').then((m) => ({ default: m.GeneratorStudioView }))
);
const ExamSessionView = lazy(() =>
  import('./components/ExamSessionView').then((m) => ({ default: m.ExamSessionView }))
);
const ExamReviewView = lazy(() =>
  import('./components/ExamReviewView').then((m) => ({ default: m.ExamReviewView }))
);

/**
 * Centred, full-viewport loading state for lazily-loaded routes.
 *
 * It fills the space rather than sitting in the top-left, so the student sees an intentional
 * "the page is coming" state instead of a stray label. Deliberately quiet: no spinner theatre,
 * just a centred line on the booklet-paper ground with the accent rule.
 */
function RouteFallback() {
  return (
    <div
      className="fixed inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-[#F4F4F6]"
      role="status"
      aria-live="polite"
    >
      <span className="font-mono-code text-xs font-bold uppercase tracking-[0.2em] text-[#18181B]">
        Loading
      </span>
      <span
        className="block w-24 h-0.5 bg-[#BE185D] animate-pulse"
        aria-hidden="true"
      />
      <span className="sr-only">Loading page…</span>
    </div>
  );
}

/** Where the bank list lives. The marketing site owns `/`; everything the user operates lives outside it. */
export const APP_HOME = '/app';

/** Pages with the marketing header and footer. Every other route is the app and never shows a footer. */
const MARKETING_PATHS = ['/', '/features', '/privacy', '/terms'];

function MarketingPage({ children }: { children: React.ReactNode }) {
  return (
    <main id="main" className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-10">
      {children}
    </main>
  );
}

function HomeRoute() {
  const navigate = useNavigate();
  const [banks, setBanks] = useState<QuestionBankRecord[]>([]);

  const loadBanks = async () => {
    setBanks(await db.questionBanks.orderBy('updatedAt').reverse().toArray());
  };

  useEffect(() => {
    loadBanks();
  }, []);

  return (
    <HomeView
      banks={banks}
      onOpenBank={(id) => navigate(`/banks/${id}`)}
      onCreate={() => navigate('/create')}
      onRefresh={loadBanks}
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
  return (
    <GeneratorStudioView
      onCancel={() => navigate(APP_HOME)}
      onBankCreated={(id) => navigate(`/banks/${id}`)}
    />
  );
}

function BankDetailRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(
    undefined
  );

  useEffect(() => {
    if (!bankId) {
      setBank(null);
      return;
    }
    db.questionBanks.get(bankId).then((record) => setBank(record ?? null));
  }, [bankId]);

  if (bank === undefined) return null;
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return (
    <BankView
      bank={bank}
      onBack={() => navigate(APP_HOME)}
      onTakeExam={() => navigate(`/banks/${bank.id}/setup`)}
      onStudy={() => navigate(`/banks/${bank.id}/study`)}
      onExpandBank={() => navigate(`/banks/${bank.id}/expand`)}
      onReview={(s) => navigate(`/exams/${s.id}/review`)}
      onDeleted={() => navigate(APP_HOME)}
    />
  );
}

/** Study mode: flashcards, a study guide and important notes. No timer, no grading. */
function StudyModeRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(undefined);
  const [questions, setQuestions] = useState<QuestionRecord[]>([]);

  useEffect(() => {
    if (!bankId) {
      setBank(null);
      return;
    }
    db.questionBanks.get(bankId).then((record) => setBank(record ?? null));
    db.questions
      .where('bankId')
      .equals(bankId)
      .toArray()
      .then(setQuestions);
  }, [bankId]);

  if (bank === undefined) return null;
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return (
    <StudyWorkspaceView
      bank={bank}
      questions={questions}
      onBack={() => navigate(`/banks/${bank.id}`)}
    />
  );
}

function ExpandBankRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(
    undefined
  );

  useEffect(() => {
    if (!bankId) {
      setBank(null);
      return;
    }
    db.questionBanks.get(bankId).then((record) => setBank(record ?? null));
  }, [bankId]);

  if (bank === undefined) return null;
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return (
    <GeneratorStudioView
      appendToBank={bank}
      onCancel={() => navigate(`/banks/${bank.id}`)}
      onBankCreated={(id) => navigate(`/banks/${id}`)}
    />
  );
}

function ExamSetupRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(
    undefined
  );

  useEffect(() => {
    if (!bankId) {
      setBank(null);
      return;
    }
    db.questionBanks.get(bankId).then((record) => setBank(record ?? null));
  }, [bankId]);

  if (bank === undefined) return null;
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
  const [session, setSession] = useState<ExamSessionRecord | null | undefined>(
    undefined
  );

  useEffect(() => {
    if (!sessionId) {
      setSession(null);
      return;
    }
    db.examSessions.get(sessionId).then((record) => setSession(record ?? null));
  }, [sessionId]);

  if (session === undefined) return null;
  if (session === null) return <Navigate to={APP_HOME} replace />;

  return (
    <ExamSessionView
      session={session}
      onSessionCompleted={(completed) =>
        navigate(`/exams/${completed.id}/review`)
      }
      onExitSession={() => navigate(`/banks/${session.bankId}`)}
    />
  );
}

function ExamReviewRoute() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const [session, setSession] = useState<ExamSessionRecord | null | undefined>(
    undefined
  );

  useEffect(() => {
    if (!sessionId) {
      setSession(null);
      return;
    }
    db.examSessions.get(sessionId).then((record) => setSession(record ?? null));
  }, [sessionId]);

  if (session === undefined) return null;
  if (session === null) return <Navigate to={APP_HOME} replace />;

  const handleRetake = async (strategy: SelectionStrategy) => {
    const qs = await db.questions
      .where('bankId')
      .equals(session.bankId)
      .toArray();
    const items = selectQuestionsForExam(qs, session.totalQuestions, strategy);
    const next: ExamSessionRecord = {
      ...session,
      id: `exam-${Date.now()}`,
      selectionStrategy: strategy,
      elapsedSec: 0,
      startedAt: Date.now(),
      completedAt: undefined,
      status: 'in_progress',
      score: 0,
      totalQuestions: items.length,
      items
    };
    await db.examSessions.put(next);
    navigate(`/exams/${next.id}`);
  };

  return (
    <ExamReviewView
      session={session}
      onRetakeRandomized={handleRetake}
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
  const [scrolledPastBack, setScrolledPastBack] = useState(false);

  useEffect(() => {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
  }, []);
  const [headerContext, setHeaderContext] = useState<HeaderContextInfo | null>(
    null
  );

  const isActiveExamPage = /^\/exams\/[^/]+\/?$/.test(location.pathname);
  /** Study mode takes over the whole viewport like the exam does, instead of sitting in the app shell. */
  const isStudyPage = /^\/banks\/[^/]+\/study\/?$/.test(location.pathname);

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
    const rafId = requestAnimationFrame(() => {
      resetAllScrolls();
    });
    const t1 = setTimeout(() => {
      resetAllScrolls();
    }, 40);
    const t2 = setTimeout(() => {
      resetAllScrolls();
    }, 150);

    const path = location.pathname;
    if (path === '/create') {
      setHeaderContext({
        backLabel: 'Cancel',
        backTo: APP_HOME,
        title: 'Add your study materials'
      });
      return () => {
        cancelAnimationFrame(rafId);
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
    if (path === '/create/configure') {
      setHeaderContext({
        backLabel: 'Back to materials',
        backTo: '/create',
        title: 'Choose question types'
      });
      return () => {
        cancelAnimationFrame(rafId);
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }
    if (path === '/settings') {
      setHeaderContext({
        backLabel: 'Back',
        backTo: APP_HOME,
        title: 'Settings'
      });
      return () => {
        cancelAnimationFrame(rafId);
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }

    const setupMatch = path.match(/^\/banks\/([^/]+)\/setup\/?$/);
    if (setupMatch) {
      const bId = setupMatch[1];
      db.questionBanks.get(bId).then((b) => {
        setHeaderContext({
          backLabel: 'Back',
          backTo: `/banks/${bId}`,
          title: b ? `Set up your exam — ${b.title}` : 'Set up your exam'
        });
      });
      return () => {
        cancelAnimationFrame(rafId);
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }

    const bankMatch = path.match(/^\/banks\/([^/]+)\/?$/);
    if (bankMatch) {
      const bId = bankMatch[1];
      db.questionBanks.get(bId).then((b) => {
        setHeaderContext({
          backLabel: 'All banks',
          backTo: APP_HOME,
          title: b ? b.title : 'Question Bank'
        });
      });
      return () => {
        cancelAnimationFrame(rafId);
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }

    const reviewMatch = path.match(/^\/exams\/([^/]+)\/review\/?$/);
    if (reviewMatch) {
      const sId = reviewMatch[1];
      db.examSessions.get(sId).then((s) => {
        setHeaderContext({
          backLabel: 'All Banks',
          backTo: s ? `/banks/${s.bankId}` : '/',
          title: s ? `Exam Results — ${s.bankTitle}` : 'Exam Results'
        });
      });
      return () => {
        cancelAnimationFrame(rafId);
        clearTimeout(t1);
        clearTimeout(t2);
      };
    }

    setHeaderContext(null);
    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(t1);
      clearTimeout(t2);
    };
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
      <ScrollArea
        viewportRef={examScrollContainerRef}
        className="h-screen bg-[#F4F4F6] text-[#18181B]"
      >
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
      <div className="h-screen bg-[#F4F4F6] text-[#18181B] overflow-hidden">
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

  const showContextualHeader = Boolean(headerContext && scrolledPastBack);

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#F4F4F6] text-[#18181B]">
      {/* Fixed Top Header — Never Overlapped by Body Scrollbar */}
      <header className="shrink-0 bg-[#18181B] text-white border-b border-[#3F3F46] z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          {/* Animated Morph Slot: [Logo + Practice Exam] <-> [Back Button + Page/Form Title] */}
          <div className="relative h-9 flex-1 min-w-0 overflow-hidden flex items-center">
            {/* Layer 1: Default Brand Logo & Title */}
            <div
              className={`absolute inset-0 flex items-center transition-all duration-300 ease-out ${
                showContextualHeader
                  ? '-translate-y-full opacity-0 pointer-events-none'
                  : 'translate-y-0 opacity-100'
              }`}
            >
              <Link
                to={APP_HOME}
                className="font-serif-exam text-lg font-bold cursor-pointer inline-flex items-center gap-2.5 sm:gap-3 text-white"
              >
                <Logo />
                <span>Practice Exam</span>
              </Link>
            </div>

            {/* Layer 2: Contextual Back Button + Page/Form Title (When Scrolled Past Back Button) */}
            <div
              className={`absolute inset-0 flex items-center gap-2.5 sm:gap-3 min-w-0 transition-all duration-300 ease-out ${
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
                    className="px-2.5 py-1 bg-[#27272A] hover:bg-[#BE185D] border border-[#52525B] hover:border-[#BE185D] text-xs font-mono-code font-bold text-[#F4F4F6] inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{headerContext.backLabel}</span>
                  </button>
                  <span
                    aria-hidden="true"
                    className="h-4 w-px bg-[#3F3F46] shrink-0"
                  />
                  <span className="font-serif-exam text-sm sm:text-base font-bold text-[#F4F4F6] truncate">
                    {headerContext.title}
                  </span>
                </>
              )}
            </div>
          </div>

          <Link
            to="/settings"
            aria-current={location.pathname === '/settings' ? 'page' : undefined}
            className="text-sm text-[#E4E4E7] hover:text-white inline-flex items-center gap-1.5 py-1 cursor-pointer shrink-0"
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
          <Routes>
            <Route path={APP_HOME} element={<HomeRoute />} />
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
        </main>
      </ScrollArea>
    </div>
  );
}

export default App;
