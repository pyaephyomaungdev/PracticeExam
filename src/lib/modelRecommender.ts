/**
 * Model recommendation engine.
 *
 * The catalog has 400+ models and the student has one question: "which one should I use for *my*
 * subject?"  Choosing badly is expensive in a specific, non-obvious way — a question bank is
 * generated once and trusted forever, so a weak maths model produces plausible-looking questions
 * with wrong answers that the student then memorises.
 *
 * The engine therefore ranks on three things and explains itself:
 *   1. Subject fit    — reasoning-heavy subjects need reasoning-heavy models.
 *   2. Cost           — cheap is only good once quality is adequate.
 *   3. Capability     — context and vision must cover what the student actually attached.
 *
 * Every input is derived from data we already have (the bank title/code, the source material, the
 * live catalog). No model is recommended by hardcoded name, so the list stays correct as the
 * catalog changes.
 */

import { formatPrice, type ModelPricingInfo } from './aiPricing';

/* -------------------------------------------------------------------------- */
/* Subject families                                                           */
/* -------------------------------------------------------------------------- */

export type SubjectFamily =
  | 'mathematics'
  | 'physics'
  | 'chemistry'
  | 'biology'
  | 'computer_science'
  | 'engineering'
  | 'economics'
  | 'law'
  | 'language'
  | 'history'
  | 'general';

/**
 * Signals per family. `strong` words are near-certain; `weak` words are ambiguous ("analysis" is
 * maths but also law), so they only count when nothing stronger matched.
 *
 * Kept as data rather than a switch so adding a family — or a language — is a one-line change, and
 * so the tests can assert the vocabulary instead of the implementation.
 */
const SUBJECT_SIGNALS: Record<
  Exclude<SubjectFamily, 'general'>,
  { strong: string[]; weak: string[] }
> = {
  mathematics: {
    strong: [
      'math',
      'maths',
      'mathematics',
      'algebra',
      'calculus',
      'geometry',
      'trigonometry',
      'statistics',
      'probability',
      'arithmetic',
      'linear algebra',
      'discrete math',
      'number theory',
      'သင်္ချာ',
      'အက္ခရာသင်္ချာ',
      'ကဲကုလပ်'
    ],
    weak: ['equation', 'function', 'theorem', 'proof', 'integral', 'derivative', 'matrix']
  },
  physics: {
    strong: [
      'physics',
      'mechanics',
      'thermodynamics',
      'electromagnetism',
      'quantum',
      'optics',
      'kinematics',
      'fluid dynamics',
      'relativity',
      'nuclear',
      'ရူပဗေဒ'
    ],
    weak: ['force', 'energy', 'momentum', 'circuit', 'wavelength', 'velocity']
  },
  chemistry: {
    strong: [
      'chemistry',
      'organic chemistry',
      'inorganic',
      'stoichiometry',
      'kinetics',
      'thermochemistry',
      'electrochemistry',
      'spectroscopy',
      'polymer',
      'ဓာတုဗေဒ'
    ],
    weak: ['reaction', 'mole', 'bond', 'acid', 'titration']
  },
  biology: {
    strong: [
      'biology',
      'anatomy',
      'physiology',
      'genetics',
      'microbiology',
      'ecology',
      'biochemistry',
      'immunology',
      'pharmacology',
      'botany',
      'zoology',
      'neuroscience',
      'ဇီဝဗေဒ'
    ],
    weak: ['cell', 'enzyme', 'protein', 'dna', 'organism', 'tissue']
  },
  computer_science: {
    strong: [
      'computer science',
      'programming',
      'algorithm',
      'data structure',
      'operating system',
      'database',
      'compiler',
      'networking',
      'machine learning',
      'artificial intelligence',
      'software engineering',
      'cybersecurity',
      'cryptography',
      'informatics',
      'ကွန်ပျူတာ'
    ],
    weak: ['code', 'python', 'java', 'sql', 'recursion', 'complexity', 'graph', 'hash']
  },
  engineering: {
    strong: [
      'engineering',
      'circuit analysis',
      'control systems',
      'structural',
      'mechatronics',
      'aerospace',
      'civil engineering',
      'electrical engineering',
      'mechanical engineering',
      'signal processing',
      'အင်ဂျင်နီယာ'
    ],
    weak: ['stress', 'strain', 'tolerance', 'beam', 'voltage', 'torque']
  },
  economics: {
    strong: [
      'economics',
      'macroeconomics',
      'microeconomics',
      'econometrics',
      'finance',
      'accounting',
      'business',
      'marketing',
      'management',
      'ဘောဂဗေဒ',
      'စီးပွားရေး'
    ],
    weak: ['inflation', 'gdp', 'market', 'revenue', 'elasticity', 'cost']
  },
  law: {
    strong: [
      'law',
      'legal',
      'jurisprudence',
      'constitutional',
      'criminal law',
      'contract law',
      'tort',
      'statute',
      'litigation',
      'ဥပဒေ'
    ],
    weak: ['court', 'liability', 'clause', 'plaintiff']
  },
  language: {
    strong: [
      'english',
      'literature',
      'linguistics',
      'grammar',
      'composition',
      'rhetoric',
      'translation',
      'poetry',
      'novel',
      'အင်္ဂလိပ်စာ',
      'မြန်မာစာ',
      'စာပေ'
    ],
    weak: ['essay', 'syntax', 'vocabulary', 'thesis']
  },
  history: {
    strong: [
      'history',
      'historical',
      'civilization',
      'revolution',
      'ancient',
      'medieval',
      'world war',
      'colonial',
      'archaeology',
      'political science',
      'သမိုင်း'
    ],
    weak: ['empire', 'dynasty', 'treaty', 'century']
  }
};

