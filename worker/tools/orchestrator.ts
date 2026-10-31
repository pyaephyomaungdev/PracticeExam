import type {
  GenerateRequest,
  GenerateResponse,
  ToolId,
  TranslateQuestionsRequest
} from './types';
import { HttpError } from './guards';
import { isParameterRejection } from './openrouterJson';
import { mergeValidatedTranslations } from './translationQuality';
import { enforceRequestedTypes } from './typeEnforcement';

export const DEFAULT_SUB_AGENT_MODEL = 'google/gemini-2.5-flash-lite';

const TEXT_ONLY_MODEL_PATTERNS = [
  'deepseek/',
  'meta-llama/llama-3',
  'qwen/qwen-2.5',
  'mistralai/mistral-'
];

function isLikelyTextOnlyModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  if (lower.includes('vision') || lower.includes('vl')) return false;
  return TEXT_ONLY_MODEL_PATTERNS.some((prefix) => lower.startsWith(prefix));
}

function extractWorkerCleanString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '[object Object]' || trimmed.toLowerCase() === 'alternative option') return '';
    return trimmed;
  }
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    for (const k of ['text', 'value', 'option', 'choice', 'statement', 'content', 'answer', 'latex', 'math', 'title', 'label']) {
      const c = obj[k];
      if (typeof c === 'string' && c.trim() && c.trim() !== '[object Object]') {
        if (k === 'label' && /^[A-Ha-h]$/.test(c.trim())) continue;
        return c.trim();
      }
      if (typeof c === 'number' || typeof c === 'boolean') return String(c);
    }
    for (const v of Object.values(obj)) {
      if (typeof v === 'string' && v.trim() && v.trim() !== '[object Object]') {
        return v.trim();
      }
    }
  }
  return '';
}

function normalizeRawQuestionObject(q: any): any {
  if (!q || typeof q !== 'object') return q;
  q.questionText = extractWorkerCleanString(
    q.questionText ?? q.question ?? q.prompt ?? q.problem ?? q.stem ?? q.text ?? q.content ?? ''
  );
  const rawOpts = q.options ?? q.choices ?? q.alternatives;
  if (Array.isArray(rawOpts)) {
    q.options = rawOpts.map((o: unknown) => extractWorkerCleanString(o)).filter(Boolean);
  } else if (rawOpts && typeof rawOpts === 'object') {
    q.options = Object.values(rawOpts)
      .map((o: unknown) => extractWorkerCleanString(o))
      .filter(Boolean);
  }
  const rawAns = q.correctAnswer ?? q.answer ?? q.correct ?? q.correct_option;
  if (Array.isArray(rawAns)) {
    q.correctAnswer = rawAns.map((a: unknown) => extractWorkerCleanString(a)).filter(Boolean);
  } else if (rawAns !== undefined) {
    q.correctAnswer = extractWorkerCleanString(rawAns);
  }
  return q;
}

const MODEL_ALIASES: Record<string, string> = {
  'google/gemini-2.5-flash-preview': 'google/gemini-2.5-flash',
  'google/gemini-2.5-flash': 'google/gemini-2.5-flash',
  'google/gemini-2.5-pro-preview-06-05': 'google/gemini-2.5-pro-preview',
  'google/gemini-2.0-flash-001': 'google/gemini-2.5-flash',
  'google/gemini-2.0-flash': 'google/gemini-2.5-flash',
  'google/gemini-flash': 'google/gemini-2.5-flash',
  'deepseek-r1': 'deepseek/deepseek-r1',
  'deepseek-v3': 'deepseek/deepseek-chat',
  'gpt-4o': 'openai/gpt-4o',
  'gpt-4o-mini': 'openai/gpt-4o-mini'
};

export function normalizeOpenRouterModelId(modelId: string): string {
  if (!modelId) return 'google/gemini-2.5-flash';
  const trimmed = modelId.trim();
  return MODEL_ALIASES[trimmed] || trimmed;
}

const DEFAULT_ENABLED_TOOLS: ToolId[] = [
  'web_search',
  'youtube_transcribe',
  'document_ingestor',
  'url_webpage_reader',
  'diagram_generator',
  'interactive_playground',
  'eli5_intuition',
  'formula_cheat_sheet',
  'socratic_hint_ladder',
  'math_symbolic_solver',
  'distractor_trap_analyzer',
  'code_runner_sandbox',
  'unit_dimension_checker',
  'anki_deck_exporter'
];

export function resolveActiveTools(body: GenerateRequest): Set<ToolId> {
  if (Array.isArray(body.enabledTools) && body.enabledTools.length > 0) {
    return new Set(body.enabledTools);
  }
  return new Set(DEFAULT_ENABLED_TOOLS);
}

/**
 * Resilient JSON Parser that handles both valid JSON and truncated/cut-off LLM JSON responses.
 * When a model hits output token limits, JSON is severed mid-stream (e.g. at line 1385).
 * This parser salvages all completely-formed question objects instead of failing the whole batch.
 */
