import { lazy, Suspense, use, useEffect, useRef, useState } from 'react';
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams
} from 'react-router-dom';
import { ArrowLeft, RefreshCw, Settings, X } from 'lucide-react';
import {
  db,
  type ExamSessionRecord,
  type QuestionBankRecord,
  type QuestionRecord,
  type SelectionStrategy
} from './db/database';
import { ErrorBoundary, ErrorCard } from './components/ErrorBoundary';
import { scriptAttrs } from './lib/lang';
import { leaveWithGuard } from './lib/leaveGuard';
import { instantiateQuestionItem, selectQuestionsForExam } from './lib/parametricEngine';
import { applyUpdate, registerServiceWorker, useOfflineStatus } from './lib/serviceWorker';
import { loadKatex } from './lib/katexLoader';
import { TUTOR_NAME } from './lib/tutorIdentity';
import { Button, Logo, LogoLoader, MIN_LOGO_LOAD_MS, useMinLoadingDuration } from './components/ui';
import { ScrollArea } from '@/components/ui/scroll-area';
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

/** A promise carrying its own outcome, the shape React's `use` reads synchronously. */
type SettledPromise<V> = Promise<V> & {
  status?: 'pending' | 'fulfilled' | 'rejected';
  value?: V;
  reason?: unknown;
};

/**
 * A lazily loaded page with a `preload()`. React.lazy suspends on its first render even when
 * its chunk is already downloaded (the import promise settles a tick later), and React's
 * reveal throttle then keeps the Suspense fallback up for up to 300 ms: a second loader right
 * after the route's own, which preloading alone cannot prevent. This variant renders at once
 * when the chunk has already arrived, and otherwise suspends exactly like React.lazy (a failed
 * load throws to the nearest ErrorBoundary and stays failed until a reload, as with lazy).
 */
function lazyPage<T extends React.ComponentType<any>>(load: () => Promise<{ default: T }>) {
  let page: SettledPromise<T> | null = null;
  const preload = (): Promise<T> => {
    if (!page) {
      const pending: SettledPromise<T> = load().then((m) => m.default);
      pending.status = 'pending';
      pending.then(
        (value) => Object.assign(pending, { status: 'fulfilled', value }),
        (reason: unknown) => Object.assign(pending, { status: 'rejected', reason })
      );
      page = pending;
    }
    return page;
  };
  function Page(props: React.ComponentProps<T>) {
    // `use` returns a settled promise's value synchronously, so a preloaded page never
    // suspends. The promise is created once per page, never during render.
    const Component = use(preload()) as React.ComponentType<React.ComponentProps<T>>;
    return <Component {...props} />;
  }
  return Object.assign(Page, { preload });
}

// The other app pages are split the same way, so the first download is the app shell plus the
// page that was opened. Home, Bank and Exam setup are the main path: the App effect preloads
// them as soon as the student enters the app, so each one is ready when its route's own loader
// ends instead of showing a second loader.
const HomeView = lazyPage(() =>
  import('./components/HomeView').then((m) => ({ default: m.HomeView }))
);
const BankView = lazyPage(() =>
  import('./components/BankView').then((m) => ({ default: m.BankView }))
);
const ExamSetupView = lazyPage(() =>
  import('./components/ExamSetupView').then((m) => ({ default: m.ExamSetupView }))
);
const ReviewDrillLauncher = lazyPage(() =>
  import('./components/ReviewDrillLauncher').then((m) => ({ default: m.ReviewDrillLauncher }))
);
const ProgressView = lazyPage(() =>
  import('./components/ProgressView').then((m) => ({ default: m.ProgressView }))
);
const SettingsView = lazyPage(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);

// Marketing pages never load the app, and the app never loads them.
const MarketingLayout = lazyPage(() =>
  import('./components/MarketingLayout').then((m) => ({ default: m.MarketingLayout }))
);
const LandingView = lazyPage(() =>
  import('./components/LandingView').then((m) => ({ default: m.LandingView }))
);
const FeaturesView = lazyPage(() =>
  import('./components/FeaturesView').then((m) => ({ default: m.FeaturesView }))
);
const PrivacyView = lazyPage(() =>
  import('./components/PrivacyView').then((m) => ({ default: m.PrivacyView }))
);
const TermsView = lazyPage(() =>
  import('./components/TermsView').then((m) => ({ default: m.TermsView }))
);

