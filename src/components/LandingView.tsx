import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowRight, Calendar, HelpCircle, MessageCircle, Plus, Users } from 'lucide-react';
import { SampleSheet } from './SampleSheet';
import { LanguageDemo } from './LanguageDemo';
import { MathText } from './MathText';
import { scrollToSection } from './MarketingLayout';
import { getButtonClasses } from './ui/Button';
import { loadKatex } from '../lib/katexLoader';
import { SUPPORTED_LANGUAGES } from '../lib/languages';
import { STUDENT_SPEAKER, TUTOR_NAME, TUTOR_SPEAKER } from '../lib/tutorIdentity';

/**
 * Mounts a math demo only after the page has loaded and the demo is on screen, and only once
 * KaTeX has arrived. A landing visit then never fetches the 262 kB math chunk for first paint
 * (or at all, if the visitor never scrolls to a demo), and the demo never flashes raw LaTeX.
 * Until then a placeholder of the demo's measured height holds the layout.
 */
function MountNearView({
  placeholderClassName,
  children
}: {
  placeholderClassName: string;
  children: React.ReactNode;
}) {
  const placeholderRef = useRef<HTMLDivElement>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const el = placeholderRef.current;
    if (mounted || !el) return;
    let cancelled = false;
    let observer: IntersectionObserver | undefined;
    const reveal = () => {
      // A failed KaTeX load still shows the demo, with MathText's plain-text fallback.
      const show = () => {
        if (!cancelled) setMounted(true);
      };
      loadKatex().then(show, show);
    };
    const observe = () => {
      if (typeof IntersectionObserver === 'undefined') {
        reveal();
        return;
      }
      observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          observer?.disconnect();
          reveal();
        },
        // The page scrolls inside MarketingLayout's scroll area, not the window. The negative
        // bottom margin waits until 150 px of the demo are on screen: the sample sheet's first
        // 150 px (its title bar and number strip) hold no math, so a visitor on a short phone
        // who only sees that edge under the hero never downloads KaTeX for it.
        { root: el.closest('[data-slot="scroll-area-viewport"]'), rootMargin: '0px 0px -150px 0px' }
      );
      observer.observe(el);
    };
    // Never part of first paint: the page's own files load first.
    if (document.readyState === 'complete') observe();
    else window.addEventListener('load', observe, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener('load', observe);
      observer?.disconnect();
    };
  }, [mounted]);

  if (mounted) return <>{children}</>;
  return <div ref={placeholderRef} aria-hidden="true" className={placeholderClassName} />;
}

const BENEFITS = [
  {
    title: 'You can’t memorise the answer.',
    body: 'Numbers change on every attempt of a parametric question, and answer options are reshuffled. The only thing left to learn is the method.'
  },
  {
    title: 'You always see the working.',
    body: 'Right or wrong, every question opens a step-by-step derivation with typeset math. Check as you go in practice mode, or review it all after a timed exam.'
  },
  {
    title: 'AI is paid for once, not every session.',
    body: 'AI writes your question bank in one batch, and you see an estimated cost before it starts. Practising, grading and retaking need no AI. Pick a free model or bring your own OpenRouter key.'
  },
  {
    title: 'It aims at what you keep missing.',
    body: 'Retake with new and previously missed questions first, your weakest topics, or only the ones you flagged. Every result breaks your accuracy down topic by topic.'
  },
  {
    title: 'It feels like the real paper.',
    body: 'A countdown that submits for you, an answer sheet to jump around, a formula sheet, a scratchpad per question, flags, and a cross-out for options you have ruled out.'
  }
];

const PLAN = [
  {
    day: 0,
    short: 'Sun',
    paper: 'Study Room & Rest',
    task: 'Open a 6-character Study Room (or export a .json file) so classmates get their own copy of your bank to practise on. Then sleep.'
  },
  {
    day: 1,
    short: 'Mon',
    paper: 'Compile',
    task: 'Add your notes, a PDF or Word file, screenshots of problem sets, a web page or a YouTube playlist. Check the cost estimate, then compile one bank.'
  },
  {
    day: 2,
    short: 'Tue',
    paper: 'Paper 1 · Timed',
    task: 'Sit a timed exam. Choose the length and how many questions. It submits itself when the clock runs out.'
  },
  {
    day: 3,
    short: 'Wed',
    paper: 'Review & Tutor Q',
    task: `Read the worked solutions for everything you missed, and ask ${TUTOR_NAME} to break down the exact step where your working went wrong.`
  },
  {
    day: 4,
    short: 'Thu',
    paper: 'Paper 2 · Retake',
    task: 'Retake with missed and weakest topics first. The numbers are new, so you are solving, not remembering.'
  },
  {
    day: 5,
    short: 'Fri',
    paper: 'Practice mode',
    task: 'No timer. Check each answer the moment you give it, and flag the ones that still feel shaky.'
  },
  {
    day: 6,
    short: 'Sat',
    paper: 'Paper 3 · Full length',
    task: 'One last mock under real conditions, formula sheet and scratchpad only.'
  }
];

