import type { ToolId } from '../db/database';

export interface ToolCatalogEntry {
  id: ToolId;
  name: string;
  badge: string;
  category: 'research_ingestion' | 'visual_interactive' | 'pedagogy_intuition';
  description: string;
  defaultEnabled: boolean;
  /**
   * How this tool actually affects a compile:
   * - `prompt`  adds instructions/JSON fields the AI must produce (costs output tokens).
   * - `ingest`  runs locally or on a separate endpoint before compiling (no prompt cost).
   * - `export`  is a client-side action on the finished bank (no prompt cost).
   */
  kind: 'prompt' | 'ingest' | 'export';
}

export const TOOL_REGISTRY: ToolCatalogEntry[] = [
  {
    id: 'web_search',
    name: 'Past Exam & Academic Web Search',
    badge: 'GITHUB + STACKEXCHANGE + WIKI',
    category: 'research_ingestion',
    description:
      'Resolves university course codes (e.g. MATH 1201, CS 1101) and blends real past-paper archetypes with verified solutions. Runs one research pass before compiling.',
    defaultEnabled: true,
    kind: 'ingest'
  },
  {
    id: 'youtube_transcribe',
    name: 'YouTube Lecture Transcriber',
    badge: 'INNERTUBE TIMED CAPTIONS',
    category: 'research_ingestion',
    description:
      'Paste a lecture or playlist URL to pull timestamped captions into the source material. Add the videos on Step 1 — this switch only reflects whether any transcripts are loaded.',
    defaultEnabled: true,
    kind: 'ingest'
  },
  {
    id: 'document_ingestor',
    name: 'Multi-Format Document Ingestor',
    badge: 'PDF • DOCX • HTML • OCR',
    category: 'research_ingestion',
    description:
      'Parses PDFs, Word docs, course HTML files (with safe DOM sanitization), Markdown, and quiz screenshots locally.',
    defaultEnabled: true,
    kind: 'ingest'
  },
  {
    id: 'url_webpage_reader',
    name: 'Direct Webpage & Syllabus Reader',
    badge: 'LIVE URL SCRAPER',
    category: 'research_ingestion',
    description:
      'Fetches and extracts clean academic text + embedded YouTube lectures from any public course webpage, OpenStax chapter, or blog link.',
    defaultEnabled: true,
    kind: 'ingest'
  },
  {
    id: 'diagram_generator',
    name: 'Dynamic Parametric Diagram Generator',
    badge: 'SVG PLOTS & FIGURES',
    category: 'visual_interactive',
    description:
      'Attaches crisp SVG function curves, geometry triangles, free-body force diagrams, and CS state graphs that update when numbers mutate.',
    defaultEnabled: true,
    kind: 'prompt'
  },
  {
    id: 'interactive_playground',
    name: 'Canvas Interactive Playground',
    badge: 'LIVE SLIDER SANDBOX',
    category: 'visual_interactive',
    description:
      'Embeds an interactive parameter slider canvas inside explanations so students can drag variables and watch the curve & answer react live.',
    defaultEnabled: true,
    kind: 'prompt'
  },
  {
    id: 'eli5_intuition',
    name: 'Concept Intuition & Common Exam Traps',
    badge: 'CONCEPT INTUITION',
    category: 'pedagogy_intuition',
    description:
      'Translates abstract formulas into everyday real-world analogies and highlights the #1 Common Exam Trap so any student understands immediately.',
    defaultEnabled: true,
    kind: 'prompt'
  },
  {
    id: 'formula_cheat_sheet',
    name: 'Pocket Formula & Variable Cheat Sheet',
    badge: 'BANK REFERENCE SHEET',
    category: 'pedagogy_intuition',
    description:
      'Synthesizes a high-yield formula pocket sheet for the entire question bank showing when to use each equation and what every symbol means.',
    defaultEnabled: true,
    kind: 'prompt'
  },
  {
    id: 'socratic_hint_ladder',
    name: '3-Tier Socratic Hint Ladder',
    badge: 'PROGRESSIVE HINTS',
    category: 'pedagogy_intuition',
    description:
      'Generates progressive 3-tier hints (Gentle Nudge → Key Concept → Solution Blueprint) so students learn to solve problems before looking at the answer.',
    defaultEnabled: true,
    kind: 'prompt'
  },
  {
    id: 'math_symbolic_solver',
    name: 'Symbolic Math & Derivation Verifier',
    badge: 'EXACT ALGEBRA & CALCULUS',
    category: 'pedagogy_intuition',
    description:
      'Cross-verifies algebra, step-by-step calculus derivations, and exact fraction computations to ensure 100% mathematical accuracy without hallucinations.',
    defaultEnabled: true,
    kind: 'prompt'
  },
  {
    id: 'distractor_trap_analyzer',
    name: 'Distractor & Misconception Breakdown',
    badge: 'WHY OPTIONS ARE WRONG',
    category: 'pedagogy_intuition',
    description:
      'Pinpoints the exact calculation trap or misconception behind each incorrect option so students understand why plausible choices are wrong.',
    defaultEnabled: true,
    kind: 'prompt'
  },
  {
    id: 'code_runner_sandbox',
    name: 'Code Solution & Complexity Card',
    badge: 'READ-ONLY CODE VIEW',
    category: 'visual_interactive',
    description:
      'Attaches a syntax-highlighted reference solution, Big-O time and space complexity ($O(n \\log n)$), and worked example input/output for programming questions. Displays and copies code; it does not execute it.',
    defaultEnabled: true,
    kind: 'prompt'
  },
  {
    id: 'step_by_step_diagram',
    name: 'Step-by-Step Walkthrough Diagrams',
    badge: 'REVEAL-AS-YOU-GO CANVAS',
    category: 'visual_interactive',
    description:
      'Turns multi-step derivations, proofs, and architectures into an interactive React Flow canvas: each step starts hidden and the student reveals the next line only when ready. Costs a few extra output tokens on qualifying questions.',
    defaultEnabled: false,
    kind: 'prompt'
  },
  {
    id: 'unit_dimension_checker',
    name: 'SI Units & Dimensional Analysis',
    badge: 'PHYSICS & SI UNITS',
    category: 'pedagogy_intuition',
    description:
      'Validates physical dimensions, SI unit consistency, and provides quick unit conversion factors across physics and engineering problems.',
    defaultEnabled: true,
    kind: 'prompt'
  },
  {
    id: 'anki_deck_exporter',
    name: 'Anki Spaced Repetition Exporter',
    badge: 'ANKI FLASHCARDS',
    category: 'pedagogy_intuition',
    description:
      'Instantly compiles high-yield questions, formulas, and concept intuition into downloadable Anki flashcards (.tsv) for spaced repetition mastery.',
    defaultEnabled: true,
    kind: 'export'
  },
  {
    id: 'qti_exporter',
    name: 'QTI 2.1 & Moodle GIFT Export',
    badge: 'LMS QUESTION BANKS',
    category: 'pedagogy_intuition',
    description:
      'Packages the finished bank as a QTI 2.1 zip for Canvas, Blackboard and Moodle plugin imports, or as GIFT text that Moodle core imports natively. Runs client-side — no prompt cost.',
    defaultEnabled: true,
    kind: 'export'
  },
  {
    id: 'review_drill',
    name: 'SM-2 Spaced Repetition Review Drill',
    badge: 'EXAM-READY RESURFACING',
    category: 'pedagogy_intuition',
    description:
      'Questions you miss enter a local SM-2 spaced-repetition queue: they resurface tomorrow, then at expanding intervals tuned to your ease factor, until they graduate as exam-ready. Scheduling runs entirely in your browser — no prompt cost.',
    defaultEnabled: true,
    kind: 'export'
  },
  {
    id: 'memory_mnemonic',
    name: 'Memory Mnemonic Hooks',
    badge: 'ACRONYMS & RHYMES',
    category: 'pedagogy_intuition',
    description:
      'Adds a short acronym, rhyme, or vivid image to rule- and formula-heavy questions so key facts stick before the exam. Costs a few extra output tokens per question.',
    defaultEnabled: false,
    kind: 'prompt'
  },
  {
    id: 'exam_strategy',
    name: 'Exam Time Strategy Coach',
    badge: 'PACING & SHORTCUTS',
    category: 'pedagogy_intuition',
    description:
      'Suggests a target time per question, the fastest reliable route to the answer, and when to skip and return later. Costs a few extra output tokens per question.',
    defaultEnabled: false,
    kind: 'prompt'
  }
];

