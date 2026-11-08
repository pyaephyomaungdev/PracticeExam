import type {
  AgentRoutingMode,
  GenerateRequest,
  ResearchPastExamsRequest,
  ToolId,
  TranslateQuestionInputItem,
  TranslateQuestionsRequest,
  WebSearchSource
} from './types';
import { isFreeModelId } from './freeModels';

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
  }
}

/* -------------------------------------------------------------------------- */
/* Model allowlist                                                            */
/* -------------------------------------------------------------------------- */

export function parseAllowedModels(
  envValue: string | undefined,
  defaults: readonly string[]
): Set<string> {
  const fromEnv = (envValue || '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  return new Set(fromEnv.length > 0 ? fromEnv : [...defaults]);
}

export function isModelAllowed(model: string, allowed: ReadonlySet<string>): boolean {
  if (allowed.has(model)) return true;
  /**
   * Free endpoints are always allowed on the shared key.
   *
   * The allowlist exists to stop the shared key being spent on expensive models, and a $0 model
   * spends nothing — yet blocking it is exactly what made free models unusable without a personal
   * key. The per-IP hour cap and OpenRouter's own 20/min, 50/day free ceiling still apply, and
   * they are the limits that actually bound a free run.
   */
  return isFreeModelId(model);
}

export function modelNotAllowedMessage(allowed: ReadonlySet<string>): string {
  return `This model needs your own OpenRouter key. Models available with the shared key: ${[...allowed].join(', ')}, or any free model (IDs ending in ":free").`;
}

/* -------------------------------------------------------------------------- */
/* Rate limiting                                                              */
/* -------------------------------------------------------------------------- */

export interface RateLimiterBinding {
  limit(opts: { key: string }): Promise<{ success: boolean }>;
}

export interface RateLimitContext {
  req: { header(name: string): string | undefined };
  env?: { RATE_LIMITER?: RateLimiterBinding } | undefined;
}

export interface RateLimitOptions {
  max: number;
  windowMs: number;
  /**
   * Set to `false` to skip the check (e.g. the caller is using their own API key).
   * Defaults to enforcing the limit.
   */
  shared?: boolean;
}

export interface RateLimitRecord {
  count: number;
  resetAt: number;
}

export const RATE_LIMIT_PURGE_THRESHOLD = 500;

const memoryStore = new Map<string, RateLimitRecord>();

/**
 * Identity used to shard per-IP rate-limit buckets.
 *
 * `CF-Connecting-IP` is set by Cloudflare and cannot be spoofed by the client. Proxy-forwarded
 * headers are client-controlled, so trusting them would let any caller rotate their value and
 * bypass the per-IP limits; on non-Cloudflare mounts every caller therefore shares the 'local'
 * bucket.
 */
export function getClientKey(c: Pick<RateLimitContext, 'req'>): string {
  const cf = c.req.header('CF-Connecting-IP')?.trim().slice(0, 64);
  if (cf) return cf;
  return 'local';
}

/**
 * Pure fixed-window counter. Mutates `store`; returns whether the hit is allowed and,
 * when it is not, how many seconds remain until the window resets.
 */
export function consumeRateLimit(
  store: Map<string, RateLimitRecord>,
  key: string,
  max: number,
  windowMs: number,
  now: number
): { allowed: boolean; retryAfterSec: number } {
  if (store.size > RATE_LIMIT_PURGE_THRESHOLD) {
    for (const [k, rec] of store) {
      if (rec.resetAt <= now) store.delete(k);
    }
  }

  const record = store.get(key);
  if (!record || record.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (record.count >= max) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((record.resetAt - now) / 1000)) };
  }
  record.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function rateLimitMessage(bucket: string, max: number, windowMs: number): string {
  const hours = windowMs / 3600_000;
  const windowLabel =
    hours >= 1
      ? `${hours} hour${hours === 1 ? '' : 's'}`
      : `${Math.round(windowMs / 1000)} seconds`;
  return `Rate limit reached for ${bucket} (${max} requests per ${windowLabel}). Please try again later.`;
}

