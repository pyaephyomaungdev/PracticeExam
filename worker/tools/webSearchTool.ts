import { stripHtmlTags, type ResearchPastExamsRequest, type WebSearchSource } from './types';

/** Study-material resale / answer-sharing sites: excluded from research (low quality, licensing risk). */
export const RESEARCH_EXCLUDED_DOMAINS = [
  'studypool.com',
  'coursehero.com',
  'studocu.com',
  'docsity.com',
  'stuvia.com',
  'scholarfriends.com',
  'collegesidekick.com',
  'docmerit.com',
  'chegg.com',
  'brainly.com'
];

interface ResponsesApiResult {
  output_text?: string;
  usage?: { cost?: number };
  output?: Array<{
    type?: string;
    content?: Array<{
      type?: string;
      text?: string;
      annotations?: Array<{
        type?: string;
        url?: string;
        title?: string;
        content?: string;
        url_citation?: { url?: string; title?: string; content?: string };
      }>;
    }>;
  }>;
}

/** Reads the text and url citations from an OpenRouter Responses API result. */
export function extractResponsesOutput(data: ResponsesApiResult): {
  text: string;
  citations: WebSearchSource[];
} {
  let text = typeof data.output_text === 'string' ? data.output_text : '';
  const citations: WebSearchSource[] = [];
  for (const item of data.output ?? []) {
    if (item.type !== 'message') continue;
    for (const part of item.content ?? []) {
      if (!text && part.type === 'output_text' && part.text) text += part.text;
      for (const ann of part.annotations ?? []) {
        const url = ann.url ?? ann.url_citation?.url;
        if (ann.type !== 'url_citation' || !url) continue;
        const title = ann.title ?? ann.url_citation?.title ?? url;
        const content = ann.content ?? ann.url_citation?.content;
        citations.push({ title, url, snippet: content ? content.slice(0, 180) : undefined });
      }
    }
  }
  return { text, citations };
}

export const KNOWN_COURSE_CATALOG: Record<string, { title: string; topics: string }> = {
  MATH1201: {
    title: 'MATH 1201 — College Algebra (University of the People)',
    topics:
      'College Algebra: Domain and range of functions, linear and quadratic functions, polynomial and rational functions, exponential and logarithmic equations, composition and inverse functions, systems of linear equations and matrices'
  },
  MATH1211: {
    title: 'MATH 1211 — Calculus (University of the People)',
    topics:
      'Single-Variable Calculus: Limits and continuity, derivatives, chain rule, implicit differentiation, optimization, related rates, definite and indefinite integrals, Fundamental Theorem of Calculus'
  },
  MATH1280: {
    title: 'MATH 1280 — Introduction to Statistics (University of the People)',
    topics:
      'Introductory Statistics: Descriptive statistics, probability distributions, binomial and Poisson random variables, normal distribution, sampling distributions, confidence intervals'
  },
  MATH1302: {
    title: 'MATH 1302 — Discrete Mathematics',
    topics:
      'Discrete Mathematics: Propositional logic, set theory, combinatorics, permutations and combinations, recurrence relations, graph theory, trees, Boolean algebra'
  },
  CS1101: {
    title: 'CS 1101 — Programming Fundamentals (Python)',
    topics:
      'Python Programming Fundamentals: Variables, conditionals, recursion, iteration, strings, lists, dictionaries, tuples, file I/O, debugging'
  },
  CS1102: {
    title: 'CS 1102 — Programming 1 (Java)',
    topics:
      'Object-Oriented Programming in Java: Control structures, subroutines, classes and objects, inheritance, polymorphism, interfaces, arrays, GUI programming'
  },
  CS1103: {
    title: 'CS 1103 — Programming 2 (Data Structures & Algorithms)',
    topics:
      'Data Structures in Java: Recursion, linked lists, binary trees, stacks, queues, hash tables, generic programming, stream APIs'
  }
};

function detectStackExchangeSite(queryText: string): string {
  const lower = queryText.toLowerCase();
  if (
    /(thermo|fluid|force|velocity|quantum|optic|circuit|magnetic|mechanics|physics)/i.test(lower)
  ) {
    return 'physics';
  }
  if (/(chem|reaction|molar|organic|acid|equilibrium|stoichiom)/i.test(lower)) {
    return 'chemistry';
  }
  if (
    /(algorithm|database|compiler|operating system|network|pointer|tree|graph|python|java|code|\bcs\s*\d)/i.test(
      lower
    )
  ) {
    return 'cs';
  }
  if (/(control|pid|stress|strain|beam|signal|turbine|motor|engineering|\bmech)/i.test(lower)) {
    return 'engineering';
  }
  return 'math';
}

