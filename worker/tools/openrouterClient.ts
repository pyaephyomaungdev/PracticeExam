import type { ToolId } from './types';
import {
  isParameterRejection,
  logUpstreamFailure,
  OpenRouterError,
  openRouterError
} from './openrouterJson';
import { isFreeModelId } from './freeModels';

/** Upper bound for a single non-streaming OpenRouter call. */
export const OPENROUTER_TIMEOUT_MS = 120_000;

export const DEFAULT_SUB_AGENT_MODEL = 'deepseek/deepseek-v4.1-flash';

const TEXT_ONLY_MODEL_PATTERNS = [
  'deepseek/',
  'meta-llama/llama-3',
  'qwen/qwen-2.5',
  'mistralai/mistral-'
];

export function isLikelyTextOnlyModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  if (lower.includes('vision') || /(^|[-_/])vl([-_/.]|$)/.test(lower)) return false;
  return TEXT_ONLY_MODEL_PATTERNS.some((prefix) => lower.startsWith(prefix));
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

/**
 * Function tools for the question compiler.
 *
 * Why no `openrouter:tool_search` and no `defer_loading` anymore: this endpoint is Chat
 * Completions, which *rejects* `openrouter:tool_search` with a 400 ("use the deferred_tools
 * protocol instead"), and deferred function tools without a search tool are refused too. The old
 * shape therefore failed every compiler request that had tools enabled, and the retry ladder hid
 * it by silently turning tools off — which is why tool-enabled compiles behaved differently from
 * plain ones. Plain function definitions work on every provider.
 */
export function buildOpenRouterDeferredTools(activeTools: Set<ToolId>): any[] {
  const tools: any[] = [];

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
    tools.push({ type: 'function', function: fnDef });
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
    tools.push({ type: 'function', function: fnDef });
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
    tools.push({ type: 'function', function: fnDef });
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
    tools.push({ type: 'function', function: fnDef });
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
    tools.push({ type: 'function', function: fnDef });
  }

  return tools;
}

/**
 * What a model actually accepted, remembered per isolate.
 *
 * Free-tier accounts allow 50 requests/day, and an uncached negotiation costs up to three of
 * them (strict → relaxed → no-JSON) before the compile even starts. Remembering the working
 * combination means batch 2 onward costs exactly one request. Keyed by model id, not by key,
 * because the capability belongs to the model.
 */
interface NegotiatedContract {
  requireParameters: boolean;
  useResponseFormat: boolean;
  useTools: boolean;
  maxTokens: number;
}

const KNOWN_CONTRACTS = new Map<string, NegotiatedContract>();

/** Exposed for tests: forget what was learned about a model. */
export function resetNegotiatedContracts(model?: string): void {
  if (model === undefined) KNOWN_CONTRACTS.clear();
  else KNOWN_CONTRACTS.delete(model);
}

/**
 * Drops image parts, keeping the text, for a model that cannot accept pixels.
 *
 * Returns a plain string when only text survives, because that is the shape every provider
 * accepts; a one-element content array is rejected by a few strict implementations.
 */
function stripImageParts(
  content: Array<{ type: string; text?: string; image_url?: { url: string } }>
): string | Array<{ type: string; text?: string }> {
  const kept = content
    .filter((part) => part.type !== 'image_url')
    .map((part) => ({ type: part.type, text: part.text }));
  if (kept.length === 1 && kept[0].text !== undefined) return kept[0].text;
  return kept;
}