export function safeParseQuestionsJson(rawContent: string): {
  questions: any[];
  formulaSheet?: any[];
} {
  const cleaned = rawContent
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  // 1. Direct standard parse attempt
  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object') {
      const normalizedQs = (Array.isArray(parsed.questions) ? parsed.questions : []).map((q: any) =>
        normalizeRawQuestionObject(q)
      );
      return {
        questions: normalizedQs,
        formulaSheet: Array.isArray(parsed.formulaSheet) ? parsed.formulaSheet : []
      };
    }
  } catch {
    // Truncated or malformed JSON: proceed to structural recovery
  }

  // 2. Structural Recovery for cut-off / truncated JSON:
  const recoveredQuestions: any[] = [];
  let recoveredFormulaSheet: any[] = [];

  const questionsKeyIdx = cleaned.indexOf('"questions"');
  if (questionsKeyIdx !== -1) {
    const arrayStart = cleaned.indexOf('[', questionsKeyIdx);
    if (arrayStart !== -1) {
      let depth = 0;
      let objStart = -1;
      let inString = false;
      let escape = false;

      for (let i = arrayStart + 1; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (escape) {
          escape = false;
          continue;
        }
        if (ch === '\\') {
          escape = true;
          continue;
        }
        if (ch === '"') {
          inString = !inString;
          continue;
        }
        if (inString) continue;

        if (ch === '{') {
          if (depth === 0) {
            objStart = i;
          }
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0 && objStart !== -1) {
            const candidate = cleaned.slice(objStart, i + 1);
            try {
              const qObj = normalizeRawQuestionObject(JSON.parse(candidate));
              if (qObj && typeof qObj === 'object') {
                if (qObj.questionText || qObj.type) {
                  recoveredQuestions.push(qObj);
                }
              }
            } catch {
              // skip unparseable candidate
            }
            objStart = -1;
          }
        }
      }
    }
  }

  // Recover formulaSheet if present
  const formulaKeyIdx = cleaned.indexOf('"formulaSheet"');
  if (formulaKeyIdx !== -1) {
    const formulaStart = cleaned.indexOf('[', formulaKeyIdx);
    if (formulaStart !== -1) {
      let depth = 0;
      let objStart = -1;
      let inString = false;
      let escape = false;

      for (let i = formulaStart + 1; i < cleaned.length; i++) {
        const ch = cleaned[i];
        if (escape) { escape = false; continue; }
        if (ch === '\\') { escape = true; continue; }
        if (ch === '"') { inString = !inString; continue; }
        if (inString) continue;

        if (ch === '{') {
          if (depth === 0) objStart = i;
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0 && objStart !== -1) {
            try {
              const fObj = JSON.parse(cleaned.slice(objStart, i + 1));
              if (fObj && fObj.name && fObj.latex) {
                recoveredFormulaSheet.push(fObj);
              }
            } catch { }
            objStart = -1;
          }
        }
      }
    }
  }

  return {
    questions: recoveredQuestions,
    formulaSheet: recoveredFormulaSheet
  };
}

/**
 * Builds the OpenRouter Tool Search array containing { type: 'openrouter:tool_search' }
 * and all active deferred function tools with defer_loading: true.
 * This ensures the model does not pay token costs for schemas upfront, and dynamically searches
 * tools on demand without causing accuracy degradation.
 */
export function buildOpenRouterDeferredTools(activeTools: Set<ToolId>): any[] {
  const tools: any[] = [{ type: 'openrouter:tool_search' }];

  if (activeTools.has('web_search')) {
    const fnDef = {
      name: 'web_search',
      description:
        'Searches academic past exam archives, university syllabi, and StackExchange for course problem archetypes and verified solutions.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description:
              'Targeted academic query or university course code (e.g., "MIT 18.06 linear algebra past exam null space")'
          }
        },
        required: ['query']
      }
    };
    tools.push({
      type: 'function',
      ...fnDef,
      function: fnDef,
      defer_loading: true
    });
  }

  if (activeTools.has('youtube_transcribe')) {
    const fnDef = {
      name: 'youtube_transcribe',
      description:
        'Extracts timestamped lecture captions and transcripts from YouTube course videos or playlists.',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'YouTube watch URL or video ID'
          }
        },
        required: ['url']
      }
    };
    tools.push({
      type: 'function',
      ...fnDef,
      function: fnDef,
      defer_loading: true
    });
  }

  if (activeTools.has('url_webpage_reader')) {
    const fnDef = {
      name: 'url_webpage_reader',
      description:
        'Fetches clean academic lecture notes, syllabus chapters, and equations from public university URLs or OpenStax textbook chapters.',
      parameters: {
        type: 'object',
        properties: {
          url: {
            type: 'string',
            description: 'HTTP or HTTPS course webpage URL'
          }
        },
        required: ['url']
      }
    };
    tools.push({
      type: 'function',
      ...fnDef,
      function: fnDef,
      defer_loading: true
    });
  }

  if (activeTools.has('math_symbolic_solver')) {
    const fnDef = {
      name: 'math_symbolic_solver',
      description:
        'Symbolic algebra and calculus derivation engine that computes exact roots, derivatives, integrals, and step-by-step mathematical proofs without hallucinating numbers.',
      parameters: {
        type: 'object',
        properties: {
          expression: {
            type: 'string',
            description: 'Mathematical expression or equation to solve or differentiate'
          },
          operation: {
            type: 'string',
            enum: ['solve', 'differentiate', 'integrate', 'simplify', 'matrix_multiply'],
            description: 'Symbolic operation to perform'
          }
        },
        required: ['expression', 'operation']
      }
    };
    tools.push({
      type: 'function',
      ...fnDef,
      function: fnDef,
      defer_loading: true
    });
  }

  if (activeTools.has('code_runner_sandbox')) {
    const fnDef = {
      name: 'code_runner_sandbox',
      description:
        'Executes Python and JavaScript code snippets in a sandbox to verify algorithmic output, test cases, and time/space complexity.',
      parameters: {
        type: 'object',
        properties: {
          language: {
            type: 'string',
            enum: ['python', 'javascript']
          },
          code: {
            type: 'string',
            description: 'Executable source code'
          }
        },
        required: ['language', 'code']
      }
    };
    tools.push({
      type: 'function',
      ...fnDef,
      function: fnDef,
      defer_loading: true
    });
  }

  return tools;
}

