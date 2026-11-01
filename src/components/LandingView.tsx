import { useEffect, useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Calendar, HelpCircle, MessageCircle, Plus, ShieldCheck, Users } from 'lucide-react';
import { SampleSheet } from './SampleSheet';
import { LanguageDemo } from './LanguageDemo';
import { MathText } from './MathText';
import { scrollToSection } from './MarketingLayout';
import { SUPPORTED_LANGUAGES } from '../lib/languages';
import { STUDENT_SPEAKER, TUTOR_NAME, TUTOR_SPEAKER } from '../lib/tutorIdentity';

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
    body: 'AI writes your question bank in one batch, and you see an estimated cost before it starts. Practising, grading and retaking never call an AI. Pick a free model or bring your own OpenRouter key.'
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
    a: 'Yes. Open "Share with a study room" from any bank to get a 6-character room code (and a one-click invite link) with optional password protection. Classmates who join receive their own independent copy of the question bank in their browser—everyone rolls their own numbers and keeps their own answers and score, and your API key is never shared. You can also export any bank as a .json file.'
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
    a: 'No. Single-choice, multi-select and true or false questions suit any subject. Numerical and parametric questions, with formulas and changing numbers, are for quantitative subjects.'
  },
  {
    q: 'Where is my data kept?',
    a: 'In your browser. There is no account and no server-side library. Clearing site data removes your banks, so export the ones you want to keep. Material is sent away only when you generate questions. The privacy policy has the details.'
  }
];

const TRANSLATED_LANGUAGES = SUPPORTED_LANGUAGES.length;

const primaryButton =
  'w-full sm:w-auto px-6 py-3 bg-[#BE185D] hover:bg-[#9D174D] border border-[#18181B] shadow-[3px_3px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-all';

