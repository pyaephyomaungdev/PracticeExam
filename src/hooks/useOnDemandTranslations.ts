import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction
} from 'react';
import {
  db,
  getDecryptedOpenRouterApiKey,
  type ExamSessionRecord,
  type InstantiatedExamItem,
  type QuestionRecord
} from '../db/database';
import { MYANMAR_RE } from '../lib/lang';
import { normalizeSolutionSteps } from '../lib/parametricEngine';
import { languageInfo } from '../lib/languages';
import { safeFetchJson } from '../lib/utils';
import { addBankCost } from '../lib/bankStats';
import type { DisplayLang } from '../lib/lang';

/**
 * DEBT-07 slice — the on-demand Translation Sub-Agent, extracted from ExamSessionView.
 *
 * Scope: for banks compiled before translations were stored, this hook watches the question the
 * student is currently on and batches untranslated neighbours (up to 4 from `currentIndex`) into a
 * single `/api/translate-questions` request, then merges the result into session `items` and
 * persists it into `db.questions` in one transactional bulk pass. Cost is accumulated into the
 * bank's actualCostUsd via `addBankCost`. It owns the in-flight ref guard (drives the
 * "Translating… uses your OpenRouter key" line), the attempted-ids ref (retry semantics:
 * definitive 4xx rejections are never retried, transient failures are) and the one-line failure
 * notice.
 *
 * Practice sessions only. A timed paper never calls AI (DESIGN.md: no OpenRouter during an exam;
 * PRODUCT.md: real costs are shown before they are incurred), so for a question missing the
 * chosen language the hook returns `unavailableNotice` instead and the question shows in English.
 */
interface UseOnDemandTranslationsParams {
  /** Reads `session.mode` (timed papers never translate) and `session.bankId` (cost). */
  session: ExamSessionRecord;
  items: InstantiatedExamItem[];
  setItems: Dispatch<SetStateAction<InstantiatedExamItem[]>>;
  displayLang: DisplayLang;
  currentIndex: number;
  /** Languages advertised by the paper's LangToggle; picks the fallback target for 'both'. */
  translationLangs: string[];
}

/** Language name for student-facing sentences ("Myanmar", not the API's "Burmese (…)"). */
function languageName(code: string): string {
  if (code === 'my') return 'Myanmar';
  return languageInfo(code)?.name || code.toUpperCase();
}

/**
 * Runs the on-demand translation effect and reports its UI state.
 *
 * Returns `isTranslatingOnDemand` (any request in flight), `notice` (one-line transient failure
 * message) and `unavailableNotice` (timed papers: the open question has no stored translation
 * in the chosen language, so it shows in English).
 */