/**
 * Centred, full-viewport loading state for lazily-loaded routes.
 *
 * Uses the animated falling-blocks LogoLoader on the booklet-paper ground. Only for screens
 * with no header (exam, study, chat, the first marketing paint): it covers the whole viewport.
 */
function RouteFallback() {
  return <LogoLoader label="Loading" fullscreen />;
}

/** Where the bank list lives. The marketing site owns `/`; everything the user operates lives outside it. */
export const APP_HOME = '/app';

/** Pages with the marketing header and footer. Every other route is the app and never shows a footer. */
const MARKETING_PATHS = ['/', '/features', '/privacy', '/terms'];

/** Each marketing page's chunk, started together with the layout's instead of after it. */
const MARKETING_PAGE_PRELOADS: Record<string, () => Promise<unknown>> = {
  '/': LandingView.preload,
  '/features': FeaturesView.preload,
  '/privacy': PrivacyView.preload,
  '/terms': TermsView.preload
};

/**
 * The page landmark for marketing routes. It sits outside the page's Suspense boundary, so it
 * exists (and can take focus after a route change) while the page chunk is still loading.
 */
function MarketingPage({
  children,
  fullBleed = false
}: {
  children: React.ReactNode;
  /** The landing page runs its sections edge to edge. */
  fullBleed?: boolean;
}) {
  return (
    <main
      id="main"
      tabIndex={-1}
      className={
        fullBleed
          ? 'focus:outline-none'
          : 'max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-10 focus:outline-none'
      }
    >
      <Suspense fallback={<LogoLoader label="Loading" />}>{children}</Suspense>
    </main>
  );
}

/** Tab title for a route before (or without) the bank or session name it may add. */
function defaultPageTitle(pathname: string): string {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === APP_HOME) return 'Your question banks';
  if (path === '/create') return 'Add your study materials';
  if (/^\/(create|banks\/[^/]+\/expand)\/configure\/?$/.test(path)) {
    return 'Choose question types & compile';
  }
  if (path === '/settings') return 'Settings';
  if (path === '/progress') return 'Progress & readiness';
  if (/^\/banks\/[^/]+\/setup\/?$/.test(path)) return 'Set up your exam';
  if (/^\/banks\/[^/]+\/expand\/?$/.test(path)) return 'Expand bank';
  if (/^\/banks\/[^/]+\/review\/?$/.test(path)) return 'Review drill';
  if (/^\/banks\/[^/]+\/study\/?$/.test(path)) return 'Study mode';
  if (/^\/banks\/[^/]+\/chat\/?$/.test(path)) return TUTOR_NAME;
  if (/^\/banks\/[^/]+\/?$/.test(path)) return 'Question bank';
  if (/^\/exams\/[^/]+\/review\/?$/.test(path)) return 'Results';
  if (/^\/exams\/[^/]+\/?$/.test(path)) return 'Exam';
  return 'Practice Exam';
}

/**
 * Key for the app shell's per-page error boundary. The studio's two steps (/create and
 * /create/configure, and the same under /banks/:id/expand) are one page: keying by the full
 * path remounted the studio on every Next and Back, which dropped focus and open sections.
 */
export function routeBoundaryKey(pathname: string): string {
  return pathname.replace(/\/configure\/?$/, '').replace(/\/+$/, '') || '/';
}

/**
 * Header links (logo, Settings) normally navigate at once. While the open page has a leave
 * guard engaged (a compile is running), the page asks first and navigates itself if confirmed.
 */
function guardHeaderLinkWith(
  navigate: (to: string) => void
): (e: React.MouseEvent<HTMLAnchorElement>, to: string) => void {
  return (e, to) => {
    // Let the browser handle new-tab and other modified clicks.
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    e.preventDefault();
    leaveWithGuard(() => navigate(to));
  };
}

function setPageTitle(title: string) {
  document.title = title === 'Practice Exam' ? title : `${title} · Practice Exam`;
}