export function LandingView() {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    const previous = document.title;
    document.title = 'Practice Exam — Practice exams from your own notes, with new numbers every attempt';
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

  return (
    <main id="main">
      {/* First viewport: promise, action, proof */}
      <section className="bg-[#F4F4F6]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-10 sm:pt-16 pb-10 sm:pb-16">
          <div className="grid lg:grid-cols-12 gap-x-10 gap-y-7 items-end">
            <div className="lg:col-span-12 -mb-2 flex flex-wrap items-center gap-2 font-mono-code text-[11px] font-bold">
              <span className="px-2.5 py-1 bg-[#18181B] text-white border border-[#18181B] shadow-[2px_2px_0px_#BE185D]">
                NO ACCOUNT
              </span>
              <span className="px-2.5 py-1 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B]">
                RUNS IN YOUR BROWSER
              </span>
              <span className="px-2.5 py-1 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B]">
                {TRANSLATED_LANGUAGES + 1} LANGUAGES
              </span>
            </div>
            <h1 className="lg:col-span-8 font-serif-exam font-bold text-[clamp(2.5rem,6.4vw,5.25rem)] leading-[1.02] tracking-[-0.02em] text-balance">
              Your notes, turned into practice exams that never repeat.
            </h1>
            <div className="lg:col-span-4 space-y-5 lg:pb-2">
              <p className="text-base sm:text-lg text-[#3F3F46] leading-relaxed">
                Upload lecture notes, textbooks or past quizzes. AI writes your question bank once.
                Every exam after that runs in your browser, with new numbers and the full working.
              </p>
              <div className="flex flex-col sm:flex-row lg:flex-col gap-3">
                <button
                  type="button"
                  onClick={() => navigate('/create')}
                  className={`${primaryButton} lg:w-full whitespace-nowrap`}
                >
                  <Plus className="w-4 h-4" />
                  Create question bank
                </button>
                <Link
                  to="/app"
                  className="w-full sm:w-auto lg:w-full px-5 py-3 bg-white hover:bg-[#FDF2F8] border border-[#18181B] shadow-[3px_3px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-[#18181B] font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-all"
                >
                  Open the app
                </Link>
              </div>
            </div>
          </div>

          <div className="mt-10 sm:mt-14">
            <SampleSheet />
            <p className="mt-3 text-sm text-[#52525B]">
              This is a live sample. Pick an answer, then roll new numbers and watch the sheet log
              each attempt. No account, and your banks stay in this browser.
            </p>
          </div>
        </div>
      </section>

      {/* Why it works */}
      <section id="why" aria-labelledby="why-title" className="bg-white border-y border-[#18181B]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24">
          <h2
            id="why-title"
            className="font-serif-exam font-bold text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05] tracking-[-0.015em] max-w-[22ch] text-balance"
          >
            Built around how exam prep actually goes wrong.
          </h2>
          <ol className="mt-10 sm:mt-14 border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-[#F4F4F6]/50 px-5 sm:px-8 divide-y divide-[#D4D4D8]">
            {BENEFITS.map((b, bi) => (
              <li key={b.title} className="grid md:grid-cols-12 gap-x-10 gap-y-2.5 py-7 sm:py-9">
                <div className="md:col-span-5 flex items-start gap-3.5">
                  <span
                    className="mt-1 w-8 h-8 bg-[#BE185D] text-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] flex items-center justify-center font-mono-code text-xs font-bold shrink-0"
                    aria-hidden="true"
                  >
                    {String(bi + 1).padStart(2, '0')}
                  </span>
                  <h3 className="font-serif-exam text-2xl sm:text-3xl font-bold leading-tight text-balance">
                    {b.title}
                  </h3>
                </div>
                <p className="md:col-span-7 text-base sm:text-lg text-[#3F3F46] leading-relaxed max-w-[58ch]">
                  {b.body}
                </p>
              </li>
            ))}
          </ol>
          <Link
            to="/features"
            className="mt-8 px-5 py-2.5 bg-white hover:bg-[#FDF2F8] border border-[#18181B] shadow-[3px_3px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] inline-flex items-center gap-2 font-bold text-[#18181B] transition-all"
          >
            See every feature <ArrowRight className="w-4 h-4 text-[#BE185D]" />
          </Link>
        </div>
      </section>

      {/* Tutor Q & Study Rooms */}
      <section
        id="tutor-and-rooms"
        aria-labelledby="tutor-rooms-title"
        className="bg-[#F4F4F6] border-b border-[#18181B]"
      >
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24 space-y-10 sm:space-y-14">
          <div className="grid lg:grid-cols-12 gap-x-10 gap-y-4 items-end">
            <h2
              id="tutor-rooms-title"
              className="lg:col-span-7 font-serif-exam font-bold text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05] tracking-[-0.015em] text-balance"
            >
              Ask {TUTOR_NAME} when you get stuck. Share a Study Room with your class.
            </h2>
            <p className="lg:col-span-5 text-base sm:text-lg text-[#3F3F46] leading-relaxed">
              Study Mode gives you a personal AI tutor grounded in your exact question bank, and
              Study Rooms let one person compile a bank and share it with everyone on the same
              course in seconds.
            </p>
          </div>

          <div className="grid lg:grid-cols-2 gap-6 sm:gap-8">
            {/* Card 1: Tutor Q (<article> root per modern-web-guidance card rules) */}
            <article className="border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white flex flex-col justify-between">
              <header className="px-5 sm:px-6 py-4 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
                    aria-hidden="true"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                  </span>
                  <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
                    STUDY MODE · {TUTOR_SPEAKER}
                  </span>
                </div>
                <span className="font-mono-code text-[10px] px-2 py-0.5 bg-[#BE185D] text-white font-bold">
                  PERSONAL AI TUTOR
                </span>
              </header>

              <div className="p-5 sm:p-6 space-y-5 flex-1">
                <div className="space-y-2">
                  <h3 className="font-serif-exam text-2xl sm:text-3xl font-bold leading-tight">
                    {TUTOR_NAME} knows your question bank and your weak topics.
                  </h3>
                  <p className="text-[#3F3F46] text-sm sm:text-base leading-relaxed">
                    Sitting inside Study Mode—alongside Flashcards, Study Guides, Important Notes,
                    Slide Decks, Mind Maps, Reports, and Infographics—{TUTOR_NAME} reads the
                    current question and your real topic-by-topic accuracy before answering.
                  </p>
                </div>

                {/* Realistic Tutor Q Transcript Preview */}
                <div className="border border-[#18181B] bg-[#F4F4F6] p-3.5 sm:p-4 space-y-3 text-xs">
                  <div className="space-y-1">
                    <span className="font-mono-code text-[10px] font-bold text-[#52525B] block">
                      {STUDENT_SPEAKER}
                    </span>
                    <div className="p-2.5 bg-white border border-[#D4D4D8] text-[#18181B]">
                      <MathText text={'Why did I get $(f \\circ g)(x)$ wrong on this question?'} />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-code text-[10px] font-bold text-[#BE185D]">
                        {TUTOR_SPEAKER}
                      </span>
                      <span className="font-mono-code text-[10px] text-[#52525B]">
                        Mastery: Function Composition (33%)
                      </span>
                    </div>
                    <div className="p-3 bg-white border border-[#18181B] space-y-2.5 text-[#18181B] leading-relaxed">
                      <p>
                        <MathText
                          text={
                            'You substituted $f(x)$ into $g(x)$ instead of plugging $g(x)$ inside $f(\\cdot)$. Always work from the inside bracket outward: $(f \\circ g)(x) = f(g(x))$.'
                          }
                        />
                      </p>
                      <div className="border-2 border-[#18181B] shadow-[3px_3px_0px_#18181B] bg-white overflow-hidden">
                        <div className="relative px-2.5 py-2 bg-[#E4E4E7] border-b border-[#18181B] flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="h-5 inline-flex items-center px-1.5 bg-[#18181B] text-[#F4F4F6] font-mono-code text-[10px] font-bold">
                              ITEM 1 / 2
                            </span>
                            <span className="font-serif-exam text-xs font-bold truncate">Quick check</span>
                          </div>
                          <span className="absolute left-0 bottom-0 h-0.5 w-1/2 bg-[#BE185D]" aria-hidden="true" />
                        </div>
                        <div className="p-2.5 space-y-2">
                          <p className="font-serif-exam text-[13px] text-[#18181B]">
                            <MathText
                              text={
                                'If $f(x) = 2x + 1$ and $g(x) = x^2$, what is $(f \\circ g)(3)$?'
                              }
                            />
                          </p>
                          <div className="space-y-1 font-mono-code text-[11px]">
                            {[
                              ['A', '19', true],
                              ['B', '49', false],
                              ['C', '13', false]
                            ].map(([l, v, ok]) => (
                              <div
                                key={String(l)}
                                className={`flex items-center gap-2 px-2 py-1 border ${ok
                                  ? 'bg-[#F0FDF4] border-[#15803D] text-[#15803D] font-bold'
                                  : 'bg-[#F4F4F6] border-[#D4D4D8] text-[#52525B]'
                                  }`}
                              >
                                <span
                                  className={`w-6 h-4 rounded-full border-2 text-[10px] flex items-center justify-center ${ok
                                    ? 'bg-[#15803D] border-[#15803D] text-white'
                                    : 'bg-white border-[#3F3F46] text-[#3F3F46]'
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

                <ul className="space-y-2 text-sm text-[#3F3F46]">
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-[#BE185D] shrink-0">01</span>
                    <span>
                      <strong>Live interactive widgets in chat:</strong> interactive parameter
                      sliders, function plots, flip-card flashcards, and multiple-choice
                      comprehension checkpoints.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-[#BE185D] shrink-0">02</span>
                    <span>
                      <strong>Paste screenshots &amp; attach files:</strong> drop a photo of your
                      handwritten rough work or attach a PDF, Word, or Markdown worksheet.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-[#BE185D] shrink-0">03</span>
                    <span>
                      <strong>Replies in the language you ask in:</strong> ask in Burmese (မြန်မာစာ),
                      English, or any supported language and {TUTOR_NAME} answers in the same script
                      with typeset LaTeX math.
                    </span>
                  </li>
                </ul>
              </div>

              <footer className="px-5 sm:px-6 py-4 bg-[#F4F4F6] border-t border-[#D4D4D8] flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono-code text-[11px] text-[#52525B]">
                  Uses your own OpenRouter key · Multi-thread history saved in browser
                </span>
                <Link
                  to="/app"
                  className="font-mono-code text-xs font-bold text-[#BE185D] hover:text-[#9D174D] inline-flex items-center gap-1 underline underline-offset-4"
                >
                  Open Study Mode <span className="sr-only">with {TUTOR_NAME}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </footer>
            </article>

            {/* Card 2: Study Room (<article> root per modern-web-guidance card rules) */}
            <article className="border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white flex flex-col justify-between">
              <header className="px-5 sm:px-6 py-4 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className="w-6 h-6 bg-[#15803D] text-white flex items-center justify-center shrink-0"
                    aria-hidden="true"
                  >
                    <Users className="w-3.5 h-3.5" />
                  </span>
                  <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
                    STUDY ROOM · SAME NETWORK &amp; LINK
                  </span>
                </div>
                <span className="font-mono-code text-[10px] px-2 py-0.5 bg-[#15803D] text-white font-bold">
                  6-CHAR ROOM CODE
                </span>
              </header>

              <div className="p-5 sm:px-6 sm:py-6 space-y-5 flex-1">
                <div className="space-y-2">
                  <h3 className="font-serif-exam text-2xl sm:text-3xl font-bold leading-tight">
                    One person compiles the bank. The whole study group practises together.
                  </h3>
                  <p className="text-[#3F3F46] text-sm sm:text-base leading-relaxed">
                    Open a Study Room from any question bank to get a 6-character code and a
                    one-click invite link. Classmates join in their own browser without an account
                    and receive a full copy of the bank immediately.
                  </p>
                </div>

                {/* Realistic Study Room Ticket Preview */}
                <div className="border border-[#18181B] bg-[#F4F4F6] p-3.5 sm:p-4 space-y-3 text-xs">
                  <div className="p-3 bg-[#FDF2F8] border-2 border-[#BE185D] flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="font-mono-code text-[10px] font-bold text-[#9D174D] block">
                        STUDY ROOM OPEN · LIVE
                      </span>
                      <span className="font-mono-code text-2xl sm:text-3xl font-bold tracking-[0.28em] text-[#BE185D]">
                        K7M4P9
                      </span>
                    </div>
                    <div className="text-right font-mono-code text-[11px] space-y-0.5">
                      <div className="font-bold text-[#18181B]">CS-301 · 30 questions</div>
                      <div className="text-[#52525B]">Closes automatically in 6h</div>
                    </div>
                  </div>

                  <div className="border border-[#D4D4D8] bg-white divide-y divide-[#E4E4E7] font-mono-code text-[11px]">
                    <div className="px-3 py-1.5 bg-[#F4F4F6] flex items-center justify-between font-bold text-[#18181B]">
                      <span className="inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-3.5 h-3.5 text-[#15803D]" />
                        PARTICIPANTS (3/40)
                      </span>
                      <span className="text-[10px] text-[#15803D]">Live sync</span>
                    </div>
                    <div className="px-3 py-1.5 flex items-center justify-between">
                      <span className="font-bold text-[#18181B]">Aung</span>
                      <span className="text-[10px] px-1.5 py-0.5 bg-[#18181B] text-white font-bold">
                        HOST
                      </span>
                    </div>
                    <div className="px-3 py-1.5 flex items-center justify-between">
                      <span className="font-bold text-[#18181B]">Su Myat</span>
                      <span className="text-[10px] px-1.5 py-0.5 bg-[#F0FDF4] border border-[#15803D] text-[#15803D] font-bold">
                        JOINED
                      </span>
                    </div>
                    <div className="px-3 py-1.5 flex items-center justify-between">
                      <span className="font-bold text-[#18181B]">Kyaw Zin</span>
                      <span className="text-[10px] px-1.5 py-0.5 bg-[#F0FDF4] border border-[#15803D] text-[#15803D] font-bold">
                        JOINED
                      </span>
                    </div>
                  </div>
                </div>

                <ul className="space-y-2 text-sm text-[#3F3F46]">
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-[#BE185D] shrink-0">01</span>
                    <span>
                      <strong>Unambiguous 6-character code &amp; invite link:</strong> drawn from a
                      32-character alphabet with no look-alike <code className="font-mono-code text-xs">0/O</code> or{' '}
                      <code className="font-mono-code text-xs">1/I/L</code> glyphs, plus a direct{' '}
                      <code className="font-mono-code text-xs">/app?room=CODE</code> link.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-[#BE185D] shrink-0">02</span>
                    <span>
                      <strong>Independent copies &amp; zero key leakage:</strong> each student sits
                      their own timed exams, rolls fresh parametric numbers, and keeps their own
                      score—the host&apos;s API key is never transmitted.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-code font-bold text-[#BE185D] shrink-0">03</span>
                    <span>
                      <strong>Optional password &amp; host controls:</strong> protect a room with a
                      PBKDF2-SHA256 hashed password, watch classmates join live, and close the room
                      at any time.
                    </span>
                  </li>
                </ul>
              </div>

              <footer className="px-5 sm:px-6 py-4 bg-[#F4F4F6] border-t border-[#D4D4D8] flex flex-wrap items-center justify-between gap-3">
                <span className="font-mono-code text-[11px] text-[#52525B]">
                  Up to 40 students per room · Or export as .json anytime
                </span>
                <Link
                  to="/app"
                  className="font-mono-code text-xs font-bold text-[#BE185D] hover:text-[#9D174D] inline-flex items-center gap-1 underline underline-offset-4"
                >
                  Host or join a room <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </footer>
            </article>
          </div>
        </div>
      </section>

      {/* Study plan as a posted timetable */}
      <section id="plan" aria-labelledby="plan-title" className="bg-[#F4F4F6]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24">
          <div className="grid lg:grid-cols-12 gap-x-10 gap-y-3 items-end">
            <h2
              id="plan-title"
              className="lg:col-span-7 font-serif-exam font-bold text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05] tracking-[-0.015em] text-balance"
            >
              One week before finals, planned.
            </h2>
            <p className="lg:col-span-5 text-base sm:text-lg text-[#3F3F46] leading-relaxed">
              A suggested timetable, not a rule. Today&apos;s row is marked so you can see where you
              would be.
            </p>
          </div>

          <div className="mt-10 sm:mt-12 border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white">
            <div className="px-4 sm:px-5 py-3 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <Calendar className="w-3.5 h-3.5" />
                </span>
                <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
                  7-DAY REVISION TIMETABLE
                </span>
              </div>
              <span className="font-mono-code text-[10px] px-2 py-0.5 bg-[#BE185D] text-white font-bold">
                FINALS WEEK
              </span>
            </div>
            <div
              className="hidden sm:grid grid-cols-[6rem_13rem_minmax(0,1fr)] bg-[#E4E4E7] border-b border-[#18181B] border-l-4 border-l-transparent font-mono-code text-xs font-bold uppercase tracking-wider"
              aria-hidden="true"
            >
              <span className="px-4 py-2.5">Day</span>
              <span className="px-4 py-2.5 border-l border-[#18181B]">Paper</span>
              <span className="px-4 py-2.5 border-l border-[#18181B]">What you do</span>
            </div>
            <ul className="divide-y divide-[#D4D4D8]">
              {plan.map((row) => {
                const isToday = row.day === today;
                return (
                  <li
                    key={row.short}
                    aria-current={isToday ? 'date' : undefined}
                    className={`grid grid-cols-[4.5rem_minmax(0,1fr)] sm:grid-cols-[6rem_13rem_minmax(0,1fr)] border-l-4 transition-colors ${
                      isToday
                        ? 'bg-[#FDF2F8] border-l-[#BE185D]'
                        : 'border-l-transparent hover:bg-[#F4F4F6]'
                    }`}
                  >
                    <div className="px-3 sm:px-4 py-4 sm:row-span-1 flex flex-col gap-1.5 items-start">
                      <span className="font-mono-code text-sm font-bold uppercase tracking-wide">{row.short}</span>
                      {isToday && (
                        <span className="h-5 px-1.5 inline-flex items-center bg-[#BE185D] text-white font-mono-code text-[10px] font-bold">
                          TODAY
                        </span>
                      )}
                    </div>
                    <p className="px-4 py-4 sm:border-l border-[#18181B] font-serif-exam font-bold text-lg leading-snug">
                      {row.paper}
                    </p>
                    <p className="col-span-2 sm:col-span-1 px-4 pb-4 sm:py-4 sm:border-l border-[#18181B] text-[#3F3F46] leading-relaxed">
                      {row.task}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="mt-8 flex flex-col sm:flex-row sm:items-center gap-4">
            <button type="button" onClick={() => navigate('/create')} className={primaryButton}>
              <Plus className="w-4 h-4" />
              Start with Monday
            </button>
            <p className="text-sm text-[#52525B]">One chapter is enough to begin. Add more later.</p>
          </div>
        </div>
      </section>

      {/* Languages */}
      <section id="languages" aria-labelledby="lang-title" className="bg-white border-y border-[#18181B]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24 grid lg:grid-cols-12 gap-x-12 gap-y-10 items-start">
          <div className="lg:col-span-5 space-y-5">
            <h2
              id="lang-title"
              className="font-serif-exam font-bold text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05] tracking-[-0.015em] text-balance"
            >
              Learn it in the language you think in.
            </h2>
            <p className="text-base sm:text-lg text-[#3F3F46] leading-relaxed max-w-[46ch]">
              Questions, options and worked steps can be written in English plus{' '}
              {TRANSLATED_LANGUAGES} other languages, including Myanmar. Switch between them while
              you study, without regenerating anything.
            </p>
            <ul className="flex flex-wrap gap-1.5" aria-label="Supported languages">
              <li className="px-2.5 py-1 bg-[#18181B] text-white text-sm font-bold">English</li>
              {SUPPORTED_LANGUAGES.map((l) => (
                <li
                  key={l.code}
                  lang={l.code}
                  className="px-2.5 py-1 bg-[#F4F4F6] border border-[#D4D4D8] text-sm"
                >
                  {l.native}
                </li>
              ))}
            </ul>
          </div>
          <div className="lg:col-span-7">
            <LanguageDemo />
            <p className="mt-3 text-sm text-[#52525B]">
              A step from the sample bank that ships with the app. Try both tabs.
            </p>
          </div>
        </div>
      </section>

      {/* Ownership */}
      <section aria-labelledby="own-title" className="bg-[#18181B] text-[#F4F4F6]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-14 sm:py-24 grid lg:grid-cols-12 gap-x-12 gap-y-10">
          <div className="lg:col-span-7 space-y-5">
            <h2
              id="own-title"
              className="font-serif-exam font-bold text-white text-[clamp(2rem,4.4vw,3.5rem)] leading-[1.05] tracking-[-0.015em] text-balance"
            >
              Your question bank lives in your browser.
            </h2>
            <p className="text-lg text-[#E4E4E7] leading-relaxed max-w-[52ch]">
              There is no account and no server-side library of your material. When you generate
              questions, only what you chose to include is sent, through our proxy to OpenRouter.
            </p>
            <p className="flex flex-wrap gap-x-6 gap-y-2 text-sm font-bold">
              <Link to="/privacy" className="text-[#F9A8D4] hover:text-white underline underline-offset-4">
                Read the privacy policy
              </Link>
              <Link to="/terms" className="text-[#F9A8D4] hover:text-white underline underline-offset-4">
                Terms &amp; Conditions
              </Link>
            </p>
          </div>
          <div className="lg:col-span-5 grid sm:grid-cols-2 lg:grid-cols-1 gap-x-8 gap-y-5 text-sm self-end">
            <div className="p-4 bg-[#27272A] border border-white/25 shadow-[4px_4px_0px_#BE185D] space-y-2">
              <h3 className="font-bold text-white text-base">Stays on your device</h3>
              <ul className="space-y-1.5 text-[#E4E4E7] leading-snug">
                <li>Question banks and exam history</li>
                <li>Scratchpad notes and flags</li>
                <li>Your API key, encrypted</li>
              </ul>
            </div>
            <div className="p-4 bg-[#27272A] border border-white/25 shadow-[4px_4px_0px_#BE185D] space-y-2">
              <h3 className="font-bold text-white text-base">Sent only when you generate</h3>
              <ul className="space-y-1.5 text-[#E4E4E7] leading-snug">
                <li>The files and text you add</li>
                <li>Your question-type choices</li>
                <li>Never during practice or grading</li>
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
            className="lg:col-span-4 font-serif-exam font-bold text-[clamp(2rem,4vw,3rem)] leading-[1.05] tracking-[-0.015em] text-balance"
          >
            Questions students ask first.
          </h2>
          <div className="lg:col-span-8 border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B] bg-white">
            <div className="px-5 py-3 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                </span>
                <span className="font-mono-code text-xs font-bold uppercase tracking-wider">
                  FREQUENTLY ASKED QUESTIONS
                </span>
              </div>
              <span className="font-mono-code text-[10px] px-2 py-0.5 bg-[#3F3F46] text-[#E4E4E7] font-bold">
                {FAQ.length} ANSWERS
              </span>
            </div>
            <div className="px-5 sm:px-6 divide-y divide-[#D4D4D8]">
              {FAQ.map((item) => (
                <details key={item.q} className="group">
                  <summary className="flex items-start justify-between gap-6 py-5 cursor-pointer list-none [&::-webkit-details-marker]:hidden hover:text-[#BE185D] transition-colors">
                    <span className="font-serif-exam text-lg sm:text-xl font-bold leading-snug">
                      {item.q}
                    </span>
                    <span
                      aria-hidden="true"
                      className="shrink-0 mt-0.5 w-6 h-6 border border-[#18181B] shadow-[2px_2px_0px_#18181B] flex items-center justify-center font-mono-code text-sm font-bold text-[#18181B] group-open:bg-[#18181B] group-open:text-white"
                    >
                      <span className="group-open:hidden">+</span>
                      <span className="hidden group-open:inline">−</span>
                    </span>
                  </summary>
                  <p className="pb-6 pr-12 text-[#3F3F46] leading-relaxed max-w-[62ch]">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Close */}
      <section aria-labelledby="close-title" className="bg-[#BE185D] text-white">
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
            <button
              type="button"
              onClick={() => navigate('/create')}
              className="w-full sm:w-auto px-6 py-3 bg-[#18181B] hover:bg-[#3F3F46] shadow-[3px_3px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-white font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-all"
            >
              <Plus className="w-4 h-4" />
              Create question bank
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