const EXCLUDED_SE_TAGS = new Set([
  'education',
  'soft-question',
  'career-development',
  'reference-request',
  'big-list',
  'advice',
  'history',
  'philosophy',
  'terminology',
  'notation'
]);

export async function searchOnlinePastExamSources(
  subjectTitle: string,
  subjectCode: string,
  sampleText: string,
  customSearchQuery?: string
): Promise<WebSearchSource[]> {
  const combinedRaw = `${customSearchQuery || ''} ${subjectTitle} ${subjectCode}`.trim();

  const codeMatch = combinedRaw.match(/\b([A-Za-z]{2,5})\s*[-_]?\s*(\d{3,4}[A-Za-z]?)\b/);
  const spacedCourseCode = codeMatch
    ? `${codeMatch[1].toUpperCase()} ${codeMatch[2].toUpperCase()}`
    : '';
  const compactCourseCode = codeMatch
    ? `${codeMatch[1].toUpperCase()}${codeMatch[2].toUpperCase()}`
    : '';
  const knownCatalogEntry = compactCourseCode ? KNOWN_COURSE_CATALOG[compactCourseCode] : undefined;

  const sources: WebSearchSource[] = [];
  let resolvedTopicsFromGitHub = knownCatalogEntry?.topics || '';

  try {
    const ghSearchTerm = spacedCourseCode || customSearchQuery?.trim() || subjectTitle;
    const ghResp = await fetch(
      `https://api.github.com/search/repositories?q=${encodeURIComponent(ghSearchTerm)}&per_page=6`,
      {
        headers: { 'User-Agent': 'PracticeExamCompiler/1.0' },
        signal: AbortSignal.timeout(3500)
      }
    );
    if (ghResp.ok) {
      const ghData = (await ghResp.json()) as {
        items?: Array<{
          full_name?: string;
          html_url?: string;
          description?: string;
        }>;
      };
      const items = ghData.items || [];
      for (const repo of items) {
        if (!repo.full_name || !repo.html_url || !repo.description) continue;
        const textCheck = `${repo.full_name} ${repo.description}`.toLowerCase();
        if (textCheck.includes('erdos') || textCheck.includes('erdős')) continue;
        if (
          spacedCourseCode &&
          !textCheck.includes(spacedCourseCode.toLowerCase()) &&
          !textCheck.includes(compactCourseCode.toLowerCase()) &&
          !textCheck.includes(spacedCourseCode.replace(' ', '-').toLowerCase())
        ) {
          continue;
        }
        sources.push({
          title: `GitHub Course Archive: ${repo.full_name}`,
          url: repo.html_url,
          snippet: repo.description
        });
        if (repo.description.length > 35) {
          resolvedTopicsFromGitHub += ` ${repo.description}`;
        }
      }
    }
  } catch {
    // Ignore GitHub rate limit / network errors
  }

  if (knownCatalogEntry) {
    sources.unshift({
      title: `${knownCatalogEntry.title} — Official Syllabus & Self-Quiz Topics`,
      url: `https://openstax.org/details/books/algebra-and-trigonometry-2e`,
      snippet: knownCatalogEntry.topics
    });
  }

  const firstLines = sampleText
    .split(/\n+/)
    .map((l) => l.trim())
    .filter((l) => l.length > 8 && l.length < 120)
    .slice(0, 3)
    .join(' ');

  const cleanedTopicText =
    `${resolvedTopicsFromGitHub} ${firstLines} ${customSearchQuery || ''} ${subjectTitle}`
      .replace(/university\s+of\s+(the\s+)?people('s|s)?/gi, ' ')
      .replace(/\buopeople\b/gi, ' ')
      .replace(/\b[A-Za-z]{2,5}\s*[-_]?\s*\d{3,4}[A-Za-z]?\b/g, ' ')
      .replace(/\b\d{3,4}\b/g, ' ')
      .replace(/[^a-zA-Z\s-]/g, ' ')
      .split(/\s+/)
      .filter(
        (w) =>
          w.length > 3 &&
          !/^(chapter|final|exam|bank|notes|study|course|unit|class|with|focus|preparation|further|studies|extensive|introduction|general|custom|university|people)$/i.test(
            w
          )
      )
      .slice(0, 8)
      .join(' ');

  const academicSearchQuery =
    cleanedTopicText ||
    (spacedCourseCode.startsWith('MATH')
      ? 'College Algebra quadratic rational logarithmic functions equations'
      : subjectTitle);

  const seSite = detectStackExchangeSite(`${combinedRaw} ${academicSearchQuery}`);

  const tasks = [
    fetch(
      `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=votes&accepted=True&q=${encodeURIComponent(
        academicSearchQuery.split(' ').slice(0, 5).join(' ')
      )}&pagesize=6&site=${seSite}`,
      { signal: AbortSignal.timeout(3500) }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: any) => {
        const items = data?.items || [];
        for (const item of items) {
          if (!item?.title || !item?.link) continue;
          const tags: string[] = Array.isArray(item.tags) ? item.tags : [];
          if (tags.some((t) => EXCLUDED_SE_TAGS.has(t))) continue;
          const cleanTitle = stripHtmlTags(item.title);
          if (/\b(book|syllabus|study|career|help people|point in studying)\b/i.test(cleanTitle)) {
            continue;
          }
          sources.push({
            title: `${seSite.toUpperCase()} Worked Problem: ${cleanTitle}`,
            url: item.link,
            snippet: `Topics: ${tags.slice(0, 4).join(', ')} • Verified Solution (${item.score ?? 1} votes)`
          });
        }
      })
      .catch(() => {}),

    fetch(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
        academicSearchQuery
      )}&srlimit=3&format=json&origin=*`,
      { signal: AbortSignal.timeout(3500) }
    )
      .then((r) => (r.ok ? r.json() : null))
      .then((data: any) => {
        const items = data?.query?.search || [];
        for (const item of items) {
          if (!item?.title) continue;
          const snippet = stripHtmlTags(item.snippet || '');
          if (
            /\b(born|died|dynasty|century|political|emotion|journal of personality)\b/i.test(
              `${item.title} ${snippet}`
            )
          ) {
            continue;
          }
          sources.push({
            title: `Academic Reference: ${item.title}`,
            url: `https://en.wikipedia.org/wiki/${encodeURIComponent(item.title.replace(/\s+/g, '_'))}`,
            snippet
          });
        }
      })
      .catch(() => {})
  ];

  await Promise.allSettled(tasks);

  if (sources.length === 0) {
    const encoded = encodeURIComponent(`${academicSearchQuery} exam problems`.trim());
    sources.push(
      {
        title: `MIT OpenCourseWare — ${subjectTitle} Past Exams & Problem Sets`,
        url: `https://ocw.mit.edu/search/?q=${encoded}`,
        snippet: `University problem sets, worked exam derivations, and quantitative exercises for ${subjectTitle}.`
      },
      {
        title: `OpenStax & LibreTexts — ${subjectTitle} Worked Exam Problems`,
        url: `https://commons.libretexts.org/?search=${encoded}`,
        snippet: `Standardized university exam questions, multi-step numerical derivations, and conceptual distractors.`
      }
    );
  }

  return sources.slice(0, 6);
}