/** What each family demands from a model, in plain language. */
const FAMILY_PROFILE: Record<
  SubjectFamily,
  {
    label: string;
    /** Relative weight of reasoning quality vs. writing quality, 0..1. */
    reasoningWeight: number;
    /** What a good model must do for this subject. */
    demand: string;
  }
> = {
  mathematics: {
    label: 'Mathematics',
    reasoningWeight: 1,
    demand: 'multi-step symbolic manipulation and exact arithmetic'
  },
  physics: {
    label: 'Physics',
    reasoningWeight: 0.95,
    demand: 'unit-consistent derivations and dimensional reasoning'
  },
  chemistry: {
    label: 'Chemistry',
    reasoningWeight: 0.85,
    demand: 'balanced equations and stoichiometric arithmetic'
  },
  engineering: {
    label: 'Engineering',
    reasoningWeight: 0.9,
    demand: 'quantitative design calculations and units'
  },
  computer_science: {
    label: 'Computer Science',
    reasoningWeight: 0.9,
    demand: 'precise algorithms, complexity and code semantics'
  },
  economics: {
    label: 'Economics',
    reasoningWeight: 0.75,
    demand: 'quantitative models plus clear written analysis'
  },
  biology: {
    label: 'Biology',
    reasoningWeight: 0.6,
    demand: 'accurate terminology and causal explanation'
  },
  law: {
    label: 'Law',
    reasoningWeight: 0.55,
    demand: 'fine distinctions in wording and careful argument'
  },
  language: {
    label: 'Language & Literature',
    reasoningWeight: 0.4,
    demand: 'nuanced prose and register control'
  },
  history: {
    label: 'History',
    reasoningWeight: 0.45,
    demand: 'dated facts and coherent narrative argument'
  },
  general: {
    label: 'General',
    reasoningWeight: 0.7,
    demand: 'broad accuracy across mixed question types'
  }
};

/**
 * Detects the subject family from whatever text the student has given us.
 *
 * Scans the course code, the bank title and the source text together, because a title is often
 * vaguer than the material ("Final Prep" vs a PDF full of integrals). Strong signals win
 * outright; weak ones are tallied only as a tiebreak.
 */
