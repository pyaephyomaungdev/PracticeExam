export function extractWorkerCleanString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (trimmed === '[object Object]' || trimmed.toLowerCase() === 'alternative option') return '';
    return trimmed;
  }
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  if (typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    for (const k of [
      'text',
      'value',
      'option',
      'choice',
      'statement',
      'content',
      'answer',
      'latex',
      'math',
      'title',
      'label'
    ]) {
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
  const recoveredFormulaSheet: any[] = [];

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
            } catch {}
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
