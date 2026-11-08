import { Link } from 'react-router-dom';
import {
  Plus,
  FileUp,
  Layers,
  Timer,
  MessageCircle,
  BarChart3,
  Lock,
  type LucideIcon
} from 'lucide-react';
import { PageShell } from './PageShell';
import { getButtonClasses } from './ui/Button';
import { SUPPORTED_LANGUAGES } from '../lib/languages';
import { TUTOR_NAME } from '../lib/tutorIdentity';

interface Feature {
  name: string;
  body: string;
}

interface FeatureGroup {
  id: string;
  icon: LucideIcon;
  title: string;
  summary: string;
  items: Feature[];
}

const GROUPS: FeatureGroup[] = [
  {
    id: 'sources',
    icon: FileUp,
    title: 'Bring your material',
    summary: 'Use what you already have. Mix as many sources as you want in one bank.',
    items: [
      {
        name: 'Files and screenshots',
        body: 'PDF, Word (.docx), HTML, Markdown and plain text, plus images of quizzes and problem sets. Add a whole folder at once.'
      },
      {
        name: 'PDF page ranges',
        body: 'Pick the pages that matter, so a whole textbook does not turn into an unfocused bank.'
      },
      {
        name: 'Web pages and syllabi',
        body: 'Paste a URL and the page text is pulled in as source material.'
      },
      {
        name: 'YouTube lectures and playlists',
        body: 'Add a video or a whole playlist and its transcript becomes study material.'
      },
      {
        name: 'Past-exam research',
        body: 'Optionally look up public past-paper patterns for your subject and blend them into the questions.'
      }
    ]
  },
  {
    id: 'bank',
    icon: Layers,
    title: 'Build the bank',
    summary: 'You choose what gets generated. The AI runs once; the bank is yours to reuse.',
    items: [
      {
        // The QuestionType union in db/database.ts and the Studio's QUESTION_TYPE_OPTIONS.
        name: 'Eight question types',
        body: 'Single-choice, multi-select, true or false, numerical answers with a tolerance, parametric templates, fill in the blank, matching pairs, and short answers marked against a keyword rubric.'
      },
      {
        name: 'Parametric templates',
        body: 'Variables, formulas and step-by-step solutions that recompute for any numbers, with no AI call.'
      },
      {
        name: 'Difficulty and language',
        body: `Set a difficulty or mix them. Explanations come in English or any of ${SUPPORTED_LANGUAGES.length} other languages, including Myanmar.`
      },
      {
        name: 'Cost estimate first',
        body: 'See the expected tokens and price before you compile, and pick any OpenRouter model, including free ones.'
      },
      {
        name: 'Grow it over time',
        body: 'Add more units or videos to an existing bank without starting over.'
      }
    ]
  },
  {
    id: 'exam',
    icon: Timer,
    title: 'Sit the exam',
    summary: 'A focused sheet that behaves like the real thing.',
    items: [
      {
        name: 'Timed exams and practice mode',
        body: 'A countdown that submits for you when time runs out, or untimed practice where you can check an answer the moment you give it.'
      },
      {
        name: 'Answer sheet',
        body: 'A bubble sheet that tracks every item. Jump to any question, resize it, or hide it to give the question more room.'
      },
      {
        name: 'Formula sheet',
        body: 'Constants and formulas for the bank, one click away while you work.'
      },
      {
        name: 'Scratchpad',
        body: 'Rough work saved for each question.'
      },
      {
        name: 'Flag and cross out',
        body: 'Flag items to revisit, and cross out options you have ruled out. Crossing out the option you picked clears your choice.'
      },
      {
        name: 'Mutate numbers',
        body: 'On a parametric question, roll fresh values and the answer and solution update with them.'
      }
    ]
  },
  {
    id: 'study',
    icon: MessageCircle,
    title: `Study Mode, ${TUTOR_NAME} & Study Rooms`,
    summary: 'Ask a grounded personal tutor or share a question bank with your classmates.',
    items: [
      {
        name: `Ask ${TUTOR_NAME}`,
        body: `A personal AI tutor grounded in your current question bank and your real attempt accuracy per topic. Paste screenshots of your rough work, attach PDF or Word files, and ask in Burmese, English, or any supported language.`
      },
      {
        name: 'Interactive teaching widgets in chat',
        body: `${TUTOR_NAME} embeds live parameter sliders, function plots, flip-card flashcards, and multiple-choice comprehension checkpoints right inside its replies so you can test whether you followed the explanation.`
      },
      {
        name: 'Study Forge artefacts',
        body: 'Turn any question bank into Flashcards (with Anki .tsv export), a structured Study Guide, Important Notes, Slide Decks with speaker notes, Mind Maps, written Reports, or one-page Infographics.'
      },
      {
        name: 'Share with a Study Room',
        body: 'Open a temporary 6-character Study Room (with a one-click invite link and optional PBKDF2-SHA256 password) for up to 40 people, you included, so classmates can join and receive their own independent copy of the question bank—without ever sharing your API key.'
      }
    ]
  },
  {
    id: 'review',
    icon: BarChart3,
    title: 'Learn from the result',
    summary: 'The point of a mock exam is what you do after it.',
    items: [
      {
        name: 'Worked solutions, always',
        body: 'Every question, right or wrong, shows the derivation with typeset math and your answer next to the correct one.'
      },
      {
        name: 'Topic accuracy',
        body: 'See how you did topic by topic, so you know where to spend the next hour.'
      },
      {
        name: 'Smart retakes',
        body: 'Retake with new and previously missed questions first, your weakest topics, a random mix, or only flagged questions.'
      },
      {
        name: 'Diagrams and intuition',
        body: 'Where a question has them, you also get a diagram, a plain-language intuition card, or sliders to play with.'
      }
    ]
  },
  {
    id: 'ownership',
    icon: Lock,
    title: 'Own your data',
    summary: 'No account, no lock-in.',
    items: [
      {
        name: 'Stored in your browser',
        body: 'Banks, exam history and settings are saved on your device.'
      },
      {
        name: 'Export and import',
        body: 'Save any bank as a JSON file, back it up, or share it with classmates.'
      },
      {
        name: 'Your own API key, encrypted',
        body: 'Bring an OpenRouter key if you want. It is encrypted in your browser before it is saved.'
      }
    ]
  }
];