export function detectSubjectFamily(text: string): SubjectFamily {
  const haystack = String(text ?? '').toLowerCase();
  if (!haystack.trim()) return 'general';

  const families = Object.keys(SUBJECT_SIGNALS) as Array<Exclude<SubjectFamily, 'general'>>;

  // Strong match: longest matching phrase wins, so "organic chemistry" beats "chemistry".
  let bestStrong: { family: SubjectFamily; length: number } | null = null;
  for (const family of families) {
    for (const word of SUBJECT_SIGNALS[family].strong) {
      if (!haystack.includes(word)) continue;
      if (!bestStrong || word.length > bestStrong.length) {
        bestStrong = { family, length: word.length };
      }
    }
  }
  if (bestStrong) return bestStrong.family;

  // Weak match: score by count, then by longest word, so one specific term beats two generic ones.
  let bestWeak: { family: SubjectFamily; score: number; longest: number } | null = null;
  for (const family of families) {
    const hits = SUBJECT_SIGNALS[family].weak.filter((word) => haystack.includes(word));
    if (hits.length === 0) continue;
    const longest = Math.max(...hits.map((w) => w.length));
    if (
      !bestWeak ||
      hits.length > bestWeak.score ||
      (hits.length === bestWeak.score && longest > bestWeak.longest)
    ) {
      bestWeak = { family, score: hits.length, longest };
    }
  }
  return bestWeak?.family ?? 'general';
}

/* -------------------------------------------------------------------------- */
/* Reasoning-capability heuristics                                            */
/* -------------------------------------------------------------------------- */

/**
 * Keywords that, in a model name or id, indicate a reasoning-tuned variant.
 *
 * Matched as whole words/delimited tokens, never as bare substrings: "2.5" inside "gemini-2.5-flash"
 * must not read as a reasoning marker, and neither must "mini" inside "gemini". This is a heuristic
 * and is labelled as one — OpenRouter publishes no maths score — used as a *bonus*, never a gate.
 */
const REASONING_MARKERS = [
  'o1',
  'o3',
  'o4',
  'r1',
  'reasoner',
  'reasoning',
  'thinking',
  'qwq',
  'opus',
  'sonnet',
  'max'
];

/**
 * Words that must appear as their own token, e.g. "pro" in "gpt-5-pro" but not in "process".
 */
const STRONG_WORD_MARKERS = ['pro', 'ultra'];

/**
 * Markers of a model that is not yet established: previews and experimental builds.
 *
 * These occasionally top the benchmark charts, but they are the wrong default for a question bank
 * the student will revise from all term: they get withdrawn or renamed without notice, and their
 * free tier is usually a limited-time promotion. They can still be recommended — they are just not
 * allowed to win on novelty.
 */
const UNPROVEN_MARKERS = ['preview', 'experimental', 'canary'];

/**
 * Batch / non-interactive endpoints.
 *
 * These are genuinely cheaper, and genuinely wrong here: batch requests are queued and may return
 * hours later, while the compiler needs a streamed answer now. Recommending one would produce a
 * "best value" suggestion that appears to hang, which is the worst possible failure for this app.
 * Excluded outright rather than merely penalised.
 */
const BATCH_MARKERS = ['batch', 'batch-api'];

export function isBatchEndpoint(model: ModelPricingInfo): boolean {
  return hasMarker(model, BATCH_MARKERS);
}

/**
 * Providers whose models a student will recognise. Not about favourites: a name they have never
 * seen makes them distrust the whole bank, so provenance is a small, explicit bonus.
 */
const ESTABLISHED_PROVIDERS = [
  'google',
  'openai',
  'anthropic',
  'deepseek',
  'meta',
  'mistral',
  'qwen',
  'x-ai',
  'xai'
];

/** Markers of a small/cheap variant, which is usually weaker at multi-step derivation. */
const LIGHT_MARKERS = ['lite', 'mini', 'nano', 'small', 'tiny', 'haiku', 'instant'];

/** Matches a marker only when it is delimited by something other than a letter or digit. */
function containsToken(haystack: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i').test(haystack);
}

function hasMarker(model: ModelPricingInfo, markers: string[]): boolean {
  const haystack = `${model.id} ${model.name}`.toLowerCase();
  return markers.some((m) => containsToken(haystack, m));
}