/**
 * Returns a 429 `Response` when the caller is over the limit, otherwise `null`.
 *
 * Two layers, both enforced when available (plan 016 restored the layering the
 * wrangler.toml comment always described): the Cloudflare rate-limit binding
 * (`RATE_LIMITER`, fixed window configured in wrangler) rejects first, then the
 * per-bucket `max`/`windowMs` caps apply through the in-memory store — which
 * stays per-isolate and best-effort, but without the binding replacing it.
 */
export async function checkRateLimit(
  c: RateLimitContext,
  bucket: string,
  opts: RateLimitOptions,
  message?: string
): Promise<Response | null> {
  if (opts.shared === false) return null;

  const key = `${bucket}:${getClientKey(c)}`;
  const text = message || rateLimitMessage(bucket, opts.max, opts.windowMs);
  let retryAfterSec = Math.max(1, Math.ceil(opts.windowMs / 1000));

  const tooMany = () =>
    new Response(JSON.stringify({ error: text }), {
      status: 429,
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'Retry-After': String(retryAfterSec)
      }
    });

  const limiter = c.env?.RATE_LIMITER;
  if (limiter && typeof limiter.limit === 'function') {
    const { success } = await limiter.limit({ key });
    if (!success) return tooMany();
  }
  const result = consumeRateLimit(memoryStore, key, opts.max, opts.windowMs, Date.now());
  if (!result.allowed) {
    retryAfterSec = result.retryAfterSec;
    return tooMany();
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Origin / CORS                                                              */
/* -------------------------------------------------------------------------- */

export function isOriginAllowed(
  origin: string | undefined,
  requestUrl: string,
  allowedOriginsEnv?: string
): boolean {
  if (!origin) return true;
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }
  let requestHost = '';
  try {
    requestHost = new URL(requestUrl).host;
  } catch {
    // ignore: fall through to other checks
  }
  if (requestHost && originUrl.host === requestHost) return true;
  if (
    originUrl.hostname === 'localhost' ||
    originUrl.hostname === '127.0.0.1' ||
    originUrl.hostname.endsWith('.local') ||
    /^(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})$/.test(
      originUrl.hostname
    )
  ) {
    return true;
  }
  const extra = (allowedOriginsEnv || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return extra.includes(origin.replace(/\/+$/, ''));
}

/* -------------------------------------------------------------------------- */
/* Request body reading                                                       */
/* -------------------------------------------------------------------------- */

export const MAX_GENERATE_BODY_BYTES = 20 * 1024 * 1024;
export const MAX_SMALL_BODY_BYTES = 256 * 1024;
/**
 * Study Chat bodies carry pasted images, so the small-body cap does not fit.
 *
 * Sized to the image budget in `studyChat.LIMITS` (8 MB decoded) plus base64 overhead (~33%) and
 * the text of any attached files, with headroom: base64 of 8 MB is ~11 MB, and a worksheet's
 * extracted text is small, so 16 MB leaves room without allowing a photo album.
 */
export const MAX_CHAT_BODY_BYTES = 16 * 1024 * 1024;