const FAQ = [
  {
    q: 'Is Practice Exam free?',
    a: 'It does not ask for an account or a payment. Practising, grading and retaking cost nothing to run. Generating a bank does call an AI model: without a key of your own you use a shared, rate-limited key (25 batches an hour), and with your own OpenRouter key OpenRouter bills you. The app shows an estimate before you compile.'
  },
  {
    q: `Who is ${TUTOR_NAME}, and what is Study Mode?`,
    a: `Study Mode gives you an untimed workspace for any bank: Flashcards, a Study Guide, Important Notes, Slide Decks, Mind Maps, Reports, Infographics, and ${TUTOR_NAME}. ${TUTOR_NAME} is a personal AI tutor grounded in your question bank and your real attempt accuracy per topic. You can paste screenshots of your handwritten working, attach PDF or Word files, ask in Burmese or English, and get interactive sliders, function plots, and multiple-choice comprehension checkpoints right inside the chat.`
  },
  {
    q: 'Can I share a bank with classmates in a Study Room?',
    a: 'Yes. Open "Share with a study room" from any bank to get a 6-character room code (and a one-click invite link) with optional password protection. Classmates who join receive their own independent copy of the question bank in their browser—everyone rolls their own numbers and keeps their own answers and score, and your API key is never shared. While the room is open, our server keeps the bank and everyone’s display names. Both are deleted when the host closes the room or after 6 hours. You can also export any bank as a .json file.'
  },
  {
    q: 'How do I know the questions and answers are right?',
    a: 'AI can make mistakes, including in the marked answer. That is why every question comes with the full working, so you can check it against your notes. Treat it as a study aid, and trust your course materials when they disagree.'
  },
  {
    q: 'What can I upload?',
    a: 'PDF, Word (.docx), HTML, Markdown and plain text, images of quizzes and problem sets, pasted notes, web pages, and YouTube videos or playlists. You can mix them in one bank.'
  },
  {
    q: 'Does it only work for maths and science?',
    a: 'No. Single-choice, multi-select, true or false, fill-in-the-blank, matching and short-answer questions suit any subject. Numerical and parametric questions, with formulas and changing numbers, are for quantitative subjects.'
  },
  {
    q: 'Where is my data kept?',
    a: 'In your browser. There is no account and no server-side library. Clearing site data removes your banks, so export or back up the ones you want to keep. Material leaves your device only when you use an AI feature, share a bank in a Study Room (kept for up to 6 hours), or back up to your own Google Drive. The privacy policy has the details.'
  }
];

const TRANSLATED_LANGUAGES = SUPPORTED_LANGUAGES.length;

/** Badge in the hero's "at a glance" row; a fixed height keeps the Myanmar one level. */
const glanceBadge = 'min-h-7 px-2.5 inline-flex items-center border border-ink';

/** Placeholder heights, measured from the rendered demos at 360, 640, 768, 1024 and 1280 px. */
const SAMPLE_SHEET_PLACEHOLDER =
  'bg-white border-2 border-ink shadow-lift min-h-[59rem] sm:min-h-[53rem] md:min-h-[49rem] lg:min-h-[29rem]';
const TUTOR_PREVIEW_PLACEHOLDER =
  'border border-ink bg-booklet min-h-[30rem] sm:min-h-[24rem] lg:min-h-[26rem] xl:min-h-[24rem]';