export function isUnproven(model: ModelPricingInfo): boolean {
  return hasMarker(model, UNPROVEN_MARKERS);
}

export function isEstablished(model: ModelPricingInfo): boolean {
  const provider = model.provider.toLowerCase();
  const id = model.id.toLowerCase();
  return ESTABLISHED_PROVIDERS.some((p) => provider.includes(p) || id.startsWith(`${p}/`));
}

/**
 * A 0..1 estimate of how strong a model is at multi-step reasoning.
 *
 * Deliberately coarse: the goal is to separate "a reasoning model" from "a tiny fast model", not
 * to produce a leaderboard. Being coarse keeps the recommendation stable as models are renamed.
 */
export function estimateReasoningStrength(model: ModelPricingInfo): number {
  let score = 0.5;

  if (hasMarker(model, REASONING_MARKERS) || hasMarker(model, STRONG_WORD_MARKERS)) score += 0.28;
  if (hasMarker(model, LIGHT_MARKERS)) score -= 0.22;

  // Price is a surprisingly honest proxy: providers charge more for their stronger models.
  const outputPrice = model.outputPer1M;
  if (outputPrice >= 10) score += 0.2;
  else if (outputPrice >= 3) score += 0.12;
  else if (outputPrice > 0 && outputPrice < 0.5) score -= 0.1;

  // A generous context window correlates with a model built for long reasoning chains.
  if ((model.contextLength ?? 0) >= 200_000) score += 0.06;

  // Proven models are the safer default for material a student will revise from all term.
  if (isEstablished(model)) score += 0.1;
  // Preview/experimental builds are allowed but must earn their place, not win on novelty.
  if (isUnproven(model)) score -= 0.18;

  return Math.max(0, Math.min(1, score));
}

/* -------------------------------------------------------------------------- */
/* Request and result types                                                   */
/* -------------------------------------------------------------------------- */

export interface RecommendationRequest {
  /** Course code, e.g. "MATH 1201". */
  subjectCode?: string;
  /** Bank title, e.g. "Calculus I — Final Exam Bank". */
  bankTitle?: string;
  /** Source material, already extracted. Used only to detect the subject; not sent anywhere. */
  sourceText?: string;
  /** How many images the student attached — vision becomes a hard requirement above zero. */
  imageCount?: number;
  /** Rough size of the source material, used to judge whether context matters. */
  sourceChars?: number;
  /** The student's stated priorities. */
  priority?: 'quality' | 'balanced' | 'cheapest';
  /** Live catalog. Required: recommendations must reflect today's models, not a bundled list. */
  catalog: ModelPricingInfo[];
}

export interface ModelRecommendation {
  model: ModelPricingInfo;
  /** 0..100, for display. */
  score: number;
  /** Ordered reasons, most important first. Shown verbatim to the student. */
  reasons: string[];
  /**
   * Every genuine objection, most important first.
   *
   * A list rather than a single string because a model can honestly be both free *and* rate-limited
   * *and* a preview — collapsing that to one sentence hides real risk from a choice the student
   * only makes once.
   */
  caveats: string[];
  /** True when this model is the one the engine would pick. */
  isTopPick: boolean;
  /** Estimated cost of compiling this bank with this model, in USD. */
  estimatedCostUsd: number;
}

export interface RecommendationResult {
  family: SubjectFamily;
  familyLabel: string;
  /** Why that family was chosen, for the "we detected…" line. */
  familyEvidence: string;
  demand: string;
  recommendations: ModelRecommendation[];
  /** Context the UI needs to explain what could not be satisfied. */
  constraints: string[];
}

/* -------------------------------------------------------------------------- */
/* Scoring                                                                    */
/* -------------------------------------------------------------------------- */

/** A rough per-question token budget, matching what the compiler actually sends. */
const TOKENS_PER_QUESTION_IN = 1900;
const TOKENS_PER_QUESTION_OUT = 950;