export async function runWebSearchPastExamsTool(params: {
  body: ResearchPastExamsRequest;
  activeKey?: string;
  chosenModel: string;
}) {
  const { body, activeKey, chosenModel } = params;
  const subjectTitle = (body.subjectTitle || 'University Course Exam').trim();
  const subjectCode = (body.subjectCode || 'EXAM-101').trim();
  const sampleText = (body.sampleText || '').slice(0, 2500);
  const customSearchQuery = (body.customSearchQuery || '').trim();

  const publicSources = await searchOnlinePastExamSources(
    subjectTitle,
    subjectCode,
    sampleText,
    customSearchQuery
  );

  if (activeKey) {
    const researchPrompt = `You are an Academic Past Exam Researcher.
Analyze the student's course syllabus and the retrieved online educational problem references to identify how this subject is tested on real university final exams and standardized past papers.

Course: ${subjectCode} — ${subjectTitle}
${customSearchQuery ? `Target Exam / Search Focus: ${customSearchQuery}\n` : ''}
Student Study Notes Excerpt:
${sampleText || '(No notes uploaded — rely on course title and online search references)'}

Retrieved Online Problem References:
${publicSources.map((s, idx) => `${idx + 1}. ${s.title} (${s.url})\n   Snippet: ${s.snippet || ''}`).join('\n')}

Return STRICT JSON with this structure:
{
  "digest": "Concise bulleted summary of 4-5 classic past-exam problem archetypes, multi-step numerical setups, and common student distractor traps for these exact topics.",
  "sources": [
    { "title": "Source or Past Paper Title", "url": "https://...", "snippet": "How this past exam pattern tests the concept" }
  ]
}`;

    // Uses the openrouter:web_search server tool (Responses API). Exa engine is pinned for a
    // predictable per-search price; excluded_domains keeps out answer-sharing sites and max_uses /
    // max_total_results cap how many searches the model can run per request.
    const callOpenRouterResearch = async (useWebTool: boolean) => {
      const payload: Record<string, unknown> = {
        model: chosenModel,
        input: researchPrompt,
        text: { format: { type: 'json_object' } },
        usage: { include: true }
      };
      if (useWebTool) {
        payload.tools = [
          {
            type: 'openrouter:web_search',
            parameters: {
              engine: 'exa',
              max_results: 4,
              max_total_results: 8,
              max_uses: 2,
              excluded_domains: RESEARCH_EXCLUDED_DOMAINS
            }
          }
        ];
      }
      return fetch('https://openrouter.ai/api/v1/responses', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://practice-exam.local',
          'X-Title': 'ExamBooklet Past Exam Web Researcher'
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(90_000)
      });
    };

    let resp: Response | undefined;
    let usedWebTool = true;
    try {
      resp = await callOpenRouterResearch(true);
    } catch {
      resp = undefined; // timeout or network error: fall through to the no-search fallback
    }
    if (!resp || !resp.ok) {
      // Fall back to the model alone (no search) so the pass still produces a digest
      usedWebTool = false;
      resp = await callOpenRouterResearch(false);
    }

    if (resp.ok) {
      const data = (await resp.json()) as ResponsesApiResult;
      const { text, citations } = extractResponsesOutput(data);
      const rawContent = text || '{}';
      const cleaned = rawContent
        .replace(/^```json\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();

      let parsedDigest = '';
      let aiSources: WebSearchSource[] = [];
      try {
        const parsed = JSON.parse(cleaned);
        parsedDigest = typeof parsed.digest === 'string' ? parsed.digest : '';
        if (Array.isArray(parsed.sources)) {
          aiSources = parsed.sources
            .filter((s: any) => s && s.title && s.url)
            .map((s: any) => ({
              title: String(s.title),
              url: String(s.url),
              snippet: s.snippet ? String(s.snippet) : undefined
            }));
        }
      } catch {
        parsedDigest = rawContent.slice(0, 1200);
      }

      const annotationSources: WebSearchSource[] = citations;

      const mergedSources = [...annotationSources, ...aiSources, ...publicSources].filter(
        (item, index, self) =>
          item.url && self.findIndex((other) => other.url === item.url) === index
      );

      return {
        digest:
          parsedDigest ||
          `Past exam patterns synthesized from ${mergedSources.length} online academic sources for ${subjectTitle}.`,
        sources: mergedSources.slice(0, 6),
        costUsd: Number(data.usage?.cost) || 0,
        searchEngine: usedWebTool
          ? 'OpenRouter Web Search (Exa) + Academic Index'
          : 'Academic Web Index + AI Pattern Synthesis'
      };
    }
  }

  const fallbackDigest = [
    `• Past Exam Archetype 1 (Quantitative Derivation): Multi-step numerical & parametric problems testing governing equations in ${subjectTitle} with unit conversion traps.`,
    `• Past Exam Archetype 2 (Boundary & Equilibrium Analysis): Evaluating system behavior when a parameter doubles or approaches steady-state limits.`,
    `• Past Exam Archetype 3 (Conceptual Distractor Traps): Distinguishing invariant conservation laws from common sign-inversion and assumption misconceptions.`,
    ...publicSources
      .slice(0, 3)
      .map((s) => `• Online Reference Pattern (${s.title}): ${s.snippet || s.url}`)
  ].join('\n');

  return {
    digest: fallbackDigest,
    sources: publicSources,
    costUsd: 0,
    searchEngine: 'Open Academic & StackExchange Web Index'
  };
}