export async function readJsonBody<T>(
  c: { req: { header(name: string): string | undefined; text(): Promise<string> } },
  maxBytes: number
): Promise<T> {
  const declared = Number(c.req.header('Content-Length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new HttpError(413, 'Request body is too large.');
  }
  const raw = await c.req.text();
  // String length is a lower bound of the byte length, so this only catches clearly oversize bodies
  // when Content-Length was missing (chunked uploads).
  if (raw.length > maxBytes) {
    throw new HttpError(413, 'Request body is too large.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Request body must be valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  return parsed as T;
}

/* -------------------------------------------------------------------------- */
/* Input sanitizers                                                           */
/* -------------------------------------------------------------------------- */

export const LIMITS = {
  chunkText: 60_000,
  subjectTitle: 200,
  pastExamDigest: 8000,
  maxLanguages: 20,
  languageName: 60,
  maxPastExamSources: 12,
  sourceTitle: 200,
  sourceUrl: 500,
  sourceSnippet: 600,
  maxImagesUsed: 3,
  imageDataUrl: 6_000_000,
  imageName: 200,
  modelId: 120,
  researchSampleText: 4000,
  researchQuery: 300,
  researchSubjectCode: 60
} as const;

const QUESTION_TYPES = [
  'mcq_single',
  'mcq_multi',
  'true_false',
  'numerical',
  'parametric',
  'fill_blank',
  'matching',
  'short_answer'
];
const DIFFICULTIES = ['mixed', 'foundation', 'exam_level', 'challenging'] as const;
const OUTPUT_LANGUAGES = ['en', 'my', 'bilingual'] as const;
const TOOL_IDS: ToolId[] = [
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
  'anki_deck_exporter',
  'memory_mnemonic',
  'exam_strategy'
];
const LANGUAGE_CODE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const IMAGE_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,/;

function optionalString(
  value: unknown,
  field: string,
  maxLen: number,
  oversizeStatus = 413
): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new HttpError(400, `"${field}" must be a string.`);
  if (value.length > maxLen) {
    throw new HttpError(oversizeStatus, `"${field}" is too long (max ${maxLen} characters).`);
  }
  return value;
}

function sanitizeSources(value: unknown): WebSearchSource[] {
  if (!Array.isArray(value)) return [];
  const out: WebSearchSource[] = [];
  for (const item of value.slice(0, LIMITS.maxPastExamSources)) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    if (typeof s.title !== 'string' || typeof s.url !== 'string') continue;
    if (!/^https?:\/\//i.test(s.url)) continue;
    const entry: WebSearchSource = {
      title: s.title.slice(0, LIMITS.sourceTitle),
      url: s.url.slice(0, LIMITS.sourceUrl)
    };
    if (typeof s.snippet === 'string' && s.snippet)
      entry.snippet = s.snippet.slice(0, LIMITS.sourceSnippet);
    out.push(entry);
  }
  return out;
}

function sanitizeLanguages(value: unknown): Array<{ code: string; name: string }> {
  if (!Array.isArray(value)) return [];
  const out: Array<{ code: string; name: string }> = [];
  for (const item of value.slice(0, LIMITS.maxLanguages)) {
    if (!item || typeof item !== 'object') continue;
    const l = item as Record<string, unknown>;
    if (typeof l.code !== 'string' || typeof l.name !== 'string') continue;
    const name = l.name.trim();
    if (!LANGUAGE_CODE_RE.test(l.code) || !name || name.length > LIMITS.languageName) continue;
    out.push({ code: l.code, name });
  }
  return out;
}

function sanitizeImages(value: unknown): Array<{ name: string; dataUrl: string }> {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new HttpError(400, '"images" must be an array.');
  const out: Array<{ name: string; dataUrl: string }> = [];
  for (const item of value.slice(0, LIMITS.maxImagesUsed)) {
    const img = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
    const dataUrl = img.dataUrl;
    if (typeof dataUrl !== 'string' || !IMAGE_DATA_URL_RE.test(dataUrl)) {
      throw new HttpError(400, 'Images must be base64 data URLs (png, jpeg, webp or gif).');
    }
    if (dataUrl.length > LIMITS.imageDataUrl) {
      throw new HttpError(413, 'An attached image is too large. Use an image under about 4 MB.');
    }
    out.push({
      name: typeof img.name === 'string' ? img.name.slice(0, LIMITS.imageName) : 'image',
      dataUrl
    });
  }
  return out;
}

export function sanitizeModelId(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > LIMITS.modelId ? '' : trimmed;
}

export function sanitizeGenerateRequest(raw: unknown): GenerateRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  const b = raw as Record<string, unknown>;

  const chunkText = optionalString(b.chunkText, 'chunkText', LIMITS.chunkText);
  const subjectTitle = optionalString(b.subjectTitle, 'subjectTitle', LIMITS.subjectTitle);
  const pastExamDigest = optionalString(b.pastExamDigest, 'pastExamDigest', LIMITS.pastExamDigest);

  const questionTypes = Array.isArray(b.questionTypes)
    ? Array.from(
        new Set(
          b.questionTypes.filter(
            (t): t is string => typeof t === 'string' && QUESTION_TYPES.includes(t)
          )
        )
      )
    : [];

  const rawCount = Number(b.count);
  const count = Number.isFinite(rawCount) ? Math.min(35, Math.max(1, Math.floor(rawCount))) : 25;

  let difficulty: GenerateRequest['difficulty'] = 'mixed';
  if (b.difficulty !== undefined && b.difficulty !== null) {
    if (!DIFFICULTIES.includes(b.difficulty as (typeof DIFFICULTIES)[number])) {
      throw new HttpError(
        400,
        '"difficulty" must be one of mixed, foundation, exam_level, challenging.'
      );
    }
    difficulty = b.difficulty as GenerateRequest['difficulty'];
  }

  let outputLanguage: GenerateRequest['outputLanguage'] = 'en';
  if (b.outputLanguage !== undefined && b.outputLanguage !== null) {
    if (!OUTPUT_LANGUAGES.includes(b.outputLanguage as (typeof OUTPUT_LANGUAGES)[number])) {
      throw new HttpError(400, '"outputLanguage" must be one of en, my, bilingual.');
    }
    outputLanguage = b.outputLanguage as GenerateRequest['outputLanguage'];
  }

  const rawBlend = Number(b.pastExamBlendRatio);
  const pastExamBlendRatio = Number.isFinite(rawBlend)
    ? Math.min(100, Math.max(0, rawBlend))
    : undefined;

  const enabledTools = Array.isArray(b.enabledTools)
    ? Array.from(new Set(b.enabledTools.filter((t): t is ToolId => TOOL_IDS.includes(t as ToolId))))
    : undefined;

  const agentRoutingMode: AgentRoutingMode | undefined =
    b.agentRoutingMode === 'multi_agent' || b.agentRoutingMode === 'single_model'
      ? b.agentRoutingMode
      : undefined;
  const rawSubModels = (
    b.subAgentModels && typeof b.subAgentModels === 'object' ? b.subAgentModels : {}
  ) as Record<string, unknown>;
  const subAgentModels = {
    translation: sanitizeModelId(rawSubModels.translation) || undefined,
    vision: sanitizeModelId(rawSubModels.vision) || undefined,
    research: sanitizeModelId(rawSubModels.research) || undefined
  };
  const hasSubModels = Object.values(subAgentModels).some(Boolean);

  return {
    chunkText,
    images: sanitizeImages(b.images),
    questionTypes,
    count,
    difficulty,
    outputLanguage,
    languages: sanitizeLanguages(b.languages),
    subjectTitle,
    model: sanitizeModelId(b.model) || undefined,
    ...(agentRoutingMode ? { agentRoutingMode } : {}),
    ...(hasSubModels ? { subAgentModels } : {}),
    enableWebSearch: b.enableWebSearch === true,
    pastExamBlendRatio,
    pastExamDigest,
    pastExamSources: sanitizeSources(b.pastExamSources),
    enabledTools
  };
}

export function sanitizeTranslateRequest(raw: unknown): TranslateQuestionsRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  const b = raw as Record<string, unknown>;
  const targetLanguageCode = optionalString(b.targetLanguageCode, 'targetLanguageCode', 16) || 'my';
  const targetLanguageName =
    optionalString(b.targetLanguageName, 'targetLanguageName', 60) || 'Burmese';
  const rawItems = Array.isArray(b.items) ? b.items.slice(0, 20) : [];
  const items: TranslateQuestionInputItem[] = [];

  for (const rawItem of rawItems) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const it = rawItem as Record<string, unknown>;
    const id = optionalString(it.id, 'id', 120);
    const questionText = optionalString(it.questionText, 'questionText', 4000);
    if (!id || !questionText) continue;
    const options = Array.isArray(it.options)
      ? it.options
          .filter((o): o is string => typeof o === 'string')
          .slice(0, 8)
          .map((o) => o.slice(0, 600))
      : undefined;
    const steps = Array.isArray(it.steps)
      ? it.steps.slice(0, 10).map((s: any, idx: number) => ({
          title: typeof s?.title === 'string' ? s.title.slice(0, 250) : `Step ${idx + 1}`,
          explanation: typeof s?.explanation === 'string' ? s.explanation.slice(0, 2000) : ''
        }))
      : undefined;
    items.push({
      id,
      questionText,
      options,
      steps,
      answerRemark: typeof it.answerRemark === 'string' ? it.answerRemark.slice(0, 500) : undefined
    });
  }

  return {
    items,
    targetLanguageCode,
    targetLanguageName,
    model: sanitizeModelId(b.model) || undefined
  };
}