/**
 * Estimates the compile cost of a bank with a given model.
 *
 * Answers "what does *this model* cost" — the sub-agent routing decision comes later, so this is
 * deliberately simpler than `estimateBankCompilationCost`.
 */
export function estimateCompileCost(model: ModelPricingInfo, questionCount = 60): number {
  const inCost = ((TOKENS_PER_QUESTION_IN * questionCount) / 1_000_000) * model.inputPer1M;
  const outCost = ((TOKENS_PER_QUESTION_OUT * questionCount) / 1_000_000) * model.outputPer1M;
  return Number((inCost + outCost).toFixed(5));
}

function priceLabel(model: ModelPricingInfo): string {
  if (model.inputPer1M === 0 && model.outputPer1M === 0) return 'free';
  return `${formatPrice(model.inputPer1M)} / ${formatPrice(model.outputPer1M)} per 1M tokens`;
}

/**
 * Scores one model against one request.
 *
 * Weights are explicit, so a score is always interpretable: 100 means "satisfied every dimension",
 * not "won a vague comparison".
 */
export function scoreModel(
  model: ModelPricingInfo,
  request: Omit<RecommendationRequest, 'catalog'>,
  family: SubjectFamily
): { score: number; reasons: string[]; caveats: string[]; excluded: boolean } {
  const profile = FAMILY_PROFILE[family];
  const priority = request.priority ?? 'balanced';
  const needsVision = (request.imageCount ?? 0) > 0;
  const reasons: string[] = [];
  const caveats: string[] = [];

  // --- Hard requirement: vision, when the student attached images.
  // A model that cannot see the material cannot compile it; recommending it would fail later.
  if (needsVision && !model.supportsVision) {
    return { score: 0, reasons: [], caveats: ['Cannot read images'], excluded: true };
  }

  // --- Hard requirement: an interactive endpoint. A batch model answers hours later.
  if (isBatchEndpoint(model)) {
    return {
      score: 0,
      reasons: [],
      caveats: ['Batch endpoint — answers arrive hours later, not while you wait'],
      excluded: true
    };
  }

  // --- Reasoning fit (the dominant term for maths/physics).
  const strength = estimateReasoningStrength(model);
  const reasoningScore = 0.25 + 0.75 * strength;
  // The subject decides how much reasoning matters: 1.0 for maths, 0.4 for literature.
  const reasoningWeight = 0.22 + 0.33 * profile.reasoningWeight * (priority === 'quality' ? 1.25 : 1);

  // --- Provenance. Ordered first among caveats because it is about trust in the recommendation
  // itself, not about a property of the answers.
  if (isUnproven(model)) {
    caveats.push('Preview/experimental build — may be changed, renamed or withdrawn without notice');
  }

  if (profile.reasoningWeight >= 0.85 && strength >= 0.6) {
    reasons.push(
      `Strong multi-step reasoning — what ${profile.label} needs for ${profile.demand}`
    );
  } else if (profile.reasoningWeight >= 0.85 && strength < 0.35) {
    caveats.push(`May slip on multi-step derivation, which is most of ${profile.label}`);
  }

  // --- Cost. Logarithmic so a $0.02 model does not outrank a far better $0.09 one by 100x.
  const cost = estimateCompileCost(model);
  const costScore = cost <= 0.001 ? 1 : Math.max(0.05, 1 - Math.log10(1 + cost * 40) / 3);

  if (cost === 0) {
    reasons.push('Free — the whole bank costs nothing to compile');
    // Free tiers are rate-limited and can change without notice. Saying only "free" would set the
    // student up for a 429 halfway through a 100-question compile.
    caveats.push(
      'Free tier is rate-limited (often 20/min, 50/day) — a large bank may need a paid model'
    );
  } else if (cost < 0.25) {
    reasons.push(`Cheap to run — about $${cost.toFixed(3)} for a 60-question bank`);
  } else if (cost > 3) {
    caveats.push(`Expensive — about $${cost.toFixed(2)} for a 60-question bank`);
  }

  // --- Context. A long textbook pasted into a small window gets silently truncated.
  const sourceChars = request.sourceChars ?? 0;
  const neededTokens = Math.ceil(sourceChars / 4);
  const context = model.contextLength ?? 0;
  let contextScore = 0.6;
  if (context > 0 && neededTokens > 0) {
    if (neededTokens > context * 0.8) {
      // The material would not fit; that is a correctness problem, not a preference.
      return {
        score: 0,
        reasons: [],
        caveats: [
          `Context window too small for your material (~${Math.round(neededTokens / 1000)}k tokens needed)`
        ],
        excluded: true
      };
    }
    contextScore = neededTokens > context * 0.4 ? 1 : 0.85;
    if (neededTokens > context * 0.4) {
      reasons.push('Large context window covers all your source material');
    }
  } else if (context >= 200_000) {
    contextScore = 1;
    reasons.push(`Very large context window (${Math.round(context / 1000)}k tokens)`);
  }

  // --- Vision bonus (student attached images and the model can read them).
  let visionScore = 0.5;
  if (needsVision && model.supportsVision) {
    visionScore = 1;
    reasons.push(
      `Can read the ${request.imageCount} image${request.imageCount === 1 ? '' : 's'} you attached`
    );
  } else if (model.supportsVision) {
    visionScore = 0.8;
  }

  // --- Weights by priority.
  const weights =
    priority === 'cheapest'
      ? { cost: 0.5, reasoning: 0.22, context: 0.18, vision: 0.1 }
      : priority === 'quality'
        ? { cost: 0.12, reasoning: 0.58, context: 0.18, vision: 0.12 }
        : { cost: 0.3, reasoning: 0.4, context: 0.18, vision: 0.12 };

  const total =
    reasoningScore * reasoningWeight * 3.2 * weights.reasoning +
    costScore * weights.cost +
    contextScore * weights.context +
    visionScore * weights.vision;

  const maxPossible =
    reasoningWeight * 3.2 * weights.reasoning +
    weights.cost +
    weights.context +
    weights.vision;

  return {
    score: Math.max(0, Math.min(100, Math.round((total / maxPossible) * 100))),
    reasons,
    caveats,
    excluded: false
  };
}

