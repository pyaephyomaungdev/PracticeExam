import type { TranslateQuestionsRequest } from './types';
import { HttpError } from './guards';
import {
  DEFAULT_SUB_AGENT_MODEL,
  callOpenRouterWithRetry,
  normalizeOpenRouterModelId
} from './openrouterClient';
import { extractWorkerCleanString } from './questionNormalizer';
import { mergeValidatedTranslations } from './translationQuality';

/**
 * Sub-agents never use the shared OpenRouter key. `ownKey` must be the user's own key;
 * when it is missing the sub-agent is skipped.
 */
export async function runVisionOcrSubAgent(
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
      raw
        .replace(/^```json\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim()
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
    options: Array.isArray(q.options)
      ? q.options.map((o: unknown) => extractWorkerCleanString(o))
      : [],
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
    const { data, modelUsed } = await callOpenRouterWithRetry(ownKey, subModel, sysPrompt, [
      { type: 'text', text: JSON.stringify({ items: compactItems }) }
    ]);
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
      if (
        typeof item?.idx === 'number' &&
        item.translations &&
        typeof item.translations === 'object'
      ) {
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
  const { translatedQuestions, modelUsed, translationWarnings } =
    await runQuestionTranslationSubAgent({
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