export function sanitizeResearchRequest(raw: unknown): ResearchPastExamsRequest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  const b = raw as Record<string, unknown>;
  return {
    subjectCode: optionalString(b.subjectCode, 'subjectCode', LIMITS.researchSubjectCode),
    subjectTitle: optionalString(b.subjectTitle, 'subjectTitle', LIMITS.subjectTitle),
    sampleText: optionalString(b.sampleText, 'sampleText', LIMITS.researchSampleText),
    customSearchQuery: optionalString(
      b.customSearchQuery,
      'customSearchQuery',
      LIMITS.researchQuery
    ),
    model: sanitizeModelId(b.model) || undefined,
    agentRoutingMode:
      b.agentRoutingMode === 'multi_agent' || b.agentRoutingMode === 'single_model'
        ? b.agentRoutingMode
        : undefined
  };
}

/* -------------------------------------------------------------------------- */
/* SSRF guard                                                                 */
/* -------------------------------------------------------------------------- */

const BLOCKED_HOST_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.lan',
  '.home.arpa',
  '.corp',
  '.intranet'
];

function parseIPv4(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  return octets.every((o) => o >= 0 && o <= 255) ? octets : null;
}

function isBlockedIPv4(o: number[]): boolean {
  const [a, b, c] = o;
  return (
    a === 0 ||
    a === 10 ||
    (a === 100 && b >= 64 && b <= 127) ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** Parses an IPv6 literal (without brackets) into eight 16-bit groups. */
function parseIPv6(host: string): number[] | null {
  let text = host;
  const zone = text.indexOf('%');
  if (zone !== -1) text = text.slice(0, zone);

  // Embedded dotted IPv4 tail, e.g. ::ffff:127.0.0.1
  const lastColon = text.lastIndexOf(':');
  if (lastColon !== -1 && text.includes('.', lastColon)) {
    const v4 = parseIPv4(text.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    text = `${text.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parseGroups = (part: string): number[] | null => {
    if (part === '') return [];
    const groups: number[] = [];
    for (const g of part.split(':')) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null;
      groups.push(parseInt(g, 16));
    }
    return groups;
  };
  const head = parseGroups(halves[0]);
  const tail = halves.length === 2 ? parseGroups(halves[1]) : [];
  if (!head || !tail) return null;

  if (halves.length === 1) return head.length === 8 ? head : null;
  const missing = 8 - head.length - tail.length;
  if (missing < 1) return null;
  return [...head, ...new Array<number>(missing).fill(0), ...tail];
}

function isBlockedIPv6(g: number[]): boolean {
  const allZeroUntil = (n: number) => g.slice(0, n).every((x) => x === 0);
  const embeddedV4 = (hi: number, lo: number) => [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff];

  if (allZeroUntil(7) && (g[7] === 0 || g[7] === 1)) return true; // :: and ::1
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8
  if (allZeroUntil(5) && g[5] === 0xffff) return isBlockedIPv4(embeddedV4(g[6], g[7])); // ::ffff:a.b.c.d
  if (allZeroUntil(6)) return isBlockedIPv4(embeddedV4(g[6], g[7])); // deprecated ::a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) {
    return isBlockedIPv4(embeddedV4(g[6], g[7])); // 64:ff9b::/96 NAT64
  }
  if (g[0] === 0x2002) return isBlockedIPv4(embeddedV4(g[1], g[2])); // 6to4
  return false;
}

export function assertPublicHttpUrl(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new HttpError(400, 'Only HTTP and HTTPS educational URLs are supported.');
  }
  if (url.username || url.password) {
    throw new HttpError(400, 'URLs with embedded credentials are not allowed.');
  }
  if (url.port !== '' && url.port !== '80' && url.port !== '443') {
    throw new HttpError(400, 'Only the default web ports (80 and 443) are allowed.');
  }

  const rawHost = url.hostname.toLowerCase();
  const blocked = (): never => {
    throw new HttpError(
      400,
      'This URL points to a private or internal address and cannot be read.'
    );
  };

  if (rawHost.startsWith('[') && rawHost.endsWith(']')) {
    const groups = parseIPv6(rawHost.slice(1, -1));
    if (!groups || isBlockedIPv6(groups)) blocked();
    return;
  }

  const host = rawHost.replace(/\.+$/, '');
  if (!host) throw new HttpError(400, 'Please enter a valid http:// or https:// webpage URL.');

  const v4 = parseIPv4(host);
  if (v4) {
    if (isBlockedIPv4(v4)) blocked();
    return;
  }

  if (
    host === 'localhost' ||
    BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix) || host === suffix.slice(1))
  ) {
    blocked();
  }
  if (!host.includes('.')) blocked();
}

/* -------------------------------------------------------------------------- */
/* Content-Security-Policy reports                                            */
/* -------------------------------------------------------------------------- */

/** A browser batch of violation reports is small; anything larger is not a real report. */
export const MAX_CSP_REPORT_BYTES = 16 * 1024;
const MAX_CSP_REPORTS_PER_REQUEST = 10;

export interface CspViolationSummary {
  /** The directive that would block, e.g. `script-src-elem`. */
  directive: string;
  /** The blocked origin, or a keyword such as `inline`, `eval`, `data` or `blob`. */
  blocked: string;
  /** Path of the page that hit it, without query or fragment. */
  page: string;
  /** `report` while the policy is Report-Only, `enforce` once it is enforced. */
  disposition: string;
}

const CSP_KEYWORDS =
  /^(inline|eval|wasm-eval|self|data|blob|trusted-types-policy|trusted-types-sink)$/i;

/** The origin or keyword of a blocked resource, never its full URL (paths can hold room codes). */
function cspBlockedOrigin(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return 'unknown';
  if (CSP_KEYWORDS.test(raw)) return raw.toLowerCase();
  try {
    const url = new URL(raw);
    if (url.origin === 'null') return url.protocol.replace(/:$/, '');
    return url.origin;
  } catch {
    return raw.slice(0, 40).replace(/[^\w:.-]/g, '');
  }
}

function cspPagePath(value: unknown): string {
  try {
    return new URL(String(value)).pathname.slice(0, 120) || '/';
  } catch {
    return 'unknown';
  }
}

function cspText(value: unknown, fallback: string, max: number): string {
  const text = typeof value === 'string' && value.trim() ? value.trim() : fallback;
  return text.split(/\s+/)[0].slice(0, max);
}

/**
 * Reads a CSP violation report body in either format browsers send: the legacy
 * `application/csp-report` object (`{"csp-report": {...}}`, from `report-uri`) or the Reporting
 * API's `application/reports+json` array (from `report-to`). Returns at most 10 compact
 * summaries. The script sample, full URLs and query strings are never kept.
 */
export function parseCspReports(raw: string): CspViolationSummary[] {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  const summaries: CspViolationSummary[] = [];
  const add = (body: unknown, legacy: boolean) => {
    if (!body || typeof body !== 'object' || summaries.length >= MAX_CSP_REPORTS_PER_REQUEST) {
      return;
    }
    const b = body as Record<string, unknown>;
    summaries.push({
      directive: legacy
        ? cspText(b['effective-directive'] ?? b['violated-directive'], 'unknown', 40)
        : cspText(b.effectiveDirective, 'unknown', 40),
      blocked: cspBlockedOrigin(legacy ? b['blocked-uri'] : b.blockedURL),
      page: cspPagePath(legacy ? b['document-uri'] : b.documentURL),
      disposition: cspText(b.disposition, 'report', 12)
    });
  };
  if (Array.isArray(data)) {
    for (const report of data) {
      if (
        report &&
        typeof report === 'object' &&
        (report as { type?: unknown }).type === 'csp-violation'
      ) {
        add((report as { body?: unknown }).body, false);
      }
    }
  } else if (data && typeof data === 'object' && 'csp-report' in data) {
    add((data as Record<string, unknown>)['csp-report'], true);
  }
  return summaries;
}