/**
 * Ranks the catalog and returns the best few, with reasons.
 *
 * `limit` is small on purpose: five options with explanations beat a ranked list of forty, and
 * the student is going to press one button either way.
 */
export function recommendModels(request: RecommendationRequest, limit = 4): RecommendationResult {
  const { catalog } = request;
  const detectionText = [
    request.subjectCode ?? '',
    request.bankTitle ?? '',
    request.sourceText ?? ''
  ].join('\n');

  const family = detectSubjectFamily(detectionText);
  const profile = FAMILY_PROFILE[family];
  const constraints: string[] = [];
  const familyEvidence = buildFamilyEvidence(detectionText, family);

  if ((request.imageCount ?? 0) > 0) {
    constraints.push(
      `Only vision models are shown, because you attached ${request.imageCount} image${
        request.imageCount === 1 ? '' : 's'
      }.`
    );
  }

  const empty = (extra: string): RecommendationResult => ({
    family,
    familyLabel: profile.label,
    familyEvidence,
    demand: profile.demand,
    recommendations: [],
    constraints: [...constraints, extra]
  });

  if (!catalog || catalog.length === 0) {
    return empty('The model catalog could not be loaded.');
  }

  const scored = catalog
    .map((model) => ({ model, ...scoreModel(model, request, family) }))
    .filter((entry) => !entry.excluded && entry.score > 0);

  if (scored.length === 0) {
    return empty('No model in the catalog meets these requirements.');
  }

  scored.sort((a, b) => b.score - a.score);

  /**
   * Diversity rule: at most one model per provider.
   *
   * Without it, the top four are often four tiers of the same family — which is not a choice, it
   * is a price ladder. One per provider gives genuinely different answers to "which model?".
   */
  const seenProviders = new Set<string>();
  const picked: typeof scored = [];
  for (const entry of scored) {
    const key = entry.model.provider.toLowerCase();
    if (seenProviders.has(key)) continue;
    seenProviders.add(key);
    picked.push(entry);
    if (picked.length >= limit) break;
  }

  // If the diversity pass starved the list, fill from the rest.
  if (picked.length < limit) {
    for (const entry of scored) {
      if (picked.includes(entry)) continue;
      picked.push(entry);
      if (picked.length >= limit) break;
    }
  }

  const recommendations: ModelRecommendation[] = picked.map((entry, index) => ({
    model: entry.model,
    score: entry.score,
    reasons:
      entry.reasons.length > 0 ? entry.reasons : ['Meets your requirements for this subject'],
    caveats: entry.caveats,    isTopPick: index === 0,
    estimatedCostUsd: estimateCompileCost(entry.model)
  }));

  /**
   * When the top pick is not a model the student will recognise, say so.
   *
   * The engine is making an unfamiliar recommendation; leaving the student to wonder whether a
   * name they have never seen is a bug of ours is worse than acknowledging it.
   */
  if (recommendations.length > 0 && !isEstablished(recommendations[0].model)) {
    constraints.push(
      'The best fit is a less well-known model. If you would rather use one you recognise, pick a larger model of the same provider.'
    );
  }

  return {
    family,
    familyLabel: profile.label,
    familyEvidence,
    demand: profile.demand,
    recommendations,
    constraints
  };
}

