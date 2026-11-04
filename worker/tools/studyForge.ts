/**
 * Study Forge: turn an existing question bank into other study artefacts.
 *
 * Artefacts, each with its own strict JSON contract:
 *  - slide_deck   → a deck outline (title + bullets) that prints cleanly
 *  - mind_map     → a node/edge graph
 *  - report       → long-form markdown with headings
 *  - flashcards   → front/back pairs (also feeds the Anki export)
 *  - infographic  → ordered stat/section blocks with no free-form HTML
 *  - lesson       → an interactive lesson: sections of markdown with embedded pe:quiz blocks
 *
 * The model never returns HTML or SVG: every artefact is structured data rendered by our own
 * components, so a malformed or hostile response cannot inject markup into the page.
 */

import { HttpError } from './guards';
import { salvageJson } from './jsonSalvage';
import { callOpenRouterJson } from './openrouterJson';

export type ForgeKind =
  | 'slide_deck'
  | 'mind_map'
  | 'report'
  | 'flashcards'
  | 'infographic'
  | 'study_guide'
  | 'important_notes'
  | 'lesson';

export const FORGE_KINDS: ForgeKind[] = [
  'slide_deck',
  'mind_map',
  'report',
  'flashcards',
  'infographic',
  'study_guide',
  'important_notes',
  'lesson'
];

export interface ForgeSourceQuestion {
  topic: string;
  difficulty?: string;
  questionText: string;
  correctAnswer?: string | string[];
  steps?: Array<{ title: string; explanation: string }>;
  eli5?: string;
  commonTrap?: string;
  formula?: string;
  /** Serial code in the bank, so lesson quizzes can reference the real question. */
  serialCode?: string;
}

export interface ForgeRequest {
  kind: ForgeKind;
  bankTitle: string;
  subject?: string;
  outputLanguage: string;
  questions: ForgeSourceQuestion[];
  model?: string;
  /** Optional instruction, e.g. "focus on chapter 4" or "make it for a 10-minute presentation". */
  focus?: string;
}

export const FORGE_LIMITS = {
  maxQuestions: 40,
  maxQuestionChars: 1200,
  maxStepChars: 600,
  maxSteps: 8,
  maxFocusChars: 400,
  maxTitleChars: 200
} as const;

/**
 * Names used inside prompts, keyed by language code.
 *
 * Shared by Study Chat and Study Forge so the two never drift: previously Study Forge only knew
 * `en/my/both` and silently rewrote any other language to English, so a student reading the app in
 * Japanese got English study guides with no warning.
 */
export const LANGUAGE_NAMES: Record<string, string> = {
  en: 'English',
  my: 'Burmese (Myanmar Unicode)',
  both: 'English followed by Burmese (Myanmar Unicode)',
  zh: 'Simplified Chinese',
  ja: 'Japanese',
  ko: 'Korean',
  th: 'Thai',
  vi: 'Vietnamese',
  id: 'Indonesian',
  hi: 'Hindi',
  bn: 'Bengali',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese',
  ru: 'Russian',
  ar: 'Arabic',
  tr: 'Turkish'
};

/** True when the code is one we can instruct a model to write in. */
export function isSupportedLanguageCode(code: unknown): boolean {
  return typeof code === 'string' && Object.prototype.hasOwnProperty.call(LANGUAGE_NAMES, code);
}

function s(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max).trim() : '';
}