export function useOnDemandTranslations({
  session,
  items,
  setItems,
  displayLang,
  currentIndex,
  translationLangs
}: UseOnDemandTranslationsParams): {
  isTranslatingOnDemand: boolean;
  notice: string | null;
  unavailableNotice: string | null;
} {
  const [isTranslatingOnDemand, setIsTranslatingOnDemand] = useState(false);
  /** One-line transient failure notice shown with the "Translating…" line. */
  const [translationNotice, setTranslationNotice] = useState<string | null>(null);
  // Only untimed practice may spend the student's key mid-session; a timed paper never does.
  const aiAllowed = session.mode === 'practice';
  // Failure notices self-clear after 6s like the other transient notices (flashcard 4s,
  // BankView auto-fix 5s) — a stuck failure chip read as a permanent outage
  // (quality-round-7 #18). Success paths clear it immediately below.
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showTranslationNotice = useCallback((message: string) => {
    setTranslationNotice(message);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setTranslationNotice(null), 6000);
  }, []);
  const attemptedTranslationIdsRef = useRef<Set<string>>(new Set());
  /** Number of on-demand translation requests currently running across effect instances. */
  const translationInFlightRef = useRef(0);

  // On-demand Translation Sub-Agent for existing banks that were compiled before translations were stored
  useEffect(() => {
    if (!aiAllowed) return;
    if (!displayLang || displayLang === 'en') return;
    const targetCode = displayLang === 'both' ? translationLangs[0] || 'my' : displayLang;
    const curr = items[currentIndex];
    if (!curr) return;

    const alreadyHasTr = Boolean(curr.renderedTranslations?.[targetCode]?.questionText);
    // Shared detector (lang.ts) — the inline range dropped the Mon/Shan extension block
    // (U+AA60-AA7F), so those stems were 'already Myanmar' to the exam picker but queued for
    // a needless paid translation here.
    const hasMyanmarInStem = MYANMAR_RE.test(curr.renderedQuestionText || '');
    const attemptKey = `${curr.questionId}:${targetCode}`;
    if (
      alreadyHasTr ||
      (targetCode === 'my' && hasMyanmarInStem) ||
      attemptedTranslationIdsRef.current.has(attemptKey)
    ) {
      return;
    }

    // Collect up to 4 items starting from currentIndex that lack this translation
    const batchToTranslate = items.slice(currentIndex, currentIndex + 4).filter((it) => {
      const key = `${it.questionId}:${targetCode}`;
      return (
        !it.renderedTranslations?.[targetCode]?.questionText &&
        !attemptedTranslationIdsRef.current.has(key)
      );
    });

    if (batchToTranslate.length === 0) return;

    let cancelled = false;
    translationInFlightRef.current += 1;
    setIsTranslatingOnDemand(true);
    setTranslationNotice(null);

    (async () => {
      try {
        const apiKey = await getDecryptedOpenRouterApiKey();
        if (!apiKey) {
          // Visible, not console-only: without it a student who switched language saw
          // untranslated text and no explanation. Covers a missing and an unreadable key.
          if (!cancelled) {
            showTranslationNotice(
              'Translation needs a working OpenRouter key. Add or re-enter it in Settings.'
            );
          }
          return;
        }
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-OpenRouter-Key': apiKey
        };

        const langName = languageInfo(targetCode)?.name || 'Burmese';
        // Record the exact option array sent per item: the response options come back in that
        // order, and the session displays a different (shuffled) order that the labels must be
        // re-mapped onto.
        const originalOptionsById = new Map<string, string[]>();
        const { ok, status, data } = await safeFetchJson<{
          translationsById?: Record<string, any>;
          costUsd?: number;
          modelUsed?: string;
        }>('/api/translate-questions', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            targetLanguageCode: targetCode,
            targetLanguageName: langName,
            // The persisted translation contract (QuestionTranslation.options) is "same
            // length/order as QuestionRecord.options" and every read side maps persisted
            // options positionally against the original list, so we must translate the
            // unshuffled bank options — never the per-attempt shuffle.
            items: await Promise.all(
              batchToTranslate.map(async (it) => {
                const q = await db.questions.get(it.questionId);
                const sentOptions =
                  q?.options && q.options.length === it.shuffledOptions.length
                    ? q.options
                    : it.shuffledOptions;
                originalOptionsById.set(it.questionId, sentOptions);
                return {
                  id: it.questionId,
                  questionText: it.renderedQuestionText,
                  options: sentOptions,
                  steps: normalizeSolutionSteps(it.renderedSteps).map((s) => ({
                    title: s.title,
                    explanation: s.explanation
                  })),
                  answerRemark: it.answerRemark
                };
              })
            )
          })
        });

        if (cancelled) return;
        if (!ok) {
          if (status >= 400 && status < 500) {
            // Definitive rejection (bad key, malformed request): retrying won't help, so treat
            // these items as attempted for the rest of the session.
            batchToTranslate.forEach((it) =>
              attemptedTranslationIdsRef.current.add(`${it.questionId}:${targetCode}`)
            );
          } else {
            // Network failure or server-side error: leave the items unmarked (the effect
            // retries) and surface the failure instead of silently swallowing it.
            showTranslationNotice("Translation isn't available right now. It will try again.");
          }
          return;
        }
        if (!data?.translationsById) return;
        const trMap = data.translationsById;
        // Mark attempted only once the request definitively succeeded — and only the ids the
        // server actually translated.
        Object.keys(trMap).forEach((qId) =>
          attemptedTranslationIdsRef.current.add(`${qId}:${targetCode}`)
        );

        setItems((prev) =>
          prev.map((it) => {
            const tr = trMap[it.questionId];
            if (!tr) return it;
            // The response options are in the question's ORIGINAL order (that is what we sent),
            // but this session displays the shuffled order. Key the labels by option text —
            // mapping positionally against the shuffle used to misattach them.
            const optionLabels: Record<string, string> = {};
            const sentOptions = originalOptionsById.get(it.questionId);
            if (Array.isArray(tr.options) && sentOptions) {
              const byOriginalText = new Map<string, string>();
              sentOptions.forEach((opt, i) => {
                if (tr.options[i]) byOriginalText.set(opt, String(tr.options[i]));
              });
              it.shuffledOptions.forEach((opt) => {
                const label = byOriginalText.get(opt);
                if (label) optionLabels[opt] = label;
              });
            }
            const renderedSteps = Array.isArray(tr.steps)
              ? normalizeSolutionSteps(it.renderedSteps).map((enStep, i) => ({
                  title: tr.steps[i]?.title || enStep.title,
                  formula: enStep.formula,
                  explanation: tr.steps[i]?.explanation || enStep.explanation
                }))
              : undefined;

            return {
              ...it,
              renderedTranslations: {
                ...(it.renderedTranslations || {}),
                [targetCode]: {
                  questionText: tr.questionText || it.renderedQuestionText,
                  steps: renderedSteps,
                  answerRemark: tr.answerRemark || it.answerRemark,
                  optionLabels: Object.keys(optionLabels).length > 0 ? optionLabels : undefined
                }
              }
            };
          })
        );

        // Persist the generated translations in one transactional bulk pass
        // (was a sequential get+put per question — 2 round-trips each).
        await db.transaction('rw', db.questions, async () => {
          const qIds = Object.keys(trMap);
          const existing = await db.questions.bulkGet(qIds);
          const updates: QuestionRecord[] = [];
          existing.forEach((q, i) => {
            if (!q) return;
            const tr = trMap[qIds[i]];
            updates.push({
              ...q,
              translations: {
                ...(q.translations ?? {}),
                [targetCode]: tr
              }
            });
          });
          if (updates.length > 0) await db.questions.bulkPut(updates);
        });

        // Accumulate on-demand translation cost into the bank's actualCostUsd
        if (typeof data.costUsd === 'number' && data.costUsd > 0 && session.bankId) {
          await addBankCost(session.bankId, data.costUsd);
        }
      } catch {
        // Transient failure: leave the items unmarked (retryable) and surface it.
        showTranslationNotice("Translation isn't available right now. It will try again.");
      } finally {
        translationInFlightRef.current = Math.max(0, translationInFlightRef.current - 1);
        if (translationInFlightRef.current === 0) setIsTranslatingOnDemand(false);
      }
    })();

    return () => {
      cancelled = true;
    };
    // Deps deliberately narrow: `translationLangs` is a fresh array every render (pure function
    // of `items`, already a dep) so adding it would re-run the effect on every render, and
    // `session.bankId` / `session.mode` never change for the mounted session.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- narrow by design, see note above
  }, [displayLang, currentIndex, items]);

  // Timed papers: say plainly why the open question is in English instead of translating it.
  let unavailableNotice: string | null = null;
  const curr = items[currentIndex];
  if (!aiAllowed && curr && displayLang && displayLang !== 'en') {
    const targetCode = displayLang === 'both' ? translationLangs[0] || 'my' : displayLang;
    const hasTranslation = Boolean(curr.renderedTranslations?.[targetCode]?.questionText);
    // Legacy bilingual stems already carry Myanmar; the client-side picker shows it.
    const alreadyMyanmar = targetCode === 'my' && MYANMAR_RE.test(curr.renderedQuestionText || '');
    if (!hasTranslation && !alreadyMyanmar) {
      const name = languageName(targetCode);
      unavailableNotice = `No ${name} version of this question yet, so it shows in English. Practice sessions can translate it using your OpenRouter key.`;
    }
  }

  return { isTranslatingOnDemand, notice: translationNotice, unavailableNotice };
}