export function FeaturesView() {
  return (
    <PageShell
      title="Features"
      intro="From raw notes to a question bank you can sit over and over, with the working shown every time."
    >
      <div className="border-2 border-ink shadow-lift bg-white divide-y divide-ink">
        {GROUPS.map((g, gi) => (
          <section
            key={g.id}
            aria-labelledby={`feat-${g.id}`}
            className="grid md:grid-cols-[16rem_minmax(0,1fr)]"
          >
            <div className="px-5 sm:px-6 py-5 md:py-6 bg-booklet md:border-r border-b md:border-b-0 border-ink space-y-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="w-8 h-8 bg-magenta text-white border border-ink shadow-tack flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <g.icon className="w-4 h-4" />
                </span>
                <span className="font-mono-code text-xs font-bold text-muted tracking-wider">
                  {String(gi + 1).padStart(2, '0')} / {String(GROUPS.length).padStart(2, '0')}
                </span>
              </div>
              <h2 id={`feat-${g.id}`} className="font-serif-exam text-xl font-bold">
                {g.title}
              </h2>
              <p className="text-sm text-muted leading-snug">{g.summary}</p>
            </div>
            <dl className="divide-y divide-hairline">
              {g.items.map((item) => (
                <div
                  key={item.name}
                  className="px-5 sm:px-6 py-4 hover:bg-magenta-tint/40 transition-colors"
                >
                  <dt className="font-bold flex items-center gap-2">
                    <span className="w-1.5 h-1.5 bg-magenta shrink-0" aria-hidden="true" />
                    {item.name}
                  </dt>
                  <dd className="mt-1 pl-3.5 text-pencil leading-relaxed max-w-[56ch]">
                    {item.body}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>

      <div className="border-2 border-ink shadow-lift bg-white px-5 sm:px-8 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <p className="font-serif-exam text-xl font-bold">Ready to build your first bank?</p>
        <Link
          to="/create"
          className={getButtonClasses({
            variant: 'primary',
            size: 'lg',
            className: 'w-full sm:w-auto min-h-11 px-6 text-base'
          })}
        >
          <Plus className="w-4 h-4" aria-hidden />
          Create question bank
        </Link>
      </div>
    </PageShell>
  );
}