export function sanitizeForgeRequest(raw: unknown): ForgeRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  const b = raw as Record<string, unknown>;

  const kind = b.kind as ForgeKind;
  if (!FORGE_KINDS.includes(kind)) {
    throw new HttpError(400, `"kind" must be one of ${FORGE_KINDS.join(', ')}.`);
  }

  const rawQs = Array.isArray(b.questions) ? b.questions : [];
  const questions: ForgeSourceQuestion[] = [];
  for (const q of rawQs.slice(0, FORGE_LIMITS.maxQuestions)) {
    if (!q || typeof q !== 'object') continue;
    const item = q as Record<string, unknown>;
    const questionText = s(item.questionText, FORGE_LIMITS.maxQuestionChars);
    if (!questionText) continue;
    questions.push({
      topic: s(item.topic, 160) || 'General',
      difficulty: s(item.difficulty, 30) || undefined,
      questionText,
      correctAnswer: Array.isArray(item.correctAnswer)
        ? item.correctAnswer.map((a) => s(a, 300)).filter(Boolean)
        : s(item.correctAnswer, 300) || undefined,
      steps: Array.isArray(item.steps)
        ? item.steps.slice(0, FORGE_LIMITS.maxSteps).map((st: any, i: number) => ({
            title: s(st?.title, 200) || `Step ${i + 1}`,
            explanation: s(st?.explanation, FORGE_LIMITS.maxStepChars)
          }))
        : undefined,
      eli5: s(item.eli5, 800) || undefined,
      commonTrap: s(item.commonTrap, 600) || undefined,
      formula: s(item.formula, 400) || undefined,
      serialCode: s(item.serialCode, 40) || undefined
    });
  }

  if (questions.length === 0) {
    throw new HttpError(400, 'At least one question is required to generate study material.');
  }

  return {
    kind,
    bankTitle: s(b.bankTitle, FORGE_LIMITS.maxTitleChars) || 'Question bank',
    subject: s(b.subject, 120) || undefined,
    // Accept every language the app offers, not just en/my/both. Anything else falls back to
    // English rather than being silently mislabelled as Burmese.
    outputLanguage: isSupportedLanguageCode(b.outputLanguage) ? String(b.outputLanguage) : 'en',
    questions,
    model: s(b.model, 120) || undefined,
    focus: s(b.focus, FORGE_LIMITS.maxFocusChars) || undefined
  };
}

/* -------------------------------------------------------------------------- */
/* Artefact shapes                                                            */
/* -------------------------------------------------------------------------- */

export interface SlideItem {
  title: string;
  bullets: string[];
  notes?: string;
}
export interface SlideDeckArtifact {
  kind: 'slide_deck';
  title: string;
  slides: SlideItem[];
}

export interface MindMapNode {
  id: string;
  label: string;
  /** 0 = centre, 1 = main branch, 2 = leaf */
  level: number;
}
export interface MindMapEdge {
  from: string;
  to: string;
}
export interface MindMapArtifact {
  kind: 'mind_map';
  title: string;
  nodes: MindMapNode[];
  edges: MindMapEdge[];
}

export interface ReportArtifact {
  kind: 'report' | 'study_guide';
  title: string;
  /** Markdown. Rendered through a restricted subset, never raw HTML. */
  markdown: string;
}

export interface FlashcardItem {
  front: string;
  back: string;
  topic?: string;
}
export interface FlashcardArtifact {
  kind: 'flashcards';
  title: string;
  cards: FlashcardItem[];
}

export interface InfographicStat {
  label: string;
  value: string;
  detail?: string;
}
export interface InfographicSection {
  heading: string;
  body: string;
}
export interface InfographicArtifact {
  kind: 'infographic';
  title: string;
  stats: InfographicStat[];
  sections: InfographicSection[];
}

export interface LessonSection {
  title: string;
  /**
   * Markdown (with LaTeX) that may embed `pe:quiz` / `pe:eli5` / `pe:steps` fenced blocks.
   * The client parses those into live widgets; everything else renders as text.
   */
  markdown: string;
}
export interface LessonArtifact {
  kind: 'lesson';
  title: string;
  sections: LessonSection[];
}

export type ForgeArtifact =
  | SlideDeckArtifact
  | MindMapArtifact
  | ReportArtifact
  | FlashcardArtifact
  | InfographicArtifact
  | LessonArtifact
  | ImportantNotesArtifact;

/** Same block shape as an infographic, but a different artefact kind for rendering/export. */
export interface ImportantNotesArtifact extends Omit<InfographicArtifact, 'kind'> {
  kind: 'important_notes';
}

/* -------------------------------------------------------------------------- */
/* Prompt                                                                     */
/* -------------------------------------------------------------------------- */