function HomeRoute() {
  const navigate = useNavigate();
  const [banks, setBanks] = useState<QuestionBankRecord[] | undefined>(undefined);
  // A failed read (storage blocked, another tab holding an older copy of the database) used to
  // leave the loader up forever. It now ends on a card with a way out.
  const [loadError, setLoadError] = useState<string | null>(null);
  const showLoading = useMinLoadingDuration(
    banks === undefined && loadError === null,
    MIN_LOGO_LOAD_MS,
    'home'
  );

  const loadBanks = async () => {
    try {
      setBanks(await db.questionBanks.orderBy('updatedAt').reverse().toArray());
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    }
  };

  useEffect(() => {
    void loadBanks();
  }, []);

  if (loadError !== null && banks === undefined) {
    return (
      <ErrorCard
        title="Your question banks could not be opened"
        description="Nothing has been deleted. Try again. If it keeps happening, close the other Practice Exam tabs and reload this page."
        detail={loadError}
        retryLabel="Try again"
        onRetry={() => {
          setLoadError(null);
          void loadBanks();
        }}
        backLabel="Reload this page"
        onBack={() => window.location.reload()}
      />
    );
  }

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
        // Loaded on demand: the sample bank is only needed when the student asks for it, so it
        // stays out of the first download. HomeView shows the spinner and any error.
        const { loadExampleBank } = await import('./lib/seedBanks');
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
      // Replace: Back from the new bank must not reopen an empty step 2.
      onBankCreated={(id) => navigate(`/banks/${id}`, { replace: true })}
    />
  );
}

function BankDetailRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(undefined);
  // Same as Home: a failed read ends on an error card, never on an endless loader.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const showLoading = useMinLoadingDuration(
    bank === undefined && loadError === null,
    MIN_LOGO_LOAD_MS,
    bankId
  );

  useEffect(() => {
    let cancelled = false;
    setBank(undefined);
    setLoadError(null);
    if (!bankId) {
      setBank(null);
      return;
    }
    db.questionBanks
      .get(bankId)
      .then((record) => {
        if (!cancelled) setBank(record ?? null);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [bankId, loadAttempt]);

  if (loadError !== null) {
    return (
      <ErrorCard
        title="This question bank could not be opened"
        description="Nothing has been deleted. Try again, or go back to your banks."
        detail={loadError}
        retryLabel="Try again"
        onRetry={() => setLoadAttempt((n) => n + 1)}
        onBack={() => navigate(APP_HOME)}
      />
    );
  }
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
      onTakeExam={(bankId) => navigate(`/banks/${bankId}/setup`)}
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
    // Same guards as the Tutor Q route: a failed read used to leave the loader up forever, and
    // a late read from the previous bank could land after switching banks.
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
      // Replace: Back from the bank must not reopen the finished expand wizard.
      onBankCreated={(id) => navigate(`/banks/${id}`, { replace: true })}
    />
  );
}

/** Review drill launch pad: shows the spaced-repetition queue due for this bank. */
function ReviewDrillRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(undefined);
  // A failed read ends on an error card, never on an endless loader.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const showLoading = useMinLoadingDuration(
    bank === undefined && loadError === null,
    MIN_LOGO_LOAD_MS,
    bankId
  );

  useEffect(() => {
    let cancelled = false;
    setBank(undefined);
    setLoadError(null);
    if (!bankId) {
      setBank(null);
      return;
    }
    db.questionBanks
      .get(bankId)
      .then((record) => {
        if (!cancelled) setBank(record ?? null);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [bankId, loadAttempt]);

  if (loadError !== null) {
    return (
      <ErrorCard
        title="The review drill could not be opened"
        description="Nothing has been deleted. Try again, or go back to the bank."
        detail={loadError}
        retryLabel="Try again"
        onRetry={() => setLoadAttempt((n) => n + 1)}
        backLabel="Back to bank"
        onBack={() => navigate(bankId ? `/banks/${bankId}` : APP_HOME)}
      />
    );
  }
  if (showLoading || bank === undefined) {
    return <LogoLoader label="Preparing review drill" />;
  }
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return (
    <ReviewDrillLauncher
      bank={bank}
      onBack={() => navigate(`/banks/${bank.id}`)}
      // Replace, not push: Android Back from the drill lands on the bank, not on this launch
      // pad, where Start would build a second drill. The bank id rides along for recovery.
      onStart={(sessionId) =>
        navigate(`/exams/${sessionId}`, { replace: true, state: { bankId: bank.id } })
      }
      onTakeExam={() => navigate(`/banks/${bank.id}/setup`)}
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
    return <LogoLoader label="Preparing Tutor Q" fullscreen />;
  }
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return <ChatFullscreenView bank={bank} questions={questions} />;
}

function ExamSetupRoute() {
  const { bankId } = useParams<{ bankId: string }>();
  const navigate = useNavigate();
  const [bank, setBank] = useState<QuestionBankRecord | null | undefined>(undefined);
  // A failed read ends on an error card, never on an endless loader.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const showLoading = useMinLoadingDuration(
    bank === undefined && loadError === null,
    MIN_LOGO_LOAD_MS,
    bankId
  );

  useEffect(() => {
    let cancelled = false;
    setBank(undefined);
    setLoadError(null);
    if (!bankId) {
      setBank(null);
      return;
    }
    db.questionBanks
      .get(bankId)
      .then((record) => {
        if (!cancelled) setBank(record ?? null);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [bankId, loadAttempt]);

  if (loadError !== null) {
    return (
      <ErrorCard
        title="Exam setup could not be opened"
        description="Nothing has been deleted. Try again, or go back to the bank."
        detail={loadError}
        retryLabel="Try again"
        onRetry={() => setLoadAttempt((n) => n + 1)}
        backLabel="Back to bank"
        onBack={() => navigate(bankId ? `/banks/${bankId}` : APP_HOME)}
      />
    );
  }
  if (showLoading || bank === undefined) {
    return <LogoLoader label="Preparing exam setup" />;
  }
  if (bank === null) return <Navigate to={APP_HOME} replace />;

  return (
    <ExamSetupView
      bank={bank}
      onBack={() => navigate(`/banks/${bank.id}`)}
      // Replace, not push: Android Back mid-exam used to land here, and Start then built a
      // second paper while the first one's clock kept running. Back now goes to the bank.
      onStart={(s) => navigate(`/exams/${s.id}`, { replace: true, state: { bankId: s.bankId } })}
    />
  );
}

function ExamSessionRoute() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  // Every link into a paper (setup, drill, retake, resume card) passes its bank id, so a paper
  // that turns out to be gone, or a failed load, can still lead back to the right bank.
  const stateBankId = (location.state as { bankId?: string } | null)?.bankId;
  const [session, setSession] = useState<ExamSessionRecord | null | undefined>(undefined);
  const [SessionComponent, setSessionComponent] = useState<React.ComponentType<
    React.ComponentProps<typeof ExamSessionView>
  > | null>(null);
  // A failed chunk download or database read used to leave "Loading exam session" up forever,
  // on a page with no header to escape by. It now ends on a card with a way out.
  const [loadError, setLoadError] = useState<string | null>(null);
  const isDataLoading = loadError === null && (session === undefined || SessionComponent === null);
  const showLoading = useMinLoadingDuration(isDataLoading, MIN_LOGO_LOAD_MS, sessionId);
  const timerNormalizedRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSession(undefined);
    setLoadError(null);
    const fail = (err: unknown) => {
      if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
    };
    loadExamSessionView()
      .then((m) => {
        if (!cancelled) setSessionComponent(() => m.default);
      })
      .catch(fail);
    if (!sessionId) {
      setSession(null);
      return () => {
        cancelled = true;
      };
    }
    db.examSessions
      .get(sessionId)
      .then((record) => {
        if (!cancelled) setSession(record ?? null);
      })
      .catch(fail);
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

  const knownBankId = session?.bankId ?? stateBankId;
  const leaveToBank = () =>
    navigate(knownBankId ? `/banks/${knownBankId}` : APP_HOME, { replace: true });

  if (loadError !== null) {
    return (
      <div className="min-h-dvh p-4 sm:p-10 flex items-start justify-center">
        <ErrorCard
          title="This exam could not be opened"
          description="Your answers are saved in this browser. Reload the page to try again."
          detail={loadError}
          retryLabel="Reload this page"
          onRetry={() => window.location.reload()}
          backLabel={knownBankId ? 'Back to bank' : undefined}
          onBack={leaveToBank}
        />
      </div>
    );
  }
  if (showLoading || session === undefined || !SessionComponent) {
    return <LogoLoader label="Loading exam session" fullscreen />;
  }
  // A discarded (or cleared) paper used to bounce silently to Home. Say what happened and
  // offer its bank when the link carried one.
  if (session === null) {
    return (
      <div className="min-h-dvh p-4 sm:p-10 flex items-start justify-center">
        <div role="status" className="w-full max-w-2xl border-2 border-ink shadow-lift bg-white">
          <div className="px-4 sm:px-6 py-3.5 bg-ink text-booklet">
            <h1 className="font-serif-exam text-base sm:text-lg font-bold">
              This paper is no longer saved
            </h1>
          </div>
          <div className="p-4 sm:p-6 space-y-4">
            <p className="text-sm text-ink leading-relaxed">
              It may have been discarded, or this browser&rsquo;s storage was cleared.
            </p>
            <Button size="lg" onClick={leaveToBank} className="w-full sm:w-auto min-h-11">
              {knownBankId ? 'Back to bank' : 'Back to my banks'}
            </Button>
          </div>
        </div>
      </div>
    );
  }
  // A finished paper never renders as a live session again: finalize guards make
  // re-grading a no-op, and routing sends the revisit straight to the review.
  if (session.status === 'completed') {
    return (
      <Navigate to={`/exams/${session.id}/review`} replace state={{ bankId: session.bankId }} />
    );
  }

  return (
    <SessionComponent
      session={session}
      // Replace: Back from the results goes to where the paper started (the bank), never
      // into a finished paper.
      onSessionCompleted={(completed) =>
        navigate(`/exams/${completed.id}/review`, {
          replace: true,
          state: { bankId: completed.bankId }
        })
      }
      onExitSession={() => navigate(`/banks/${session.bankId}`)}
    />
  );
}

function ExamReviewRoute() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const location = useLocation();
  // Passed by the exam on submit, so missing results can still lead back to their bank.
  const stateBankId = (location.state as { bankId?: string } | null)?.bankId;
  const [session, setSession] = useState<ExamSessionRecord | null | undefined>(undefined);
  const [ReviewComponent, setReviewComponent] = useState<React.ComponentType<
    React.ComponentProps<typeof ExamReviewView>
  > | null>(null);
  // A failed chunk download or database read ends on a card, never on an endless loader.
  const [loadError, setLoadError] = useState<string | null>(null);
  const isDataLoading = loadError === null && (session === undefined || ReviewComponent === null);
  const showLoading = useMinLoadingDuration(isDataLoading, MIN_LOGO_LOAD_MS, sessionId);

  useEffect(() => {
    let cancelled = false;
    setSession(undefined);
    setLoadError(null);
    const fail = (err: unknown) => {
      if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
    };
    loadExamReviewView()
      .then((m) => {
        if (!cancelled) setReviewComponent(() => m.default);
      })
      .catch(fail);
    if (!sessionId) {
      setSession(null);
      return () => {
        cancelled = true;
      };
    }
    db.examSessions
      .get(sessionId)
      .then((record) => {
        if (!cancelled) setSession(record ?? null);
      })
      .catch(fail);
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const knownBankId = session?.bankId ?? stateBankId;
  const leaveToBank = () =>
    navigate(knownBankId ? `/banks/${knownBankId}` : APP_HOME, { replace: true });

  if (loadError !== null) {
    return (
      <ErrorCard
        title="These results could not be opened"
        description="Your answers are saved in this browser. Reload the page to try again."
        detail={loadError}
        retryLabel="Reload this page"
        onRetry={() => window.location.reload()}
        backLabel={knownBankId ? 'Back to bank' : undefined}
        onBack={leaveToBank}
      />
    );
  }
  if (showLoading || session === undefined || !ReviewComponent) {
    return <LogoLoader label="Loading exam results" />;
  }
  // Missing results used to bounce silently to Home. Say what happened instead.
  if (session === null) {
    return (
      <div
        role="status"
        className="w-full max-w-2xl mx-auto border-2 border-ink shadow-lift bg-white"
      >
        <div className="px-4 sm:px-6 py-3.5 bg-ink text-booklet">
          <h1 className="font-serif-exam text-base sm:text-lg font-bold">
            These results are no longer saved
          </h1>
        </div>
        <div className="p-4 sm:p-6 space-y-4">
          <p className="text-sm text-ink leading-relaxed">
            The paper may have been deleted, or this browser&rsquo;s storage was cleared.
          </p>
          <Button size="lg" onClick={leaveToBank} className="w-full sm:w-auto min-h-11">
            {knownBankId ? 'Back to bank' : 'Back to my banks'}
          </Button>
        </div>
      </div>
    );
  }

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
      // ...and on its first question, not where the last paper was left.
      currentIndex: undefined,
      score: 0,
      totalQuestions: items.length,
      blueprint: session.blueprint,
      totalMarks: session.blueprint?.totalMarks ?? session.totalMarks,
      maxMarks: session.blueprint?.totalMarks ?? session.maxMarks,
      earnedMarks: 0,
      items
    };
    await db.examSessions.put(next);
    // Replace: Back from the new paper goes to the bank, not to these results, where a retake
    // button would build yet another paper while this one's clock runs.
    navigate(`/exams/${next.id}`, { replace: true, state: { bankId: session.bankId } });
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
    navigate(`/exams/${next.id}`, { replace: true, state: { bankId: session.bankId } });
  };

  return (
    <ReviewComponent
      session={session}
      onRetakeRandomized={handleRetake}
      onRetryMissed={handleRetryMissed}
      // Setup on just these topics, in practice mode: the student chooses the size, instead
      // of a full timed paper being rebuilt for them.
      onDrillTopics={(topics) =>
        navigate(
          `/banks/${session.bankId}/setup?topics=${encodeURIComponent(topics.join('|'))}&mode=practice`
        )
      }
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
  const offlineStatus = useOfflineStatus();
  const [updateDismissed, setUpdateDismissed] = useState(false);

  const normalizedPath = location.pathname.replace(/\/+$/, '') || '/';
  const isMarketingPath = MARKETING_PATHS.includes(normalizedPath);
  // Becomes true the first time an app route renders and stays true, so going back to the
  // landing page never tears down what the app started.
  const [enteredApp, setEnteredApp] = useState(!isMarketingPath);
  useEffect(() => {
    if (!isMarketingPath) setEnteredApp(true);
  }, [isMarketingPath]);

  // The marketing page's chunk loads alongside MarketingLayout's, not after it.
  useEffect(() => {
    if (isMarketingPath) void MARKETING_PAGE_PRELOADS[normalizedPath]?.().catch(() => {});
  }, [isMarketingPath, normalizedPath]);

  // App machinery starts only once the student is in the app: landing visitors never download
  // the offline cache (~2 MB), the backup engine or the first app pages, and are never asked
  // for persistent storage.
  useEffect(() => {
    if (!enteredApp) return;
    // Caches the app so a compiled bank can be practised with no network at all. Idempotent.
    registerServiceWorker();
    // The main path's pages first, then KaTeX, so the first math the student sees is typeset
    // instead of flashing raw LaTeX (MathText also loads it on demand). The service worker
    // precaches all of these anyway, so this costs no extra data.
    void Promise.allSettled([HomeView.preload(), BankView.preload(), ExamSetupView.preload()]).then(
      () => loadKatex().catch(() => {})
    );
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
    // Loaded on demand: the backup engine is not needed to paint the first page.
    let cancelled = false;
    let coordinator: { destroy: () => void } | null = null;
    import('./lib/backup/autoBackupCoordinator')
      .then(({ initAutoBackupCoordinator }) => {
        if (!cancelled) coordinator = initAutoBackupCoordinator(db);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      coordinator?.destroy();
    };
  }, [enteredApp]);

  const [headerContext, setHeaderContext] = useState<HeaderContextInfo | null>(null);

  // A route change moves focus to the new page, as a full page load would. Keyboard and
  // screen-reader users were left on the link they pressed (often in the header), so the next
  // Tab went back through the header. Runs after the commit; leaves focus alone when the page
  // or a dialog it opened already took it, and on the first load.
  const lastFocusedPathRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = lastFocusedPathRef.current;
    lastFocusedPathRef.current = location.pathname;
    if (previous === null || previous === location.pathname) return;
    const frame = requestAnimationFrame(() => {
      const main = document.getElementById('main');
      if (!main) return;
      const active = document.activeElement;
      const focusLost = !active || active === document.body;
      const onPageChrome = active instanceof Element && active.closest('[data-route-chrome]');
      if (focusLost || onPageChrome) main.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [location.pathname]);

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
    const path = location.pathname;
    // The tab title follows the page: "<page title> · Practice Exam". Marketing pages title
    // themselves (PageShell, LandingView), and this effect runs after theirs, so it skips them.
    const ownsTitle = !MARKETING_PATHS.includes(path.replace(/\/+$/, '') || '/');
    const setTitleIfCurrent = (title: string) => {
      if (!cancelled && ownsTitle) setPageTitle(title);
    };
    const setHeaderIfCurrent = (next: HeaderContextInfo) => {
      if (cancelled) return;
      setHeaderContext(next);
      setTitleIfCurrent(next.title);
    };
    setTitleIfCurrent(defaultPageTitle(path));

    if (path === '/create') {
      setHeaderIfCurrent({
        backLabel: 'Cancel',
        backTo: APP_HOME,
        title: 'Add your study materials'
      });
      return cleanup;
    }
    if (path === '/settings') {
      // Same label as the Settings page's own back button.
      setHeaderIfCurrent({ backLabel: 'All banks', backTo: APP_HOME, title: 'Settings' });
      return cleanup;
    }
    if (path === '/progress') {
      setHeaderIfCurrent({
        backLabel: 'All banks',
        backTo: APP_HOME,
        title: 'Progress & readiness'
      });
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
            title: b ? b.title : 'Question bank'
          });
        })
        .catch(() => {});
      return cleanup;
    }

    // Bank pages without a header back target still name the bank in the tab title.
    const bankPageMatch = path.match(/^\/banks\/([^/]+)\/(expand|review|study|chat)\/?$/);
    if (bankPageMatch) {
      const pageTitle = defaultPageTitle(path);
      setHeaderContext(null);
      db.questionBanks
        .get(bankPageMatch[1])
        .then((b) => {
          if (b) setTitleIfCurrent(`${pageTitle} — ${b.title}`);
        })
        .catch(() => {});
      return cleanup;
    }

    const examMatch = path.match(/^\/exams\/([^/]+)\/?$/);
    if (examMatch) {
      setHeaderContext(null);
      db.examSessions
        .get(examMatch[1])
        .then((s) => {
          if (s) setTitleIfCurrent(`Exam — ${s.bankTitle}`);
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

  if (isMarketingPath) {
    // Two boundaries: the outer one covers the first paint until the layout's chunk arrives;
    // each page's own boundary (in MarketingPage) keeps the header up while a page loads.
    return (
      <Suspense fallback={<RouteFallback />}>
        <MarketingLayout>
          <Routes>
            {/* Keyed, so each page gets a fresh boundary: a page still loading shows the
                loader under the header instead of leaving the previous page up. */}
            <Route
              path="/"
              element={
                <MarketingPage key="/" fullBleed>
                  <LandingView />
                </MarketingPage>
              }
            />
            <Route
              path="/features"
              element={
                <MarketingPage key="/features">
                  <FeaturesView />
                </MarketingPage>
              }
            />
            <Route
              path="/privacy"
              element={
                <MarketingPage key="/privacy">
                  <PrivacyView />
                </MarketingPage>
              }
            />
            <Route
              path="/terms"
              element={
                <MarketingPage key="/terms">
                  <TermsView />
                </MarketingPage>
              }
            />
          </Routes>
        </MarketingLayout>
      </Suspense>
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
  const guardHeaderLink = guardHeaderLinkWith(navigate);
  // Offered, never forced: a new build waits until the student reloads (or closes every tab),
  // so it can't swap the app out from under an open page. Exams never show it.
  const showUpdateStrip = offlineStatus === 'update-ready' && !updateDismissed;

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden overscroll-none bg-booklet text-ink">
      {/* Fixed Top Header — Never Overlapped by Body Scrollbar */}
      <header
        data-route-chrome
        className="shrink-0 bg-ink text-white border-b border-pencil z-30 pt-[env(safe-area-inset-top)]"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          {/* Animated Morph Slot: [Logo + Practice Exam] <-> [Back Button + Page/Form Title] */}
          <div className="relative h-11 sm:h-9 flex-1 min-w-0 overflow-hidden flex items-center">
            {/* Layer 1: Default Brand Logo & Title. The hidden layer is inert, so Tab never
                lands on an invisible link or button. */}
            <div
              inert={showContextualHeader}
              className={`absolute inset-0 flex items-center transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none ${
                showContextualHeader
                  ? '-translate-y-full opacity-0 pointer-events-none'
                  : 'translate-y-0 opacity-100'
              }`}
            >
              <Link
                to={APP_HOME}
                onClick={(e) => guardHeaderLink(e, APP_HOME)}
                className="font-serif-exam text-lg font-bold cursor-pointer inline-flex items-center gap-2.5 sm:gap-3 text-white"
              >
                <Logo decorative />
                <span>Practice Exam</span>
              </Link>
            </div>

            {/* Layer 2: Contextual Back Button + Page/Form Title (When Scrolled Past Back Button) */}
            <div
              inert={!showContextualHeader}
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
                    onClick={() => leaveWithGuard(() => navigate(headerContext.backTo))}
                    className="min-h-11 sm:min-h-8 px-2.5 py-1 bg-ink-raised hover:bg-magenta border border-muted hover:border-magenta text-xs font-mono-code font-bold text-booklet inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden />
                    <span>{headerContext.backLabel}</span>
                  </button>
                  <span aria-hidden="true" className="h-4 w-px bg-pencil shrink-0" />
                  <span
                    {...scriptAttrs(headerContext.title)}
                    className="font-serif-exam text-sm sm:text-base font-bold text-booklet truncate"
                  >
                    {headerContext.title}
                  </span>
                </>
              )}
            </div>
          </div>

          <Link
            to="/settings"
            onClick={(e) => guardHeaderLink(e, '/settings')}
            aria-current={location.pathname === '/settings' ? 'page' : undefined}
            className="text-sm text-panel hover:text-white inline-flex items-center gap-1.5 min-h-10 px-1 cursor-pointer shrink-0"
          >
            <Settings className="w-4 h-4" aria-hidden /> Settings
          </Link>
        </div>
      </header>

      {/* Always mounted, so screen readers announce the message when it appears. */}
      <div role="status" className="shrink-0 z-20">
        {showUpdateStrip && (
          <div className="bg-panel border-b border-hairline">
            <div className="max-w-6xl mx-auto px-4 sm:px-6 py-2 flex items-center gap-3">
              <RefreshCw className="w-4 h-4 text-ink shrink-0" aria-hidden />
              <p className="flex-1 min-w-0 text-sm text-ink">A new version is ready.</p>
              <Button variant="secondary" size="sm" onClick={applyUpdate} className="shrink-0">
                Reload
              </Button>
              <button
                type="button"
                onClick={() => setUpdateDismissed(true)}
                aria-label="Dismiss"
                title="Dismiss"
                className="w-8 h-8 -mr-1.5 inline-flex items-center justify-center text-pencil hover:text-ink hover:bg-booklet cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Body Scroll Container — Scrollbar lives strictly inside the body below the fixed header */}
      <ScrollArea
        viewportRef={scrollContainerRef}
        onViewportScroll={handleBodyScroll}
        className="flex-1 min-h-0"
      >
        {/* Takes focus after a route change (see the effect above), so it is focusable but
            not a Tab stop, and shows no ring for that programmatic focus. */}
        <main
          id="main"
          tabIndex={-1}
          className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 sm:py-8 focus:outline-none"
        >
          {/* Keyed by path so moving to another page clears a caught error. Without it, one
              malformed imported record blanked the whole app, header included. The keyed
              boundary also gives each page a fresh Suspense boundary, so a page whose chunk is
              still loading shows the loader under the header instead of leaving the previous
              page up. */}
          <ErrorBoundary key={routeBoundaryKey(location.pathname)}>
            <Suspense fallback={<LogoLoader label="Loading" />}>
              <Routes>
                <Route path={APP_HOME} element={<HomeRoute />} />
                <Route path="/progress" element={<ProgressRoute />} />
                <Route path="/create/*" element={<CreateBankRoute />} />
                <Route path="/banks/:bankId" element={<BankDetailRoute />} />
                {/* Study mode is rendered in its own full-screen frame above, not in the app shell. */}
                <Route path="/banks/:bankId/expand/*" element={<ExpandBankRoute />} />
                <Route path="/banks/:bankId/setup" element={<ExamSetupRoute />} />
                <Route path="/banks/:bankId/review" element={<ReviewDrillRoute />} />
                <Route path="/exams/:sessionId/review" element={<ExamReviewRoute />} />
                <Route path="/settings" element={<SettingsRoute />} />
                {/* An unknown app address lands on the bank list, not the marketing site. */}
                <Route path="*" element={<Navigate to={APP_HOME} replace />} />
              </Routes>
            </Suspense>
          </ErrorBoundary>
        </main>
      </ScrollArea>
    </div>
  );
}

export default App;