export const ALL_TOOL_IDS: ToolId[] = TOOL_REGISTRY.map((t) => t.id);

const PROGRAMMING_RE =
  /(program|code|coding|python|java\b|javascript|typescript|c\+\+|algorithm|data structure|compiler|operating system|database|sql|software|web dev|object[- ]oriented|\bcs\b|\bcs\s?\d|informatics)/i;
const PHYSICS_RE =
  /(physic|mechanic|thermo|electric|magnet|optic|quantum|circuit|fluid|kinematic|dynamic|statics|engineering|material|chemis|stoichiom|\bchem\b|electronic)/i;
const QUANT_RE =
  /(math|algebra|calculus|statistic|probabilit|geometr|trigonometr|differential|integral|linear|numerical|econom|account|finance|physic|chemis|engineer|mechanic|electric|circuit|phys)/i;

/**
 * Auto-recommends which tools should be active based on the course title, code, and uploaded content.
 *
 * The toolbelt is not "enable everything": each tool costs output tokens on every batch, which
 * directly raises compile time, truncation risk, and the student's bill. Only tools that can
 * actually produce something useful for this subject/question mix are turned on.
 */
export function autoRecommendTools(params: {
  subjectCode: string;
  subjectTitle: string;
  hasYoutubeLinks: boolean;
  enableWebSearch: boolean;
  /** Question types being compiled; distractors only make sense when MCQs are present. */
  questionTypes?: string[];
}): ToolId[] {
  const haystack = `${params.subjectCode} ${params.subjectTitle}`;
  const isProgramming = PROGRAMMING_RE.test(haystack);
  const isPhysics = PHYSICS_RE.test(haystack);
  const isQuantitative = QUANT_RE.test(haystack);
  const types = params.questionTypes || [];
  const hasMcq =
    types.length === 0 || types.includes('mcq_single') || types.includes('mcq_multi');
  const hasNumericWork =
    types.length === 0 ||
    types.includes('numerical') ||
    types.includes('parametric');

  const active = new Set<ToolId>([
    // Always useful: turn source material into questions, and explain every answer.
    'document_ingestor',
    'eli5_intuition',
    'formula_cheat_sheet',
    'socratic_hint_ladder',
    // Keeps the model's arithmetic honest on every subject.
    'math_symbolic_solver'
  ]);

  if (params.enableWebSearch) {
    active.add('web_search');
  }
  if (params.hasYoutubeLinks) {
    active.add('youtube_transcribe');
  }

  // Only subjects that actually have quantitative derivations benefit from plots/sliders.
  if (isQuantitative) {
    active.add('diagram_generator');
    active.add('interactive_playground');
    active.add('step_by_step_diagram');
  }

  if (hasMcq) {
    active.add('distractor_trap_analyzer');
  }

  if (isProgramming) {
    active.add('code_runner_sandbox');
  }

  if (isPhysics && hasNumericWork) {
    active.add('unit_dimension_checker');
    active.add('diagram_generator');
  }

  // Anki export is free at compile time (it is a client-side export of the finished bank),
  // so it costs the student nothing to keep available.
  active.add('anki_deck_exporter');

  // Same for the local spaced-repetition drill: pure client-side scheduling, zero prompt cost.
  active.add('review_drill');
  // And the LMS exports: both are client-side conversions of the finished bank.
  active.add('qti_exporter');

  return Array.from(active);
}
