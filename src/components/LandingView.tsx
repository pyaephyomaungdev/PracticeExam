import { useEffect, useMemo } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Plus } from 'lucide-react';
import { SampleSheet } from './SampleSheet';
import { LanguageDemo } from './LanguageDemo';
import { scrollToSection } from './MarketingLayout';
import { SUPPORTED_LANGUAGES } from '../lib/languages';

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
    paper: 'Rest',
    task: 'Export your bank as a file and send it to a friend who is studying the same course. Then sleep.'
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
    paper: 'Review',
    task: 'Read the worked solutions for everything you missed. The topic breakdown shows where the marks went.'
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
  },
  {
    q: 'Can I share a bank with classmates?',
    a: 'Yes. Export a bank as a JSON file and they import it, with no account needed on either side.'
  }
];

const TRANSLATED_LANGUAGES = SUPPORTED_LANGUAGES.length;

const primaryButton =
  'w-full sm:w-auto px-6 py-3 bg-[#BE185D] hover:bg-[#9D174D] text-white font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors';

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
                  className="w-full sm:w-auto lg:w-full px-5 py-3 bg-white hover:bg-[#FDF2F8] border border-[#18181B] text-[#18181B] font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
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
          <ol className="mt-10 sm:mt-14 border-t border-[#18181B] divide-y divide-[#D4D4D8]">
            {BENEFITS.map((b) => (
              <li key={b.title} className="grid md:grid-cols-12 gap-x-10 gap-y-2.5 py-7 sm:py-9">
                <h3 className="md:col-span-5 font-serif-exam text-2xl sm:text-3xl font-bold leading-tight text-balance">
                  {b.title}
                </h3>
                <p className="md:col-span-7 text-base sm:text-lg text-[#3F3F46] leading-relaxed max-w-[58ch]">
                  {b.body}
                </p>
              </li>
            ))}
          </ol>
          <Link
            to="/features"
            className="mt-8 inline-flex items-center gap-1.5 font-bold text-[#BE185D] hover:text-[#9D174D] underline underline-offset-4"
          >
            See every feature <ArrowRight className="w-4 h-4" />
          </Link>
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

          <div className="mt-10 sm:mt-12 border border-[#18181B] bg-white">
            <div
              className="hidden sm:grid grid-cols-[6rem_13rem_minmax(0,1fr)] bg-[#E4E4E7] border-b border-[#18181B] font-mono-code text-xs font-bold"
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
                    className={`grid grid-cols-[4.5rem_minmax(0,1fr)] sm:grid-cols-[6rem_13rem_minmax(0,1fr)] ${
                      isToday ? 'bg-[#FDF2F8]' : ''
                    }`}
                  >
                    <div className="px-4 py-4 sm:row-span-1 flex flex-col gap-1.5 items-start">
                      <span className="font-mono-code text-sm font-bold">{row.short}</span>
                      {isToday && (
                        <span className="h-5 px-1.5 inline-flex items-center bg-[#BE185D] text-white font-mono-code text-[10px] font-bold">
                          TODAY
                        </span>
                      )}
                    </div>
                    <p className="px-4 py-4 sm:border-l border-[#D4D4D8] font-serif-exam font-bold text-lg leading-snug">
                      {row.paper}
                    </p>
                    <p className="col-span-2 sm:col-span-1 px-4 pb-4 sm:py-4 sm:border-l border-[#D4D4D8] text-[#3F3F46] leading-relaxed max-w-[64ch]">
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
          <div className="lg:col-span-5 grid sm:grid-cols-2 lg:grid-cols-1 gap-x-8 gap-y-8 text-sm self-end">
            <div className="space-y-2.5">
              <h3 className="font-bold text-white text-base">Stays on your device</h3>
              <ul className="space-y-1.5 text-[#E4E4E7] leading-snug">
                <li>Question banks and exam history</li>
                <li>Scratchpad notes and flags</li>
                <li>Your API key, encrypted</li>
              </ul>
            </div>
            <div className="space-y-2.5">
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
          <div className="lg:col-span-8 border-t border-[#18181B] divide-y divide-[#D4D4D8]">
            {FAQ.map((item) => (
              <details key={item.q} className="group">
                <summary className="flex items-start justify-between gap-6 py-5 cursor-pointer list-none [&::-webkit-details-marker]:hidden hover:text-[#BE185D] transition-colors">
                  <span className="font-serif-exam text-lg sm:text-xl font-bold leading-snug">
                    {item.q}
                  </span>
                  <span
                    aria-hidden="true"
                    className="shrink-0 mt-0.5 w-6 h-6 border border-[#18181B] flex items-center justify-center font-mono-code text-sm font-bold text-[#18181B] group-open:bg-[#18181B] group-open:text-white"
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
              className="w-full sm:w-auto px-6 py-3 bg-[#18181B] hover:bg-[#3F3F46] text-white font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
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