export function LandingView() {
  const location = useLocation();

  useEffect(() => {
    const previous = document.title;
    document.title =
      'Practice Exam — Practice exams from your own notes, with new numbers every attempt';
    return () => {
      document.title = previous;
    };
  }, []);

  // Arrived from another marketing page via a header section link.
  useEffect(() => {
    const target = (location.state as { scrollTo?: string } | null)?.scrollTo;
    if (!target) return;
    const t = setTimeout(() => scrollToSection(target), 260);
    return () => clearTimeout(t);
  }, [location.state]);

  const today = useMemo(() => new Date().getDay(), []);
  // Monday first, like a posted timetable.
  const plan = useMemo(() => [...PLAN.slice(1), PLAN[0]], []);

  // The page's <main id="main"> comes from App (MarketingPage), outside this chunk's Suspense
  // boundary, so it can take focus after a route change while this page is still loading.
  return (
    <>
      {/* First viewport: promise, action, proof */}
      <section className="bg-booklet">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 sm:pt-16 pb-10 sm:pb-16">
          <div className="grid lg:grid-cols-12 gap-x-10 gap-y-7 items-end">
            {/* Each claim matches the FAQ: no account; the shared, rate-limited key compiles a
                bank without a key of your own (Tutor Q needs one); exams run in the browser. */}
            <ul
              aria-label="At a glance"
              className="lg:col-span-12 -mb-2 flex flex-wrap items-center gap-2 font-mono-code text-xs font-bold"
            >
              <li className={`${glanceBadge} bg-ink text-white shadow-tack-magenta`}>NO ACCOUNT</li>
              <li className={`${glanceBadge} bg-white shadow-tack`}>FREE TO START</li>
              <li className={`${glanceBadge} bg-white shadow-tack`}>RUNS IN YOUR BROWSER</li>
              <li className={`${glanceBadge} bg-white shadow-tack`}>
                ENGLISH +&nbsp;<span lang="my">မြန်မာ</span>
              </li>
            </ul>
            {/* animate-text: soft-blur-in, per-word (the title is 57 chars — the catalog's
                usage note switches long titles to per-word, 15ms/word). The 2rem floor keeps it
                to three lines at 360 px (it ran to about six), so both actions stay above the
                fold. */}
            <h1 className="lg:col-span-8 font-serif-exam font-bold text-[clamp(2rem,6.4vw,5.25rem)] leading-[1.02] tracking-[-0.02em] text-balance">
              {'Your notes, turned into practice exams that never repeat.'
                .split(' ')
                .map((word, i) => (
                  <span key={`${word}-${i}`}>
                    <span className="hero-word" style={{ animationDelay: `${i * 15}ms` }}>
                      {word}
                    </span>
                    {i < 8 ? ' ' : ''}
                  </span>
                ))}
            </h1>
            <div className="lg:col-span-4 space-y-5 lg:pb-2">
              <p
                className="fade-up text-base sm:text-lg text-pencil leading-relaxed"
                style={{ animationDelay: '420ms' }}
              >
                Upload lecture notes, textbooks or past quizzes. AI writes your question bank once.
                Every exam after that runs in your browser, with new numbers and the full working.
              </p>
              <div
                className="fade-up flex flex-col sm:flex-row lg:flex-col gap-3"
                style={{ animationDelay: '520ms' }}
              >
                {/* The page's one magenta action. */}
                <Link
                  to="/create"
                  className={getButtonClasses({
                    variant: 'primary',
                    size: 'lg',
                    className:
                      'w-full sm:w-auto lg:w-full min-h-11 px-6 text-base whitespace-nowrap'
                  })}
                >
                  <Plus className="w-4 h-4" aria-hidden />
                  Create question bank
                </Link>
                <Link
                  to="/app"
                  className={getButtonClasses({
                    variant: 'secondary',
                    size: 'lg',
                    className: 'w-full sm:w-auto lg:w-full min-h-11 text-base whitespace-nowrap'
                  })}
                >
                  Open the app
                </Link>
              </div>
            </div>
          </div>

          <div className="fade-up mt-10 sm:mt-14" style={{ animationDelay: '640ms' }}>
            <MountNearView placeholderClassName={SAMPLE_SHEET_PLACEHOLDER}>
              <SampleSheet />
            </MountNearView>
            <p className="mt-3 text-sm text-muted">
              Live sample — pick an answer, then roll new numbers.
            </p>
          </div>
        </div>
      </section>

      {/* Why it works */}
      <section id="why" aria-labelledby="why-title" className="bg-white border-y border-ink">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24">
          <h2
            id="why-title"
            tabIndex={-1}
            className="font-serif-exam font-bold text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05] tracking-[-0.015em] max-w-[22ch] text-balance"
          >
            Built around how exam prep actually goes wrong.
          </h2>
          <ol className="mt-10 sm:mt-14 border-2 border-ink shadow-lift bg-booklet/50 px-5 sm:px-8 divide-y divide-hairline">
            {BENEFITS.map((b, bi) => (
              <li key={b.title} className="grid md:grid-cols-12 gap-x-10 gap-y-2.5 py-7 sm:py-9">
                <div className="md:col-span-5 flex items-start gap-3.5">
                  <span
                    className="mt-1 w-8 h-8 bg-magenta text-white border border-ink shadow-tack flex items-center justify-center font-mono-code text-xs font-bold shrink-0"
                    aria-hidden="true"
                  >
                    {String(bi + 1).padStart(2, '0')}
                  </span>
                  <h3 className="font-serif-exam text-2xl sm:text-3xl font-bold leading-tight text-balance">
                    {b.title}
                  </h3>
                </div>
                <p className="md:col-span-7 text-base sm:text-lg text-pencil leading-relaxed max-w-[58ch]">
                  {b.body}
                </p>
              </li>
            ))}
          </ol>
          <Link
            to="/features"
            className={getButtonClasses({ variant: 'secondary', size: 'lg', className: 'mt-8' })}
          >
            See every feature <ArrowRight className="w-4 h-4 text-magenta" aria-hidden />
          </Link>
        </div>
      </section>

      {/* Tutor Q & Study Rooms */}
      <section
        id="tutor-and-rooms"
        aria-labelledby="tutor-rooms-title"
        className="bg-booklet border-b border-ink"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24 space-y-10 sm:space-y-14">
          <div className="grid lg:grid-cols-12 gap-x-10 gap-y-4 items-end">
            <h2
              id="tutor-rooms-title"
              tabIndex={-1}
              className="lg:col-span-7 font-serif-exam font-bold text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05] tracking-[-0.015em] text-balance"
            >
              Ask {TUTOR_NAME} when you get stuck. Share a Study Room with your class.
            </h2>
            <p className="lg:col-span-5 text-base sm:text-lg text-pencil leading-relaxed">
              Study Mode gives you a personal AI tutor grounded in your exact question bank, and
              Study Rooms let one person compile a bank and share it with everyone on the same
              course in seconds.
            </p>
          </div>

          <div className="grid lg:grid-cols-2 gap-6 sm:gap-8">
            {/* Card 1: Tutor Q (<article> root per modern-web-guidance card rules) */}
            <article className="border-2 border-ink shadow-lift bg-white flex flex-col justify-between">
              <header className="px-5 sm:px-6 py-4 bg-ink text-booklet flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className="w-6 h-6 bg-magenta text-white flex items-center justify-center shrink-0"
                    aria-hidden="true"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                  </span>
                  <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
                    STUDY MODE
                  </span>
                </div>
              </header>

              <div className="p-5 sm:p-6 space-y-5 flex-1">
                <div className="space-y-2">
                  <h3 className="font-serif-exam text-2xl sm:text-3xl font-bold leading-tight">
                    {TUTOR_NAME} knows your question bank and your weak topics.
                  </h3>
                  <p className="text-pencil text-sm sm:text-base leading-relaxed">
                    Sitting inside Study Mode—alongside Flashcards, Study Guides, Important Notes,
                    Slide Decks, Mind Maps, Reports, and Infographics—{TUTOR_NAME} reads the current
                    question and your real topic-by-topic accuracy before answering.
                  </p>
                </div>

                {/* Realistic Tutor Q Transcript Preview (typeset math, so it mounts near view) */}
                <MountNearView placeholderClassName={TUTOR_PREVIEW_PLACEHOLDER}>
                  <div className="border border-ink bg-booklet p-3.5 sm:p-4 space-y-3 text-xs">
                    <div className="space-y-1">
                      <span className="font-mono-code text-xs font-bold text-muted block">
                        {STUDENT_SPEAKER}
                      </span>
                      <div className="p-2.5 bg-white border border-hairline text-ink">
                        <MathText
                          text={'Why did I get $(f \\circ g)(x)$ wrong on this question?'}
                        />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-code text-xs font-bold text-magenta">
                          {TUTOR_SPEAKER}
                        </span>
                        <span className="font-mono-code text-xs text-muted">
                          Mastery: Function Composition (33%)
                        </span>
                      </div>
                      <div className="p-3 bg-white border border-ink space-y-2.5 text-ink leading-relaxed">
                        <p>
                          <MathText
                            text={
                              'You substituted $f(x)$ into $g(x)$ instead of plugging $g(x)$ inside $f(\\cdot)$. Always work from the inside bracket outward: $(f \\circ g)(x) = f(g(x))$.'
                            }
                          />
                        </p>
                        <div className="border-2 border-ink shadow-tack-3 bg-white overflow-hidden">
                          <div className="relative px-2.5 py-2 bg-panel border-b border-ink flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="h-5 inline-flex items-center px-1.5 bg-ink text-booklet font-mono-code text-xs font-bold">
                                ITEM 1 / 2
                              </span>
                              <span className="font-serif-exam text-xs font-bold truncate">
                                Quick check
                              </span>
                            </div>
                            <span
                              className="absolute left-0 bottom-0 h-0.5 w-1/2 bg-magenta"
                              aria-hidden="true"
                            />
                          </div>
                          <div className="p-2.5 space-y-2">
                            <p className="font-serif-exam text-sm text-ink">
                              <MathText
                                text={
                                  'If $f(x) = 2x + 1$ and $g(x) = x^2$, what is $(f \\circ g)(3)$?'
                                }
                              />
                            </p>
                            <div className="space-y-1 font-mono-code text-xs">
                              {[
                                ['A', '19', true],
                                ['B', '49', false],
                                ['C', '13', false]
                              ].map(([l, v, ok]) => (
                                <div
                                  key={String(l)}
                                  className={`flex items-center gap-2 px-2 py-1 border ${
                                    ok
                                      ? 'bg-emerald-tint border-emerald text-emerald font-bold'
                                      : 'bg-booklet border-hairline text-muted'
                                  }`}
                                >
                                  <span
                                    className={`w-6 h-4 rounded-full border-2 text-caption flex items-center justify-center ${
                                      ok
                                        ? 'bg-emerald border-emerald text-white'
                                        : 'bg-white border-pencil text-pencil'
                                    }`}
                                  >
                                    {l}
                                  </span>
                                  {v} {ok ? '✓' : ''}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </MountNearView>

                <ul className="space-y-2 text-sm text-pencil">
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-magenta shrink-0">01</span>
                    <span>
                      <strong>Live interactive widgets in chat:</strong> interactive parameter
                      sliders, function plots, flip-card flashcards, and multiple-choice
                      comprehension checkpoints.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-magenta shrink-0">02</span>
                    <span>
                      <strong>Paste screenshots &amp; attach files:</strong> drop a photo of your
                      handwritten rough work or attach a PDF, Word, or Markdown worksheet.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-magenta shrink-0">03</span>
                    <span>
                      <strong>Replies in the language you ask in:</strong> ask in Burmese
                      (မြန်မာစာ), English, or any supported language and {TUTOR_NAME} answers in the
                      same script with typeset LaTeX math.
                    </span>
                  </li>
                </ul>
              </div>

              <footer className="px-5 sm:px-6 py-4 bg-booklet border-t border-hairline flex flex-wrap items-center justify-between gap-3">
                {/* The one caveat that decides whether a student can use it: say it plainly. */}
                <span className="text-sm text-pencil">
                  Needs your own OpenRouter key. Chats are saved in your browser.
                </span>
                <Link
                  to="/app"
                  className="min-h-11 sm:min-h-6 py-2 sm:py-1 font-mono-code text-xs font-bold text-magenta hover:text-magenta-deep inline-flex items-center gap-1 underline underline-offset-4"
                >
                  Open the app
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden />
                </Link>
              </footer>
            </article>

            {/* Card 2: Study Room (<article> root per modern-web-guidance card rules) */}
            <article className="border-2 border-ink shadow-lift bg-white flex flex-col justify-between">
              <header className="px-5 sm:px-6 py-4 bg-ink text-booklet flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  {/* Magenta like every other module header here; emerald means "graded
                      correct" and sharing a room is not a grading state. */}
                  <span
                    className="w-6 h-6 bg-magenta text-white flex items-center justify-center shrink-0"
                    aria-hidden="true"
                  >
                    <Users className="w-3.5 h-3.5" />
                  </span>
                  <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
                    STUDY ROOM
                  </span>
                </div>
              </header>

              <div className="p-5 sm:px-6 sm:py-6 space-y-5 flex-1">
                <div className="space-y-2">
                  <h3 className="font-serif-exam text-2xl sm:text-3xl font-bold leading-tight">
                    One person compiles the bank. The whole study group practises together.
                  </h3>
                  <p className="text-pencil text-sm sm:text-base leading-relaxed">
                    Open a Study Room from any question bank to get a 6-character code and a
                    one-click invite link. Classmates join in their own browser without an account
                    and receive a full copy of the bank immediately.
                  </p>
                </div>

                {/* Realistic Study Room Ticket Preview */}
                <div className="border border-ink bg-booklet p-3.5 sm:p-4 space-y-3 text-xs">
                  <div className="p-3 bg-magenta-tint border-2 border-magenta flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="font-mono-code text-xs font-bold text-magenta-deep block">
                        STUDY ROOM OPEN · LIVE
                      </span>
                      <span className="font-mono-code text-2xl sm:text-3xl font-bold tracking-[0.28em] text-magenta">
                        K7M4P9
                      </span>
                    </div>
                    <div className="w-full text-right font-mono-code text-xs space-y-0.5">
                      <div className="font-bold text-ink">CS-301 · 30 questions</div>
                      <div className="text-muted">Closes automatically in 6h</div>
                    </div>
                  </div>

                  <div className="border border-hairline bg-white divide-y divide-panel font-mono-code text-xs">
                    {/* No "live sync" claim: each member gets an independent copy of the bank. */}
                    <div className="px-3 py-1.5 bg-booklet flex items-center justify-between font-bold text-ink">
                      <span className="inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-pencil" aria-hidden />
                        PARTICIPANTS (3/40)
                      </span>
                    </div>
                    <div className="px-3 py-1.5 flex items-center justify-between">
                      <span className="font-bold text-ink">Aung</span>
                      <span className="text-xs px-1.5 py-0.5 bg-ink text-white font-bold">
                        HOST
                      </span>
                    </div>
                    <div className="px-3 py-1.5 flex items-center justify-between">
                      <span className="font-bold text-ink">Su Myat</span>
                      <span className="text-xs px-1.5 py-0.5 bg-panel border border-hairline text-ink font-bold">
                        JOINED
                      </span>
                    </div>
                    <div className="px-3 py-1.5 flex items-center justify-between">
                      <span className="font-bold text-ink">Kyaw Zin</span>
                      <span className="text-xs px-1.5 py-0.5 bg-panel border border-hairline text-ink font-bold">
                        JOINED
                      </span>
                    </div>
                  </div>
                </div>

                <ul className="space-y-2 text-sm text-pencil">
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-magenta shrink-0">01</span>
                    <span>
                      <strong>Unambiguous 6-character code &amp; invite link:</strong> drawn from a
                      31-character alphabet with no look-alike{' '}
                      <code className="font-mono-code text-xs">0/O</code> or{' '}
                      <code className="font-mono-code text-xs">1/I/L</code> glyphs, plus a direct{' '}
                      <code className="font-mono-code text-xs">/app?room=CODE</code> link.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-magenta shrink-0">02</span>
                    <span>
                      <strong>Independent copies &amp; zero key leakage:</strong> each student sits
                      their own timed exams, rolls fresh parametric numbers, and keeps their own
                      score—the host&apos;s API key is never transmitted.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-magenta shrink-0">03</span>
                    <span>
                      <strong>Optional password &amp; host controls:</strong> protect a room with a
                      PBKDF2-SHA256 hashed password, watch classmates join live, and close the room
                      at any time.
                    </span>
                  </li>
                </ul>
              </div>

              <footer className="px-5 sm:px-6 py-4 bg-booklet border-t border-hairline flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm text-pencil">
                  Up to 40 people per room. Or share a bank as a .json file.
                </span>
                <Link
                  to="/app"
                  className="min-h-11 sm:min-h-6 py-2 sm:py-1 font-mono-code text-xs font-bold text-magenta hover:text-magenta-deep inline-flex items-center gap-1 underline underline-offset-4"
                >
                  Host or join a room <ArrowRight className="w-3.5 h-3.5" aria-hidden />
                </Link>
              </footer>
            </article>
          </div>
        </div>
      </section>

      {/* Study plan as a posted timetable */}
      <section id="plan" aria-labelledby="plan-title" className="bg-booklet">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24">
          <div className="grid lg:grid-cols-12 gap-x-10 gap-y-3 items-end">
            <h2
              id="plan-title"
              tabIndex={-1}
              className="lg:col-span-7 font-serif-exam font-bold text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05] tracking-[-0.015em] text-balance"
            >
              One week before finals, planned.
            </h2>
            <p className="lg:col-span-5 text-base sm:text-lg text-pencil leading-relaxed">
              A suggested timetable, not a rule. Today&apos;s row is marked so you can see where you
              would be.
            </p>
          </div>

          <div className="mt-10 sm:mt-12 border-2 border-ink shadow-lift bg-white">
            <div className="px-4 sm:px-5 py-3 bg-ink text-booklet flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="w-6 h-6 bg-magenta text-white flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <Calendar className="w-3.5 h-3.5" />
                </span>
                <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
                  7-DAY REVISION TIMETABLE
                </span>
              </div>
              <span className="font-mono-code text-xs px-2 py-0.5 bg-magenta text-white font-bold">
                FINALS WEEK
              </span>
            </div>
            <div
              className="hidden sm:grid grid-cols-[6rem_13rem_minmax(0,1fr)] bg-panel border-b border-ink border-l border-l-transparent font-mono-code text-xs font-bold uppercase tracking-wider"
              aria-hidden="true"
            >
              <span className="px-4 py-2.5">Day</span>
              <span className="px-4 py-2.5 border-l border-ink">Paper</span>
              <span className="px-4 py-2.5 border-l border-ink">What you do</span>
            </div>
            <ul className="divide-y divide-hairline">
              {plan.map((row) => {
                const isToday = row.day === today;
                return (
                  <li
                    key={row.short}
                    aria-current={isToday ? 'date' : undefined}
                    className={`grid grid-cols-[4.5rem_minmax(0,1fr)] sm:grid-cols-[6rem_13rem_minmax(0,1fr)] border-l transition-colors ${
                      isToday
                        ? 'bg-magenta-tint border-l-magenta'
                        : 'border-l-transparent hover:bg-booklet'
                    }`}
                  >
                    <div className="px-3 sm:px-4 py-4 sm:row-span-1 flex flex-col gap-1.5 items-start">
                      <span className="font-mono-code text-sm font-bold uppercase tracking-wide">
                        {row.short}
                      </span>
                      {isToday && (
                        <span className="h-5 px-1.5 inline-flex items-center bg-magenta text-white font-mono-code text-xs font-bold">
                          TODAY
                        </span>
                      )}
                    </div>
                    <p className="px-4 py-4 sm:border-l border-ink font-serif-exam font-bold text-lg leading-snug">
                      {row.paper}
                    </p>
                    <p className="col-span-2 sm:col-span-1 px-4 pb-4 sm:py-4 sm:border-l border-ink text-pencil leading-relaxed">
                      {row.task}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Secondary: the hero's "Create question bank" is the page's one magenta action. */}
          <div className="mt-8 flex flex-col sm:flex-row sm:items-center gap-4">
            <Link
              to="/create"
              className={getButtonClasses({
                variant: 'secondary',
                size: 'lg',
                className: 'w-full sm:w-auto min-h-11'
              })}
            >
              <Plus className="w-4 h-4" aria-hidden />
              Start with Monday
            </Link>
          </div>
        </div>
      </section>

      {/* Languages */}
      <section id="languages" aria-labelledby="lang-title" className="bg-white border-y border-ink">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24 grid lg:grid-cols-12 gap-x-12 gap-y-10 items-start">
          <div className="lg:col-span-5 space-y-5">
            <h2
              id="lang-title"
              tabIndex={-1}
              className="font-serif-exam font-bold text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05] tracking-[-0.015em] text-balance"
            >
              Learn it in the language you think in.
            </h2>
            <p className="text-base sm:text-lg text-pencil leading-relaxed max-w-[46ch]">
              Questions, options and worked steps can be written in English plus{' '}
              {TRANSLATED_LANGUAGES} other languages, including Myanmar. Switch between them while
              you study, without regenerating anything.
            </p>
            <ul className="flex flex-wrap gap-1.5" aria-label="Supported languages">
              <li className="px-2.5 py-1 bg-ink text-white text-sm font-bold">English</li>
              {SUPPORTED_LANGUAGES.map((l) => (
                <li
                  key={l.code}
                  lang={l.code}
                  className="px-2.5 py-1 bg-booklet border border-hairline text-sm"
                >
                  {l.native}
                </li>
              ))}
            </ul>
          </div>
          <div className="lg:col-span-7">
            <LanguageDemo />
          </div>
        </div>
      </section>

      {/* Ownership */}
      <section aria-labelledby="own-title" className="bg-ink text-booklet">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24 grid lg:grid-cols-12 gap-x-12 gap-y-10">
          <div className="lg:col-span-7 space-y-5">
            <h2
              id="own-title"
              className="font-serif-exam font-bold text-white text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05] tracking-[-0.015em] text-balance"
            >
              Your question bank lives in your browser.
            </h2>
            <p className="text-lg text-panel leading-relaxed max-w-[52ch]">
              There is no account and no server-side library of your material. When you use an AI
              feature, only what you include is sent, through our proxy to OpenRouter. A Study Room
              keeps a copy of the bank you share for up to 6 hours.
            </p>
            <p className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-bold">
              <Link
                to="/privacy"
                className="min-h-6 inline-flex items-center text-magenta-bright hover:text-white underline underline-offset-4"
              >
                Read the privacy policy
              </Link>
              <Link
                to="/terms"
                className="min-h-6 inline-flex items-center text-magenta-bright hover:text-white underline underline-offset-4"
              >
                Terms &amp; Conditions
              </Link>
            </p>
          </div>
          <div className="lg:col-span-5 grid sm:grid-cols-2 lg:grid-cols-1 gap-x-8 gap-y-5 text-sm self-end">
            <div className="p-4 bg-ink-raised border border-white/25 shadow-lift-magenta space-y-2">
              <h3 className="font-bold text-white text-base">Saved on your device</h3>
              <ul className="space-y-1.5 text-panel leading-snug">
                <li>Question banks and exam history</li>
                <li>Scratchpad notes and flags</li>
                <li>Your API key, encrypted</li>
              </ul>
            </div>
            <div className="p-4 bg-ink-raised border border-white/25 shadow-lift-magenta space-y-2">
              <h3 className="font-bold text-white text-base">Sent only when a feature needs it</h3>
              <ul className="space-y-1.5 text-panel leading-snug">
                <li>Material and chats you send to the AI</li>
                <li>A bank you share in a Study Room, for up to 6 hours</li>
                <li>Backups, if you turn on Google Drive</li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" aria-labelledby="faq-title" className="bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24 grid lg:grid-cols-12 gap-x-12 gap-y-8">
          <h2
            id="faq-title"
            tabIndex={-1}
            className="lg:col-span-4 font-serif-exam font-bold text-[clamp(2rem,4vw,3rem)] leading-[1.05] tracking-[-0.015em] text-balance"
          >
            Questions students ask first.
          </h2>
          <div className="lg:col-span-8 border-2 border-ink shadow-lift bg-white">
            <div className="px-5 py-3 bg-ink text-booklet flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="w-6 h-6 bg-magenta text-white flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </span>
                <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
                  FREQUENTLY ASKED QUESTIONS
                </span>
              </div>
              <span className="font-mono-code text-xs px-2 py-0.5 bg-pencil text-panel font-bold">
                {FAQ.length} ANSWERS
              </span>
            </div>
            <div className="px-5 sm:px-6 divide-y divide-hairline">
              {FAQ.map((item) => (
                <details key={item.q} className="group">
                  <summary className="flex items-start justify-between gap-6 py-5 cursor-pointer list-none [&::-webkit-details-marker]:hidden hover:text-magenta transition-colors">
                    <span className="font-serif-exam text-lg sm:text-xl font-bold leading-snug">
                      {item.q}
                    </span>
                    <span
                      aria-hidden="true"
                      className="shrink-0 mt-0.5 w-6 h-6 border border-ink shadow-tack flex items-center justify-center font-mono-code text-sm font-bold text-ink group-open:bg-ink group-open:text-white"
                    >
                      <span className="group-open:hidden">+</span>
                      <span className="hidden group-open:inline">−</span>
                    </span>
                  </summary>
                  <p className="pb-6 pr-12 text-pencil leading-relaxed max-w-[62ch]">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Close */}
      <section aria-labelledby="close-title" className="bg-magenta text-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24 grid lg:grid-cols-12 gap-x-10 gap-y-8 items-end">
          <h2
            id="close-title"
            className="lg:col-span-8 font-serif-exam font-bold text-[clamp(2.25rem,5.4vw,4.5rem)] leading-[1.03] tracking-[-0.02em] text-balance"
          >
            Finals have a date. Start with one chapter.
          </h2>
          <div className="lg:col-span-4 space-y-4">
            <p className="text-lg leading-relaxed text-white/95">
              Add your notes, compile once, then sit as many practice papers as you need.
            </p>
            <Link
              to="/create"
              className={getButtonClasses({
                variant: 'dark',
                size: 'lg',
                className: 'w-full sm:w-auto min-h-11 px-6 text-base'
              })}
            >
              <Plus className="w-4 h-4" aria-hidden />
              Create question bank
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