export async function callOpenRouterWithRetry(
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
  let lastRetryAfter: string | null = null;
  /**
   * How strict the JSON contract is. Free/small models frequently cannot honour
   * `response_format` or `provider.require_parameters`, and OpenRouter then answers 404
   * "No endpoints found that can handle the requested parameters". Relaxing one step at a time
   * keeps compilation working instead of failing outright.
   *
   * Seeded from the previous successful call for this model when there was one, so a 10-batch
   * free-tier compile does not spend its 50 daily requests re-discovering the same thing.
   */
  const known = KNOWN_CONTRACTS.get(model);
  let maxTokens = known?.maxTokens ?? 24576;
  let useTools = known ? known.useTools && Boolean(tools?.length) : Boolean(tools?.length);
  let requireParameters = known?.requireParameters ?? true;
  let useResponseFormat = known?.useResponseFormat ?? true;
  /**
   * Set once a provider rejects the images.
   *
   * `isLikelyTextOnlyModel` is a prefix heuristic and free models are exactly the ones it misses:
   * sending a screenshot to a text-only free endpoint fails the whole batch, and the student has
   * already paid to prepare the image. Dropping the images keeps the compile alive; the text
   * prompt still describes the material, and the caller can surface the OCR warning.
   */
  let dropImages = false;

  for (const candidate of candidateModels) {
    for (let attempt = 0; attempt < 4; attempt++) {
      const requestPayload: Record<string, unknown> = {
        model: candidate,
        messages: [
          { role: 'system', content: systemPrompt },
          {
            role: 'user',
            content: dropImages ? stripImageParts(userContent) : userContent
          }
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

      let response: Response;
      try {
        response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${activeKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://practiceexam.pages.dev',
            'X-Title': 'PracticeExam Platform'
          },
          body: JSON.stringify(requestPayload),
          signal: AbortSignal.timeout(OPENROUTER_TIMEOUT_MS)
        });
      } catch (err) {
        // Network failure or timeout: retry once or twice, then surface a clear message.
        lastStatus = 504;
        lastErrorText = err instanceof Error ? err.message : 'network error';
        lastRetryAfter = null;
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
          continue;
        }
        break;
      }

      if (response.ok) {
        const data = (await response.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          model?: string;
        };
        // Remember the combination that worked so later batches skip the negotiation.
        KNOWN_CONTRACTS.set(model, {
          requireParameters,
          useResponseFormat,
          useTools,
          maxTokens
        });
        return { data, modelUsed: data.model || candidate };
      }

      lastStatus = response.status;
      lastErrorText = await response.text();
      lastRetryAfter = response.headers.get('Retry-After');

      // If a provider rejects the combination of tools and response_format or unsupported tool format,
      // gracefully disable tools on subsequent attempts so compilation always succeeds.
      if (
        useTools &&
        [400, 404, 422].includes(response.status) &&
        (lastErrorText.includes('tool') || lastErrorText.includes('parameter'))
      ) {
        useTools = false;
        continue;
      }

      /**
       * A model that cannot take images says so in its own words ("does not support image input",
       * "invalid content type", `image_url`). Retrying without the pixels beats failing the batch.
       */
      const hasImages = userContent.some((part) => part.type === 'image_url');
      if (
        hasImages &&
        !dropImages &&
        [400, 404, 422].includes(response.status) &&
        /image|vision|multimodal|content.?type/i.test(lastErrorText)
      ) {
        dropImages = true;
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
        /**
         * Free-tier rate limits are per-day as well as per-minute, so a short wait rarely helps.
         *
         * Retrying a 50/day cap three times with 5s and 10s backoff just spends more of the day's
         * budget on failures — OpenRouter counts rejected requests too. One retry covers the
         * per-minute case; anything longer is reported so the student can switch models.
         */
        const backoffMs = isRateLimit ? 5000 : 2000 * (attempt + 1);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
        continue;
      }
      break;
    }
  }

  // The provider's body is only logged: it can carry routing metadata and raw upstream text.
  logUpstreamFailure(model, lastStatus, lastErrorText);

  /**
   * Name the likely cause instead of echoing OpenRouter's routing jargon.
   *
   * The raw text ("No endpoints found that can handle the requested parameters", or a bare 429)
   * reads like a bug in the app. For a free model it almost always means one of two actionable
   * things, and saying which one saves the student from guessing.
   */
  if (isFreeModelId(model)) {
    if (lastStatus === 429) {
      throw new OpenRouterError(
        429,
        `Free model '${model}' hit OpenRouter's free-tier limit (20 requests/minute, 50/day). Wait a minute, or add your own key for higher limits.`,
        429,
        lastRetryAfter
      );
    }
    if (lastStatus === 404 || /no endpoints found/i.test(lastErrorText)) {
      throw new OpenRouterError(
        502,
        `Free model '${model}' has no available provider right now — free variants are withdrawn without notice. Pick another model from the Model menu.`,
        lastStatus
      );
    }
  }

  throw openRouterError(lastStatus, model, lastRetryAfter);
}
