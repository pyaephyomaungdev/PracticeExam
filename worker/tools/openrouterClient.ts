import type { ToolId } from './types';
import { isParameterRejection } from './openrouterJson';

/** Upper bound for a single non-streaming OpenRouter call. */
export const OPENROUTER_TIMEOUT_MS = 120_000;

export const DEFAULT_SUB_AGENT_MODEL = 'google/gemini-2.5-flash-lite';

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
        return { data, modelUsed: data.model || candidate };
      }

      lastStatus = response.status;
      lastErrorText = await response.text();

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