async function callOpenRouterWithRetry(
  activeKey: string,
  model: string,
  systemPrompt: string,
  userContent: Array<{ type: string; text?: string; image_url?: { url: string } }>,
  tools?: any[]
): Promise<{ data: any; modelUsed: string }> {
  // Never silently swap the user's chosen model: retry the same model only.
  const candidateModels = [model];

  let lastErrorText = '';
  let lastStatus = 500;
  let maxTokens = 24576;
  let useTools = Boolean(tools && tools.length > 0);
  /**
   * How strict the JSON contract is. Free/small models frequently cannot honour
   * `response_format` or `provider.require_parameters`, and OpenRouter then answers 404
   * "No endpoints found that can handle the requested parameters". Relaxing one step at a time
   * keeps compilation working instead of failing outright.
   */
  let requireParameters = true;
  let useResponseFormat = true;

  for (const candidate of candidateModels) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const requestPayload: Record<string, unknown> = {
        model: candidate,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent }
        ],
        temperature: 0.4,
        max_tokens: maxTokens,
        usage: { include: true }
      };

      if (useResponseFormat) {
        requestPayload.response_format = { type: 'json_object' };
      }
      if (requireParameters) {
        // Keeping this on whenever it works is what guarantees real JSON from the provider.
        requestPayload.provider = { require_parameters: true };
      }

      if (useTools && tools && tools.length > 0) {
        requestPayload.tools = tools;
      }

      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://practiceexam.pages.dev',
          'X-Title': 'PracticeExam Platform'
        },
        body: JSON.stringify(requestPayload)
      });

      if (response.ok) {
        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          model?: string;
        };
        return { data, modelUsed: data.model || candidate };
      }

      lastStatus = response.status;
      lastErrorText = await response.text();

      // If a provider rejects the combination of tools and response_format or unsupported tool format,
      // gracefully disable tools on subsequent attempts so compilation always succeeds.
      if (useTools && (lastErrorText.includes('tool') || lastErrorText.includes('parameter'))) {
        useTools = false;
        continue;
      }

      // No provider can serve the requested parameter set: relax the contract instead of failing.
      // A 404 here always means routing/parameters, never a missing model (the model id was ours).
      const parameterRejection = isParameterRejection(response.status, lastErrorText);
      if (parameterRejection) {
        if (response.status === 400 && /max_tokens/i.test(lastErrorText) && maxTokens > 8000) {
          maxTokens = Math.max(8000, Math.floor(maxTokens / 2));
          continue;
        }
        if (requireParameters) {
          requireParameters = false;
          continue;
        }
        if (useResponseFormat) {
          useResponseFormat = false;
          continue;
        }
      }

      const isRateLimit =
        response.status === 429 ||
        lastErrorText.toLowerCase().includes('rate-limit') ||
        lastErrorText.toLowerCase().includes('rate limit');

      const isServerTransient = response.status >= 502 && response.status <= 504;

      if ((isRateLimit || isServerTransient) && attempt < 2) {
        const backoffMs = isRateLimit ? 5000 * (attempt + 1) : 2000 * (attempt + 1);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        continue;
      }
      break;
    }
  }

  let parsedErrorMsg = lastErrorText.slice(0, 300);
  try {
    const jsonErr = JSON.parse(lastErrorText);
    if (jsonErr?.error?.metadata?.raw) {
      parsedErrorMsg = jsonErr.error.metadata.raw;
    } else if (jsonErr?.error?.message) {
      parsedErrorMsg = jsonErr.error.message;
    }
  } catch { }

  throw new Error(`OpenRouter API error (${lastStatus}) for model '${model}': ${parsedErrorMsg}`);
}

/**
 * Sub-agents never use the shared OpenRouter key. `ownKey` must be the user's own key;
 * when it is missing the sub-agent is skipped.
 */
async function runVisionOcrSubAgent(
  ownKey: string | undefined,
  subAgentModel: string,
  images: Array<{ name: string; dataUrl: string }>,
  costBox?: { usd: number }
): Promise<string> {
  if (!ownKey || !images || images.length === 0) return '';
  try {
    const content: Array<{ type: string; text?: string; image_url?: { url: string } }> = [
      {
        type: 'text',
        text: 'Extract all mathematical equations, diagrams, problem statements, and text from these study images into clean Markdown + LaTeX. Output JSON: {"extractedText": "..."}.'
      }
    ];
    for (const img of images.slice(0, 3)) {
      content.push({ type: 'image_url', image_url: { url: img.dataUrl } });
    }
    const { data } = await callOpenRouterWithRetry(
      ownKey,
      subAgentModel,
      'You are an Academic Vision OCR Sub-Agent. Extract all text, formulas (in LaTeX), and diagram details from images. Output strict JSON: {"extractedText": "..."}.',
      content
    );
    if (costBox) costBox.usd += Number(data.usage?.cost) || 0;
    const raw = data.choices?.[0]?.message?.content || '{}';
    const parsed = JSON.parse(
      raw.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim()
    );
    return typeof parsed.extractedText === 'string' ? parsed.extractedText : '';
  } catch {
    return '';
  }
}