/**
 * Explains *why* a family was picked, so the student can correct a wrong guess.
 *
 * Quotes the student's own wording, widened to the whole word/phrase it appears in — "MATH 1201"
 * is checkable, "math" reads like an unrelated token, and a bare keyword list would be worse still.
 */
function buildFamilyEvidence(text: string, family: SubjectFamily): string {
  if (family === 'general') {
    return 'No subject keywords found yet — add a title or source material.';
  }

  const signals = SUBJECT_SIGNALS[family as Exclude<SubjectFamily, 'general'>];
  const lower = text.toLowerCase();

  const phrases: string[] = [];
  for (const word of [...signals.strong, ...signals.weak]) {
    const at = lower.indexOf(word);
    if (at < 0) continue;
    const phrase = widenToPhrase(text, at, at + word.length);
    if (!phrases.some((p) => p.toLowerCase() === phrase.toLowerCase())) phrases.push(phrase);
    if (phrases.length >= 3) break;
  }

  if (phrases.length === 0) return 'Detected from the course context.';
  return `Detected from ${phrases.map((p) => `“${p}”`).join(', ')}`;
}

/**
 * Grows a matched keyword into the surrounding phrase.
 *
 * Stops at a line break, or at four words, so "MATH 1201 — Functions" becomes "MATH 1201" rather
 * than swallowing the whole title.
 */
function widenToPhrase(text: string, start: number, end: number): string {
  const isWordChar = (ch: string) => /[\p{L}\p{N}]/u.test(ch);

  let left = start;
  while (left > 0 && isWordChar(text[left - 1])) left -= 1;
  let right = end;
  while (right < text.length && isWordChar(text[right])) right += 1;

  // Include at most two following word groups (a code like "MATH 1201" or "Unit 3").
  for (let groups = 0; groups < 2; groups += 1) {
    const spaceStart = right;
    let probe = right;
    while (probe < text.length && /\s/.test(text[probe])) probe += 1;
    if (probe === spaceStart) break;
    let wordEnd = probe;
    while (wordEnd < text.length && isWordChar(text[wordEnd])) wordEnd += 1;
    if (wordEnd === probe) break;
    // Do not run into a newline — that is a different line of input.
    if (/[\n\r]/.test(text.slice(spaceStart, wordEnd))) break;
    right = wordEnd;
  }

  return text.slice(left, right).replace(/\s+/g, ' ').trim();
}

/** Short, human explanation of what a family needs. Used by the UI and by tests. */
export function describeFamilyDemand(family: SubjectFamily): string {
  return FAMILY_PROFILE[family].demand;
}

export { FAMILY_PROFILE, SUBJECT_SIGNALS, priceLabel };