const KIND_SPEC: Record<ForgeKind, string> = {
  slide_deck: `Return {"title": string, "slides": [{"title": string, "bullets": string[], "notes": string}]}
- 6 to 12 slides. Each slide has 2 to 5 short bullets (max 18 words each).
- Slide 1 is a title/overview slide; the last slide is a summary or exam-tips slide.
- "notes" is one sentence of speaker notes for that slide.
- Use LaTeX for mathematics.`,
  mind_map: `Return {"title": string, "nodes": [{"id": string, "label": string, "level": number}], "edges": [{"from": string, "to": string}]}
- Exactly one level-0 node (the central topic). 3 to 7 level-1 branches. Level-2 leaves hang off branches.
- Node ids are short slugs (letters, digits, underscores only) and unique.
- Every edge connects an existing node id; no cycles.
- Labels are short phrases (max 60 characters). Use LaTeX for mathematics.`,
  report: `Return {"title": string, "markdown": string}
- A structured study report in Markdown: use "##" for main sections and "###" for subsections.
- Include: Overview, Key Concepts, Common Mistakes, Worked Example, Revision Checklist.
- 600 to 1200 words. No HTML tags. Use LaTeX for mathematics and tables only where useful.`,
  flashcards: `Return {"title": string, "cards": [{"front": string, "back": string, "topic": string}]}
- 12 to 30 atomic cards. One idea per card.
- "front" is a question or prompt (max 120 chars); "back" is a complete but concise answer.
- Use LaTeX for mathematics.`,
  infographic: `Return {"title": string, "stats": [{"label": string, "value": string, "detail": string}], "sections": [{"heading": string, "body": string}]}
- 3 to 5 stats (a memorable number or formula per stat) and 3 to 6 short sections.
- Keep each "body" under 40 words. Use LaTeX for mathematics.`,
  study_guide: `Return {"title": string, "markdown": string}
- A revision guide a student can read the night before the exam.
- Structure with "##" sections in this order: What This Exam Tests, Topic-by-Topic Summary, Formulas You Must Memorise, Worked Example, Five-Minute Self-Check.
- 500 to 1000 words. Be direct and specific; no filler. No HTML tags.
- Use LaTeX for mathematics.`,
  important_notes: `Return {"title": string, "stats": [{"label": string, "value": string, "detail": string}], "sections": [{"heading": string, "body": string}]}
- A one-page "must not forget" sheet. "stats" holds 3 to 5 key formulas or constants (value = the LaTeX formula).
- "sections" holds 4 to 8 short warnings: the exact mistakes that lose marks on this material.
- Keep each "body" under 35 words. Use LaTeX for mathematics.`,
  lesson: `Return {"title": string, "sections": [{"title": string, "markdown": string}]}
- An interactive lesson that teaches the material step by step: 3 to 8 sections, each 150 to 350 words.
- Each section's "markdown" is plain Markdown (short paragraphs, "- " bullets, numbered steps) with LaTeX mathematics.
- INTERLEAVE PRACTICE: end most sections with a pe:quiz fenced block that the app renders as an interactive quiz:
  \`\`\`pe:quiz
  {"title":"Check yourself","questions":[{"prompt":"...","options":["...","...","..."],"correctIndex":0,"explanation":"why this is right","serialCode":"Q-01","topic":"..."}]}
  \`\`\`
  - 1 to 4 questions per quiz. "correctIndex" is the 0-based position of the right option.
  - Copy "serialCode" from the source question list whenever the item tests that question's skill — the app uses it to update the student's real progress stats and spaced-repetition queue. Omit it for brand-new synthesis questions.
- You may also embed one pe:eli5 or pe:steps block per section where an intuition or a step-by-step derivation genuinely helps.
- No HTML tags anywhere.`
};

export function buildForgeSystemPrompt(req: ForgeRequest): string {
  const language = LANGUAGE_NAMES[req.outputLanguage] || 'English';
  return `You are a study-material designer. You convert an existing exam question bank into one specific study artefact.

ARTEFACT: ${req.kind}
${KIND_SPEC[req.kind]}

RULES:
1. Ground everything in the supplied questions. Do not invent topics that are not present.
2. Every mathematical expression uses LaTeX ($...$ inline, $$...$$ display).
3. Write in ${language}. For Burmese use polite formal Myanmar Unicode and never slang such as "လူပိန်း".
4. Output STRICT JSON only — no prose before or after, no code fences.
5. Do not include HTML tags, <script>, or style attributes anywhere.`;
}