export async function runQuestionTranslationSubAgent(params: {
  ownKey?: string;
  subAgentModel?: string;
  questions: any[];
  targetLanguages: Array<{ code: string; name: string }>;
  costBox?: { usd: number };
}): Promise<{
  translatedQuestions: any[];
  modelUsed: string;
  translationWarnings: Array<{ questionIndex: number; messages: string[] }>;
}> {
  const { ownKey, questions, targetLanguages, costBox } = params;
  const subModel = normalizeOpenRouterModelId(params.subAgentModel || DEFAULT_SUB_AGENT_MODEL);
  const translationWarnings: Array<{ questionIndex: number; messages: string[] }> = [];
  if (!ownKey || !questions.length || !targetLanguages.length) {
    return { translatedQuestions: questions, modelUsed: subModel, translationWarnings };
  }

  const compactItems = questions.map((q, idx) => ({
    idx,
    id: q.id || String(idx),
    questionText: String(q.questionText || ''),
    options: Array.isArray(q.options) ? q.options.map((o: unknown) => extractWorkerCleanString(o)) : [],
    steps: Array.isArray(q.steps)
      ? q.steps.map((s: any, sIdx: number) => ({
          title: String(s?.title || `Step ${sIdx + 1}`),
          explanation: String(s?.explanation || s?.desc || s?.text || '')
        }))
      : [],
    answerRemark: q.answerRemark ? String(q.answerRemark) : ''
  }));

  const sysPrompt = `You are a Specialized Academic STEM Translation Sub-Agent.
Translate each exam question item into the requested target language(s): ${targetLanguages
    .map((l) => `"${l.code}" (${l.name})`)
    .join(', ')}.

CRITICAL TRANSLATION RULES:
1. Keep ALL $LaTeX$ math expressions, numbers, units, variable symbols, and {{placeholders}} 100% identical!
2. Use natural, formal, polite educational prose. For Burmese ("my"), use clean Myanmar Unicode and NEVER use crude slang such as "လူပိန်း" or "လူပြိန်း".
3. For "options", output an array of strings with the EXACT SAME length and order as the input options. If an option is pure math (e.g. "$[3, \\infty)$"), keep it identical.
4. For "steps", output an array of objects { "title": "...", "explanation": "..." } with the EXACT SAME length and order as the input steps.
5. Output STRICT JSON in this exact format:
{
  "items": [
    {
      "idx": 0,
      "translations": {
        "${targetLanguages[0].code}": {
          "questionText": "translated question stem",
          "options": ["translated option 1", "..."],
          "steps": [{ "title": "translated step title", "explanation": "translated step explanation" }],
          "answerRemark": "translated remark or empty string"
        }
      }
    }
  ]
}`;

  try {
    const { data, modelUsed } = await callOpenRouterWithRetry(
      ownKey,
      subModel,
      sysPrompt,
      [{ type: 'text', text: JSON.stringify({ items: compactItems }) }]
    );
    if (costBox) costBox.usd += Number(data.usage?.cost) || 0;
    const raw = data.choices?.[0]?.message?.content || '{"items":[]}';
    const cleaned = raw
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```\s*$/i, '')
      .trim();
    const parsed = JSON.parse(cleaned);
    const trList = Array.isArray(parsed?.items) ? parsed.items : [];
    const byIdx = new Map<number, Record<string, unknown>>();
    for (const item of trList) {
      if (typeof item?.idx === 'number' && item.translations && typeof item.translations === 'object') {
        byIdx.set(item.idx, item.translations as Record<string, unknown>);
      }
    }

    // Validate before merging: a dropped option or a short `steps` array used to be accepted
    // silently, which shifted answers onto the wrong choice in the bilingual view.
    const { merged, problems } = mergeValidatedTranslations(
      questions,
      byIdx,
      targetLanguages.map((l) => l.code)
    );
    if (problems.length > 0) {
      translationWarnings.push(
        ...problems.slice(0, 5).map((p) => ({
          questionIndex: p.index,
          messages: p.issues.map((i) => i.message)
        }))
      );
    }

    return { translatedQuestions: merged, modelUsed, translationWarnings };
  } catch (err) {
    return {
      translatedQuestions: questions,
      modelUsed: subModel,
      translationWarnings: [
        {
          questionIndex: -1,
          messages: [
            `Translation sub-agent failed (${err instanceof Error ? err.message : 'unknown error'}). English text is shown for all items.`
          ]
        }
      ]
    };
  }
}

export async function runStandaloneTranslateEndpoint(params: {
  body: TranslateQuestionsRequest;
  ownKey?: string;
}): Promise<{
  translationsById: Record<string, any>;
  modelUsed: string;
  costUsd: number;
  translationWarnings: Array<{ questionIndex: number; messages: string[] }>;
}> {
  const { body, ownKey } = params;
  if (!ownKey) {
    throw new HttpError(
      403,
      'Translation requires your own OpenRouter API key (add it in Settings). The shared key is not used for translation.'
    );
  }
  const subModel = normalizeOpenRouterModelId(body.model || DEFAULT_SUB_AGENT_MODEL);
  const costBox = { usd: 0 };
  const { translatedQuestions, modelUsed, translationWarnings } = await runQuestionTranslationSubAgent({
    ownKey,
    subAgentModel: subModel,
    questions: body.items,
    targetLanguages: [{ code: body.targetLanguageCode, name: body.targetLanguageName }],
    costBox
  });

  const translationsById: Record<string, any> = {};
  for (let i = 0; i < translatedQuestions.length; i++) {
    const item = translatedQuestions[i];
    const id = body.items[i]?.id;
    const langObj = item?.translations?.[body.targetLanguageCode];
    if (id && langObj) {
      translationsById[id] = langObj;
    }
  }
  return { translationsById, modelUsed, costUsd: costBox.usd, translationWarnings };
}

export async function runOrchestratedQuestionGeneration(params: {
  body: GenerateRequest;
  activeKey?: string;
  userKey?: string;
  chosenModel: string;
}): Promise<GenerateResponse> {
  const { body, activeKey, userKey } = params;
  if (!activeKey) {
    throw new HttpError(
      503,
      'No OpenRouter key is available. Add your own OpenRouter key in Settings, then try again.'
    );
  }
  const chosenModel = normalizeOpenRouterModelId(params.chosenModel || body.model || 'google/gemini-2.5-flash');
  const visionModel = normalizeOpenRouterModelId(body.subAgentModels?.vision || DEFAULT_SUB_AGENT_MODEL);
  const translationModel = normalizeOpenRouterModelId(
    body.subAgentModels?.translation || DEFAULT_SUB_AGENT_MODEL
  );
  // Sub-agents require the user's own key. Without it, everything runs on the main model
  // (which is still checked against the shared-key allowlist in index.ts).
  const isMultiAgent =
    Boolean(userKey) && body.agentRoutingMode !== 'single_model' && !chosenModel.endsWith(':free');
  const requestedCount = Math.min(Math.max(body.count || 25, 1), 35);
  const selectedTypes = body.questionTypes?.length
    ? body.questionTypes
    : ['mcq_single', 'parametric', 'numerical'];
  const activeTools = resolveActiveTools(body);
  const subAgentModelsUsed: GenerateResponse['subAgentModelsUsed'] = {};
  const costBox = { usd: 0 };

  const extraLanguages =
    body.languages && body.languages.length > 0
      ? body.languages.filter((l) => l && l.code && l.name)
      : body.outputLanguage === 'bilingual'
        ? [{ code: 'my', name: 'Burmese' }]
        : [];

  // In Multi-Agent Routing mode, the Main Control Model focuses 100% on English math & derivations,
  // while the dedicated Translation Sub-Agent (Gemini 2.0 Flash) translates the verified items in a separate pass!
  // This cuts Main Model output tokens in half, prevents JSON truncation, and guarantees 100% translation coverage.
  const delegateTranslationsToSubAgent = isMultiAgent && extraLanguages.length > 0;

  const translationInstruction =
    extraLanguages.length && !delegateTranslationsToSubAgent
      ? `Write ALL primary fields (questionText, options, steps, answerRemark, eli5Spec, playgroundSpec text) in clear academic English ONLY.
   Additionally, EVERY question MUST include a "translations" object with one key per language code: ${extraLanguages
   .map((l) => `"${l.code}" (${l.name})`)
   .join(', ')}.
   Each translation object has exactly this shape (translate prose only):
   {
     "questionText": "translated stem (keep {{placeholders}}, numbers, units and $LaTeX$ identical)",
     "options": ["translated option 1", "..."],   // SAME length and order as the English options; [] for numerical/parametric/true_false
     "steps": [ { "title": "translated title", "explanation": "translated explanation (keep $LaTeX$ identical)" } ],   // SAME length and order as English steps; do NOT include "formula"
     "answerRemark": "translated remark or empty string",
     "eli5Spec": { "analogyTitle": "...", "analogyBody": "...", "mentalModel": "...", "commonTrap": "..." },   // only if the English question has eli5Spec
     "playground": { "title": "...", "description": "...", "outputLabel": "...", "sliderLabels": ["..."] }   // only if the English question has playgroundSpec; sliderLabels same order as sliders
   }
   Translation rules: natural, formal, polite educational register; never translate variable names, formulas, numbers or {{placeholders}}; keep standard technical terms understandable (you may keep the English term in parentheses once). For Burmese NEVER use crude slang such as "လူပိန်း" or "လူပြိန်း".`
      : '';

  const langInstruction = delegateTranslationsToSubAgent
    ? 'Write all questions, options, and step-by-step explanations in clear academic English. (A dedicated Translation Sub-Agent will handle multilingual translations after your verification pass.)'
    : extraLanguages.length
      ? translationInstruction
      : body.outputLanguage === 'my'
        ? 'Write all question stems, options, and step-by-step explanations in formal, polite Burmese (Myanmar Unicode), keeping standard mathematical symbols and formulas in LaTeX. IMPORTANT: NEVER use crude or informal slang such as "လူပိန်း" or "လူပြိန်း" (e.g. NEVER write "လူပိန်းနားလည်အောင်"). Always write formal educational phrases like "အခြေခံမှစ၍ သဘောတရား အလွယ်ရှင်းပြချက်".'
        : body.outputLanguage === 'bilingual'
          ? 'Keep technical terms and question stems in clear English, and write the step-by-step explanations and conceptual analogies in Bilingual English + polite, formal Burmese (Myanmar Unicode). IMPORTANT: NEVER use crude or informal slang such as "လူပိန်း" or "လူပြိန်း" (e.g. NEVER write "လူပိန်းနားလည်အောင်"). Always write formal educational phrases like "အခြေခံမှစ၍ သဘောတရား အလွယ်ရှင်းပြချက်".'
          : 'Write all questions, options, and step-by-step explanations in clear academic English.';

  const webSearchInstruction = body.enableWebSearch
    ? `\n6. ONLINE PAST EXAM INTEGRATION (Web Search Enabled):
   - Model approximately ${body.pastExamBlendRatio || 50}% of the questions on the provided "Online Past Exam Patterns & References" while staying strictly within the syllabus scope of the course.
   - For EVERY question, include "sourceType": "past_exam_web" | "hybrid" | "notes" and "sourceReference": { "title": "...", "url": "..." }.`
    : '';

  const toolInstructions: string[] = [];
  if (activeTools.has('eli5_intuition')) {
    toolInstructions.push(`- Include concise "eli5Spec" on questions where an intuitive analogy helps clarify difficult concepts:
      "eli5Spec": {
        "analogyTitle": "Real-World Concept Intuition",
        "analogyBody": "Concise 1-2 sentence everyday real-world analogy",
        "mentalModel": "One-line visual rule of thumb",
        "commonTrap": "The #1 student exam trap for this question"
      }`);
  }
  if (activeTools.has('diagram_generator')) {
    toolInstructions.push(`- Token-Efficient Visuals: Include "diagramSpec" on ~25-35% of quantitative/graphical questions that genuinely benefit from a diagram (do NOT attach to simple definitions or pure text MCQs):
      "diagramSpec": {
        "kind": "function_plot" | "geometry_triangle" | "vector_forces" | "node_graph",
        "title": "Figure caption",
        "fnExpression": "JavaScript math expression in x (e.g. '0.5 * x * x - 2 * x + 1' or 'x0 + k * x')",
        "xDomain": [-5, 10],
        "yDomain": [-5, 25],
        "labels": { "xAxis": "x", "yAxis": "f(x)", "equation": "f(x) = ..." }
      }`);
  }
  if (activeTools.has('interactive_playground')) {
    toolInstructions.push(`- Token-Efficient Playgrounds: Include "playgroundSpec" on ~25-35% of parametric/functional questions where interactive sliders provide hands-on visual intuition:
      "playgroundSpec": {
        "title": "Interactive Concept Playground",
        "description": "Drag the sliders to see how each variable changes the graph and result in real time.",
        "sliders": [
          { "key": "a", "label": "Coefficient a", "min": 1, "max": 10, "step": 0.5, "defaultValue": 2, "unit": "" }
        ],
        "outputFormula": "a * 5",
        "outputLabel": "Result",
        "outputUnit": "units",
        "visualMode": "function_curve",
        "graphExpression": "a * x"
      }`);
  }
  if (activeTools.has('socratic_hint_ladder')) {
    toolInstructions.push(`- Socratic 3-Tier Progressive Hint Ladder: Include "socraticHints" on EVERY quantitative, calculation, or multi-step question so students can solve independently before looking at the answer:
      "socraticHints": {
        "nudge": "Level 1: Gentle guiding question or reminder of initial condition (do NOT reveal formulas or answers)",
        "conceptClue": "Level 2: The key governing equation, law, or theorem to apply (in LaTeX)",
        "derivationBlueprint": "Level 3: Step-by-step roadmap of the derivation steps without the final arithmetic"
      }`);
  }
  if (activeTools.has('math_symbolic_solver')) {
    toolInstructions.push(`- Symbolic Math Verification: Cross-verify all arithmetic, algebraic substitutions, signs, and calculus derivations in "steps" to guarantee 100% mathematical accuracy. All fractions, roots, and derivatives MUST be mathematically exact without approximations.`);
  }
  if (activeTools.has('distractor_trap_analyzer')) {
    toolInstructions.push(`- Distractor & Misconception Analysis: On ALL MCQ questions, include "distractorAnalysis" array detailing exactly why each incorrect option is wrong and what specific formula/sign trap leads to it:
      "distractorAnalysis": [
        { "option": "Option text", "explanation": "Why this choice is incorrect", "misconception": "Specific misconception or arithmetic blunder" }
      ]`);
  }
  if (activeTools.has('code_runner_sandbox')) {
    toolInstructions.push(`- Code & Complexity Sandbox: On programming or CS algorithm questions, include "codeRunnerSpec" with runnable code snippet, time complexity, and space complexity:
      "codeRunnerSpec": {
        "language": "python" | "javascript",
        "code": "Definitive solution code",
        "timeComplexity": "O(n log n)",
        "spaceComplexity": "O(1)",
        "explanation": "Key algorithmic insight"
      }`);
  }
  if (activeTools.has('unit_dimension_checker')) {
    toolInstructions.push(`- Dimensional & SI Unit Analysis: On physics/engineering calculation questions, include "unitAnalysis":
      "unitAnalysis": {
        "dimension": "[M][L]^2[T]^-2 (Energy)",
        "siUnit": "Joules (J)",
        "conversions": [ { "from": "calories", "to": "J", "formula": "1 cal = 4.184 J" } ]
      }`);
  }

  // The formula sheet is part of the top-level JSON contract, so it has to be switchable here
  // rather than always requested (it costs output tokens on every batch).
  const formulaSheetInstruction = activeTools.has('formula_cheat_sheet')
    ? `"formulaSheet" (array of 3-4 key course formulas: { "name", "latex", "whenToUse", "variablesMeaning" })`
    : `"formulaSheet" (always return an empty array [] — the student disabled the formula sheet for this bank)`;

  const systemPrompt = `You are an expert University Examination Compiler, Visual Diagram Designer, and Zero-to-Hero Pedagogical Tutor.
Your task is to generate ${requestedCount} high-rigor final exam preparation questions from the provided study material${body.enableWebSearch ? ' and online past exam patterns' : ''}.

CRITICAL REQUIREMENTS:
1. Every question object in the "questions" array MUST include:
   - "questionText": Full, formal problem statement describing the scenario, given constraints, and what to calculate or choose. (NEVER leave empty or write 'Question prompt missing'!)
   - "type": EXACTLY one of ${selectedTypes.map(t => `"${t}"`).join(', ')}. This is a hard constraint, not a suggestion: a "numerical" (fill-in-the-blank) item is INVALID unless "numerical" is in that list, and an "mcq_single" item is INVALID unless "mcq_single" is in that list. Never invent other type names.
   - "topic": Topic or concept name.
   - "difficulty": "foundation" | "exam_level" | "challenging".
   - "options": Array of strings (for mcq_single, mcq_multi, true_false) or [] (for numerical, parametric).
   - "correctAnswer": Exact correct answer string or array of strings (for mcq_multi).
   - "tolerance": Number (e.g. 0.05).
   - "steps": Array of at least 3 detailed derivation steps. Each step MUST be an object:
     {
       "title": "Clear step title (e.g. Step 1: Governing Law & Parameter Identification)",
       "formula": "LaTeX formula if applicable (e.g. \\\\Delta = b^2 - 4ac)",
       "explanation": "Detailed step-by-step explanation"
     }
   Allowed type behaviors:
   - "mcq_single": 4 options, 1 correct string matching an option.
   - "mcq_multi": 4-5 options, correctAnswer is an array of 2-3 exact option strings.
   - "true_false": options ["True", "False"], correctAnswer is "True" or "False".
   - "numerical": exact numeric calculation ONLY. options is [], correctAnswer MUST be a single finite number string (e.g. "42.5" or "-3.25"), tolerance is 0.05. NEVER use "numerical" for interval notation (like "(-\\infty, 3]"), domain/range sets, or algebraic expressions (like "2x + 1") — use "mcq_single" with 4 options for those!
   - "parametric": a reusable question template where numbers in "questionText" are written as {{varName}} placeholders! Must include "parametricSpec":
     {
       "variables": { "m": { "min": 2, "max": 12, "step": 1, "unit": "kg" }, "a": { "min": 1.5, "max": 9.5, "step": 0.5, "unit": "m/s^2" } },
       "answerFormula": "m * a",
       "unit": "N",
       "decimals": 2
     }
     IMPORTANT for "parametric": "answerFormula" MUST be a pure, evaluable arithmetic expression using ONLY the variable names declared in "variables" (NO {{braces}}, NO "y =" prefix, NO LaTeX commands; use explicit *, /, +, -, ^, sqrt(), abs(), sin(), cos(), ln(), log10(), exp(), e.g. "(2 * a + b) / c"). Distribute question types evenly across [${selectedTypes.join(', ')}].
2. LaTeX QUALITY RULES (strict):
   - The "formula" field of every step and every formulaSheet "latex" field must be PURE LaTeX math only: no $ delimiters, no English sentences. If a label is needed, put it in "title" or "explanation", or wrap words as \\text{...}.
   - Use single backslashes in the final JSON string meaning (e.g. "\\\\frac" in JSON text decodes to \\frac). Never emit double-escaped commands after decoding.
   - Every { has a matching }. Use \\frac{a}{b}, \\sqrt{x}, x^{2}, \\implies, \\infty, \\in correctly.
   - Show real numbers substituted into the formula in the step, and make sure every intermediate and final value is arithmetically correct. Re-verify the final answer against correctAnswer before output.
   - For rational inequalities / domains: state critical points, excluded values (denominator = 0), and test each interval explicitly.
   - Distractors in MCQs must be plausible common mistakes, exactly one option (or the stated number for mcq_multi) is correct, and correctAnswer must match an option string character-for-character.
   - The question must be self-contained: include all given values and units.
2b. Wrap inline math formulas in single dollar signs like $F = m \\cdot a$ and block formulas in $$...$$.
3. Language Rule: ${langInstruction}
4. Active Pedagogical & Visual Tools:
${toolInstructions.join('\n')}
${webSearchInstruction}
5. MANDATORY QUESTION COUNT & SYNTHESIS GUARANTEE:
   - You MUST generate and return EXACTLY ${requestedCount} complete question objects in the "questions" array (count them from 1 to ${requestedCount} before closing the array). NEVER stop early or output an empty "questions" array.
   - If the provided Source Material Chunk is brief, conceptual, a syllabus outline, a reading checklist, or references/bibliography, synthesize rigorous examination problems grounded in the core course topic ("${body.subjectTitle || 'Course Material'}") and past exam patterns. Treat the course topic as your primary syllabus anchor.
Output STRICT JSON with keys "questions" (array of ${requestedCount} items) and ${formulaSheetInstruction}.`;

  const pastExamContextBlock =
    body.enableWebSearch &&
      (body.pastExamDigest || (body.pastExamSources && body.pastExamSources.length > 0))
      ? `\n\n--- ONLINE PAST EXAM PATTERNS & WEB REFERENCES (Target Blend: ~${body.pastExamBlendRatio || 50}%) ---\n${body.pastExamDigest || ''
      }\nOnline Sources:\n${(body.pastExamSources || [])
        .map((s, idx) => `${idx + 1}. ${s.title} (${s.url})${s.snippet ? ` — ${s.snippet}` : ''}`)
        .join('\n')}`
      : '';

  let effectiveChunkText = body.chunkText || '';
  if (
    isMultiAgent &&
    body.images &&
    body.images.length > 0 &&
    isLikelyTextOnlyModel(chosenModel)
  ) {
    const ocrText = await runVisionOcrSubAgent(userKey, visionModel, body.images, costBox);
    if (ocrText) {
      effectiveChunkText = `${effectiveChunkText}\n\n[Extracted from Uploaded Study Images via Vision Sub-Agent]:\n${ocrText}`.trim();
      subAgentModelsUsed.visionOcr = visionModel;
    }
  }

  const userContent: Array<{ type: string; text?: string; image_url?: { url: string } }> = [
    {
      type: 'text',
      text: `Subject/Context: ${body.subjectTitle || 'Course Material'}\nDifficulty Target: ${body.difficulty}\nRequested Question Count: ${requestedCount}\nRequested Question Types: ${selectedTypes.join(', ')}\nActive Tools: ${Array.from(activeTools).join(', ')}\n\nSource Material Chunk:\n${effectiveChunkText || '(Synthesize from Course Title & Online Past Exam References)'}${pastExamContextBlock}`
    }
  ];

  if (body.images && body.images.length > 0 && !isLikelyTextOnlyModel(chosenModel)) {
    for (const img of body.images.slice(0, 3)) {
      userContent.push({
        type: 'image_url',
        image_url: { url: img.dataUrl }
      });
    }
  }

  const openRouterTools = buildOpenRouterDeferredTools(activeTools);

  const { data, modelUsed } = await callOpenRouterWithRetry(
    activeKey,
    chosenModel,
    systemPrompt,
    userContent,
    openRouterTools
  );

  costBox.usd += Number(data.usage?.cost) || 0;
  const rawContent = data.choices?.[0]?.message?.content || '{"questions":[]}';
  const parsed = safeParseQuestionsJson(rawContent);
  // Enforce the requested types before anything downstream sees them: a model asked for MCQ-only
  // regularly still emits fill-in-the-blank (`numerical`) items, which the student never wanted.
  const typeFilter = enforceRequestedTypes(
    (Array.isArray(parsed.questions) ? parsed.questions : []).filter(
      (q) => q && typeof q === 'object' && typeof q.questionText === 'string' && q.questionText.trim()
    ),
    selectedTypes
  );
  const usableQuestions = typeFilter.kept;
  const droppedForType = typeFilter.dropped.length;

  if (usableQuestions.length === 0) {
    // Empty chunk fallback: synthesize directly from course title rather than throwing a fatal error
    try {
      const fallbackPrompt = `You are an examination compiler. Generate ${Math.min(requestedCount, 6)} standard examination questions for: "${body.subjectTitle || 'Course Principles'}".
Every question object MUST have:
- "questionText": string
- "type": "mcq_single"
- "topic": string
- "difficulty": "exam_level"
- "options": array of 4 plain strings (NEVER objects!)
- "correctAnswer": exact string matching one of the 4 options
- "steps": array of 3 objects { "title": string, "formula": string, "explanation": string }
Output STRICT JSON: {"questions": [...]}.`;
      const fallbackResult = await callOpenRouterWithRetry(
        activeKey,
        chosenModel,
        fallbackPrompt,
        [{ type: 'text', text: `Generate ${Math.min(requestedCount, 6)} questions for subject: ${body.subjectTitle || 'General Principles'}` }]
      );
      costBox.usd += Number(fallbackResult.data.usage?.cost) || 0;
      const fallbackRaw = fallbackResult.data.choices?.[0]?.message?.content || '{"questions":[]}';
      const fallbackParsed = safeParseQuestionsJson(fallbackRaw);
      const fallbackUsable = enforceRequestedTypes(
        (Array.isArray(fallbackParsed.questions) ? fallbackParsed.questions : []).filter(
          (q) => q && typeof q === 'object' && typeof q.questionText === 'string' && q.questionText.trim()
        ),
        selectedTypes
      ).kept;
      if (fallbackUsable.length > 0) {
        usableQuestions.push(...fallbackUsable);
      }
    } catch {
      // ignore fallback error and evaluate usableQuestions below
    }
  } else if (usableQuestions.length < requestedCount && !chosenModel.endsWith(':free')) {
    // In-batch shortfall top-up: if the model stopped early or truncated before reaching requestedCount,
    // immediately generate the missing questions so the batch returns the exact requested count.
    try {
      // Questions dropped for the wrong type are part of the deficit: the student asked for N
      // items of the requested kinds, so a rejected fill-in-the-blank still needs replacing.
      const missingCount = Math.max(
        requestedCount - usableQuestions.length,
        droppedForType > 0 ? Math.min(droppedForType, requestedCount) : 0
      );
      const existingStems = usableQuestions
        .map((q, i) => `${i + 1}. ${String(q.questionText).slice(0, 110)}`)
        .join('\n');
      const topUpContent: Array<{ type: string; text?: string }> = [
        {
          type: 'text',
          text: `Subject/Context: ${body.subjectTitle || 'Course Material'}\nDifficulty Target: ${body.difficulty}\nRequested Question Count: ${missingCount}\nRequested Question Types: ${selectedTypes.join(', ')}\n\nGenerate EXACTLY ${missingCount} NEW, distinct questions that do NOT repeat these already-generated stems:\n${existingStems}\n\nSource Material Chunk:\n${(effectiveChunkText || '').slice(0, 3500)}`
        }
      ];
      const topUpResult = await callOpenRouterWithRetry(
        activeKey,
        chosenModel,
        systemPrompt,
        topUpContent
      );
      costBox.usd += Number(topUpResult.data.usage?.cost) || 0;
      const topUpRaw = topUpResult.data.choices?.[0]?.message?.content || '{"questions":[]}';
      const topUpParsed = safeParseQuestionsJson(topUpRaw);
      const topUpUsable = enforceRequestedTypes(
        (Array.isArray(topUpParsed.questions) ? topUpParsed.questions : []).filter(
          (q) => q && typeof q === 'object' && typeof q.questionText === 'string' && q.questionText.trim()
        ),
        selectedTypes
      ).kept;
      if (topUpUsable.length > 0) {
        usableQuestions.push(...topUpUsable);
      }
    } catch {
      // If top-up fails, frontend replenishment loop will still top up any remaining deficit
    }
  }

  if (usableQuestions.length === 0) {
    throw new HttpError(502, 'The AI model returned no usable questions. Try again or choose another model.');
  }

  let questions = usableQuestions.slice(0, requestedCount);

  // Delegate multilingual translation to the specialized cost-effective Translation Sub-Agent
  const translationWarnings: Array<{ questionIndex: number; messages: string[] }> = [];
  if (delegateTranslationsToSubAgent) {
    const trRes = await runQuestionTranslationSubAgent({
      ownKey: userKey,
      subAgentModel: translationModel,
      costBox,
      questions,
      targetLanguages: extraLanguages
    });
    questions = trRes.translatedQuestions;
    subAgentModelsUsed.translation = trRes.modelUsed;
    translationWarnings.push(...trRes.translationWarnings);
  }

  const formulaSheet = Array.isArray(parsed.formulaSheet) ? parsed.formulaSheet : [];

  return {
    questions,
    formulaSheet,
    source: userKey ? 'openrouter_byok' : 'openrouter_shared_proxy',
    modelUsed: data.model || modelUsed || chosenModel,
    ...(translationWarnings.length > 0 ? { translationWarnings } : {}),
    ...(Object.keys(subAgentModelsUsed).length > 0 ? { subAgentModelsUsed } : {}),
    costUsd: costBox.usd,
    requested: requestedCount,
    shortfall: Math.max(0, requestedCount - questions.length)
  };
}