export function buildForgeUserPrompt(req: ForgeRequest): string {
  const qs = req.questions
    .map((q, i) => {
      const steps = q.steps?.length
        ? `\n   Steps: ${q.steps.map((st) => `${st.title}: ${st.explanation}`).join(' | ')}`
        : '';
      const ans = q.correctAnswer
        ? `\n   Answer: ${Array.isArray(q.correctAnswer) ? q.correctAnswer.join(', ') : q.correctAnswer}`
        : '';
      const extra = [
        q.formula ? `\n   Formula: ${q.formula}` : '',
        q.eli5 ? `\n   Intuition: ${q.eli5}` : '',
        q.commonTrap ? `\n   Common trap: ${q.commonTrap}` : ''
      ].join('');
      const serial = q.serialCode ? ` · ${q.serialCode}` : '';
      return `${i + 1}. [${q.topic}${q.difficulty ? ` · ${q.difficulty}` : ''}${serial}] ${q.questionText}${ans}${steps}${extra}`;
    })
    .join('\n\n');

  return `Bank: ${req.bankTitle}${req.subject ? ` (${req.subject})` : ''}
${req.focus ? `\nExtra instruction from the student: ${req.focus}\n` : ''}
Source questions:
${qs}`;
}

/* -------------------------------------------------------------------------- */
/* Response validation                                                        */
/* -------------------------------------------------------------------------- */

const stripUnsafe = (value: string): string =>
  value
    // Artefacts are rendered as text/Markdown-lite; any tag would be shown literally, but strip
    // the dangerous ones anyway so a copy-paste cannot smuggle markup into an export.
    .replace(/<\/?(script|iframe|object|embed|style|link|meta)[^>]*>/gi, '')
    .replace(/on\w+\s*=\s*"[^"]*"/gi, '')
    .trim();

function asString(v: unknown, max = 4000): string {
  return typeof v === 'string' ? stripUnsafe(v.slice(0, max)) : '';
}

/**
 * Validates and clamps a model response into a known artefact shape.
 * Throws HttpError(502) when the response cannot be salvaged, so the UI shows a real error
 * instead of an empty document.
 */
export function validateForgeArtifact(kind: ForgeKind, raw: unknown): ForgeArtifact {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(502, 'The model did not return a usable study artefact.');
  }
  const r = raw as Record<string, unknown>;
  const title = asString(r.title, 200) || 'Study material';

  if (kind === 'slide_deck') {
    const slides = (Array.isArray(r.slides) ? r.slides : [])
      .slice(0, 30)
      .map((sl: any) => ({
        title: asString(sl?.title, 200),
        bullets: (Array.isArray(sl?.bullets) ? sl.bullets : [])
          .slice(0, 8)
          .map((b: unknown) => asString(b, 400))
          .filter(Boolean),
        notes: asString(sl?.notes, 800) || undefined
      }))
      .filter((sl) => sl.title || sl.bullets.length > 0);
    if (slides.length === 0) throw new HttpError(502, 'The slide deck came back empty.');
    return { kind, title, slides };
  }

  if (kind === 'mind_map') {
    const nodes = (Array.isArray(r.nodes) ? r.nodes : [])
      .slice(0, 80)
      .map((n: any, i: number) => {
        const rawId = asString(n?.id, 60);
        const id = /^[A-Za-z0-9_-]+$/.test(rawId) ? rawId : `node_${i}`;
        const level = Number(n?.level);
        return {
          id,
          label: asString(n?.label, 160),
          level: Number.isFinite(level) ? Math.max(0, Math.min(3, Math.floor(level))) : 1
        };
      })
      .filter((n) => n.label);

    const ids = new Set(nodes.map((n) => n.id));
    if (nodes.length < 2) throw new HttpError(502, 'The mind map needs at least two nodes.');

    const edges = (Array.isArray(r.edges) ? r.edges : [])
      .slice(0, 160)
      .map((e: any) => ({ from: asString(e?.from, 60), to: asString(e?.to, 60) }))
      // Only keep edges whose endpoints survived validation.
      .filter((e) => e.from && e.to && ids.has(e.from) && ids.has(e.to) && e.from !== e.to);

    if (edges.length === 0) {
      // Synthesise a star from the root so a valid node list still renders.
      const root = nodes.find((n) => n.level === 0) ?? nodes[0];
      for (const n of nodes) {
        if (n.id !== root.id) edges.push({ from: root.id, to: n.id });
      }
    }

    return { kind, title, nodes, edges };
  }

  if (kind === 'report' || kind === 'study_guide') {
    const markdown = asString(r.markdown, 40_000);
    if (markdown.length < 40) {
      throw new HttpError(
        502,
        `The ${kind === 'report' ? 'report' : 'study guide'} came back empty.`
      );
    }
    return { kind, title, markdown };
  }

  if (kind === 'lesson') {
    const sections = (Array.isArray(r.sections) ? r.sections : [])
      .slice(0, 12)
      .map((sec: any) => ({
        title: asString(sec?.title, 160),
        markdown: asString(sec?.markdown, 24_000)
      }))
      .filter((sec) => sec.markdown.length >= 40);
    if (sections.length === 0) {
      throw new HttpError(502, 'The lesson came back without any readable sections.');
    }
    // A section the model left unnamed still reads fine — number it rather than drop it.
    return {
      kind,
      title,
      sections: sections.map((sec, i) => ({ ...sec, title: sec.title || `Section ${i + 1}` }))
    };
  }

  if (kind === 'flashcards') {
    const cards = (Array.isArray(r.cards) ? r.cards : [])
      .slice(0, 60)
      .map((c: any) => ({
        front: asString(c?.front, 400),
        back: asString(c?.back, 1200),
        topic: asString(c?.topic, 120) || undefined
      }))
      .filter((c) => c.front && c.back);
    if (cards.length === 0) throw new HttpError(502, 'The flashcard set came back empty.');
    return { kind, title, cards };
  }

  // infographic / important_notes share the same stats + sections shape.
  const stats = (Array.isArray(r.stats) ? r.stats : [])
    .slice(0, 8)
    .map((st: any) => ({
      label: asString(st?.label, 80),
      value: asString(st?.value, 60),
      detail: asString(st?.detail, 200) || undefined
    }))
    .filter((st) => st.label && st.value);

  const sections = (Array.isArray(r.sections) ? r.sections : [])
    .slice(0, 10)
    .map((sec: any) => ({
      heading: asString(sec?.heading, 120),
      body: asString(sec?.body, 900)
    }))
    .filter((sec) => sec.heading && sec.body);

  if (stats.length === 0 && sections.length === 0) {
    throw new HttpError(
      502,
      `The ${kind === 'important_notes' ? 'important notes' : 'infographic'} came back empty.`
    );
  }
  return kind === 'important_notes'
    ? { kind: 'important_notes', title, stats, sections }
    : { kind: 'infographic', title, stats, sections };
}

/** Calls OpenRouter for one artefact. Requires the user's own key (same policy as chat/translate). */
export async function runStudyForge(params: {
  req: ForgeRequest;
  ownKey?: string;
  chosenModel: string;
}): Promise<{
  artifact: ForgeArtifact;
  modelUsed: string;
  costUsd: number;
  /** True when the model's JSON had to be repaired (fences, prose, or truncation). */
  repaired?: boolean;
  repairStrategy?: string;
  /** True when the request had to relax its JSON contract to find a working provider. */
  degraded?: boolean;
  strictness?: string;
}> {
  const { req, ownKey, chosenModel } = params;
  if (!ownKey) {
    throw new HttpError(
      403,
      'Study Forge needs your own OpenRouter API key (add it in Settings). The shared key is not used for generation.'
    );
  }

  // Free and small models often reject `response_format` / `require_parameters`; the helper
  // degrades the contract instead of failing the student's request outright.
  const result = await callOpenRouterJson({
    apiKey: ownKey,
    model: chosenModel,
    systemPrompt: buildForgeSystemPrompt(req),
    userPrompt: buildForgeUserPrompt(req),
    temperature: 0.4,
    maxTokens: 8000,
    appTitle: 'PracticeExam Study Forge'
  });

  const raw = result.content || '';
  const salvage = salvageJson<Record<string, unknown>>(raw);

  if (!salvage.value) {
    // Distinguish "the model refused" from "the model was cut off", because the student's next
    // action differs: rephrase vs. retry with a smaller artefact.
    const trimmed = raw.trim();
    const hint =
      trimmed.length === 0
        ? 'The model returned an empty response.'
        : /^(I|Sorry|Unfortunately|As an AI)/i.test(trimmed)
          ? 'The model replied with prose instead of data. Try again, or pick a different model.'
          : 'The model response could not be read as JSON. Try again — this is usually a truncated reply.';
    throw new HttpError(502, hint);
  }

  return {
    artifact: validateForgeArtifact(req.kind, salvage.value),
    modelUsed: result.modelUsed,
    costUsd: result.costUsd,
    // Surface a repair or a degraded contract so the caller can tell the student what happened.
    ...(salvage.repaired ? { repaired: true, repairStrategy: salvage.strategy } : {}),
    ...(result.degraded ? { degraded: true, strictness: result.strictness } : {})
  };
}
