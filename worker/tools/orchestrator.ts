import type { GenerateRequest, ToolId } from './types';

const MODEL_ALIASES: Record<string, string> = {
  'google/gemini-2.5-flash-preview': 'google/gemini-2.5-flash',
  'google/gemini-2.5-flash': 'google/gemini-2.5-flash',
  'google/gemini-2.5-pro-preview-06-05': 'google/gemini-2.5-pro-preview',
  'google/gemini-2.0-flash': 'google/gemini-2.0-flash-001',
  'google/gemini-flash': 'google/gemini-2.0-flash-001',
  'deepseek-r1': 'deepseek/deepseek-r1',
  'deepseek-v3': 'deepseek/deepseek-chat',
  'gpt-4o': 'openai/gpt-4o',
  'gpt-4o-mini': 'openai/gpt-4o-mini'
};

export function normalizeOpenRouterModelId(modelId: string): string {
  if (!modelId) return 'google/gemini-2.0-flash-001';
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
  'formula_cheat_sheet'
];

export function resolveActiveTools(body: GenerateRequest): Set<ToolId> {
  if (Array.isArray(body.enabledTools) && body.enabledTools.length > 0) {
    return new Set(body.enabledTools);
  }
  return new Set(DEFAULT_ENABLED_TOOLS);
}

export function buildDefaultEli5Spec(
  topic: string,
  keyTerm: string,
  outputLanguage: 'en' | 'my' | 'bilingual',
  isParametric: boolean
) {
  const isMyOrBi = outputLanguage === 'my' || outputLanguage === 'bilingual';
  return {
    analogyTitle: isMyOrBi
      ? 'လက်တွေ့ဘဝ ဥပမာဖြင့် သဘောတရား ရှင်းလင်းချက်'
      : 'Real-World Concept Intuition',
    analogyBody: isMyOrBi
      ? `${topic} ကို လက်တွေ့ဘဝက ရေတိုင်ကီ သို့မဟုတ် ကားအရှိန်နှုန်းနဲ့ နှိုင်းယှဉ်ကြည့်နိုင်ပါတယ်— ကနဦးအခြေအနေ (Baseline) ပေါ်မှာ ပြောင်းလဲနှုန်း (${keyTerm}) က အချိန်နဲ့အမျှ ပေါင်းထည့်ပေးသွားတဲ့ သဘောဖြစ်ပါတယ်။ Formula ကို အလွတ်ကျက်စရာမလိုဘဲ "အစတန်ဖိုး + ပြောင်းလဲသွားသောပမာဏ" လို့ မြင်ကြည့်လိုက်ရင် ချက်ချင်း သဘောပေါက်နိုင်ပါတယ်။`
      : `Think of ${topic} like filling a water tank or tracking a car's odometer: you start at an initial baseline state, and "${keyTerm}" acts as the steady rate of change accumulating over time.`,
    mentalModel: isParametric
      ? 'Final State = Starting Baseline + (Rate of Change × Duration)'
      : `Core Concept Anchor: ${keyTerm} directly controls system response in ${topic}.`,
    commonTrap: isMyOrBi
      ? 'စာမေးပွဲတွင် အမှားများတတ်သည့်အချက် — ယူနစ် (Units) မတူညီဘဲ တိုက်ရိုက်မြှောက်မိခြင်း သို့မဟုတ် ကနဦးတန်ဖိုး (Initial Value) ကို ပေါင်းရန် မေ့ကျန်တတ်ခြင်းကို အထူးသတိပြုပါ။'
      : 'Common Exam Trap: Forgetting to add the initial baseline state or mixing incompatible units before multiplying the rate coefficient.'
  };
}

export function buildDefaultDiagramSpec(
  subject: string,
  qType: string,
  index: number,
  parametricSpec?: any
) {
  const lower = subject.toLowerCase();
  if (qType === 'parametric' && parametricSpec?.variables) {
    const varKeys = Object.keys(parametricSpec.variables);
    const firstVar = varKeys[0] || 'x0';
    const secondVar = varKeys[1] || 'k';
    const hasT = varKeys.includes('t');
    const xVar = hasT ? 't' : (varKeys[2] || varKeys[1] || 'x');
    const formula = parametricSpec.answerFormula || `${firstVar} + ${secondVar} * x`;
    const unit = parametricSpec.unit || 'units';

    let plotExpr = formula;
    if (xVar !== 'x' && plotExpr.includes(xVar)) {
      plotExpr = plotExpr.replace(new RegExp(`\\b${xVar}\\b`, 'g'), 'x');
    }

    const firstRange = parametricSpec.variables[firstVar];
    const secondRange = parametricSpec.variables[secondVar];
    const xMax = Math.max(20, Math.round((parametricSpec.variables[xVar]?.max ?? 20) * 1.2));
    const yMax = Math.max(50, Math.round((firstRange?.max ?? 20) * 2 + (secondRange?.max ?? 10) * xMax * 0.2));

    return {
      kind: 'function_plot' as const,
      title: `${subject} — Parametric Function Model`,
      fnExpression: plotExpr,
      xDomain: [0, xMax] as [number, number],
      yDomain: [0, yMax] as [number, number],
      labels: {
        xAxis: `${xVar} (${parametricSpec.variables[xVar]?.unit || 'input'})`,
        yAxis: `Response (${unit})`,
        equation: `f(${xVar}) = ${formula}`
      },
      highlightPoints: [
        {
          xExpr: '0',
          yExpr: firstVar,
          label: `Baseline (${firstVar} = {{${firstVar}}})`
        },
        {
          xExpr: String(Math.round(xMax / 2)),
          yExpr: formula.replace(new RegExp(`\\b${xVar}\\b`, 'g'), String(Math.round(xMax / 2))),
          label: `Sample Output`
        }
      ]
    };
  }

  if (/(cs|algorithm|tree|graph|data structure|network|discrete)/i.test(lower) || index % 4 === 3) {
    return {
      kind: 'node_graph' as const,
      title: `${subject} — State Transition & Dependency Graph`,
      nodes: [
        { id: 'n1', label: 'Input State', x: 70, y: 90 },
        { id: 'n2', label: 'Transform', x: 210, y: 45 },
        { id: 'n3', label: 'Constraint', x: 210, y: 135 },
        { id: 'n4', label: 'Equilibrium', x: 350, y: 90 }
      ],
      edges: [
        { from: 'n1', to: 'n2', label: 'k₁' },
        { from: 'n1', to: 'n3', label: 'k₂' },
        { from: 'n2', to: 'n4', label: 'verify' },
        { from: 'n3', to: 'n4', label: 'bound' }
      ]
    };
  }

  if (/(thermo|fluid|mech|physics|force|control)/i.test(lower) || index % 3 === 1) {
    return {
      kind: 'vector_forces' as const,
      title: `${subject} — Control Volume & Force Balance Diagram`,
      labels: {
        body: 'System Mass / Control Volume',
        rightForce: 'F_in = Applied Effort',
        leftForce: 'f_loss = Damping / Resistance',
        topForce: 'N = Normal / Lift',
        bottomForce: 'W = m·g'
      }
    };
  }

  if (index % 3 === 2) {
    return {
      kind: 'geometry_triangle' as const,
      title: `${subject} — Geometric & Trigonometric Vector Resolution`,
      labels: {
        base: 'Adjacent (x)',
        height: 'Opposite (y)',
        hypotenuse: 'Resultant R = √(x² + y²)',
        angle: 'θ'
      }
    };
  }

  return {
    kind: 'function_plot' as const,
    title: `${subject} — Function Behavior & Equilibrium Plot`,
    fnExpression: '0.25 * x * x - 1.5 * x + 4',
    xDomain: [-2, 8] as [number, number],
    yDomain: [0, 12] as [number, number],
    labels: {
      xAxis: 'Input Parameter x',
      yAxis: 'Response f(x)',
      equation: 'f(x) = 0.25x² - 1.5x + 4'
    },
    highlightPoints: [
      { xExpr: '3', yExpr: '1.75', label: 'Minimum Vertex (3, 1.75)' }
    ]
  };
}

export function buildDefaultPlaygroundSpec(
  subject: string,
  qType: string,
  parametricSpec?: any
) {
  if (qType === 'parametric' && parametricSpec?.variables) {
    const sliders = Object.entries(parametricSpec.variables).map(
      ([key, range]: [string, any]) => ({
        key,
        label: `Parameter ${key}`,
        min: Number(range.min ?? 1),
        max: Number(range.max ?? 50),
        step: Number(range.step ?? 1),
        defaultValue: Number(range.min ?? 10) + Number(range.step ?? 1) * 2,
        unit: range.unit || ''
      })
    );
    return {
      title: 'Interactive Canvas Playground',
      description:
        'Move any parameter slider below to watch the function curve, target point, and computed output respond in real time.',
      sliders,
      outputFormula: parametricSpec.answerFormula || 'x0 + k * t',
      outputLabel: 'Computed Output Y',
      outputUnit: parametricSpec.unit || 'units',
      visualMode: 'function_curve' as const,
      graphExpression: 'x0 + k * x'
    };
  }

  return {
    title: `${subject} — Interactive What-If Visual Sandbox`,
    description:
      'Experiment with the input magnitude and scaling coefficient to see how the curve and output respond.',
    sliders: [
      {
        key: 'a',
        label: 'Quadratic Curvature (a)',
        min: -2,
        max: 3,
        step: 0.25,
        defaultValue: 0.5,
        unit: ''
      },
      {
        key: 'b',
        label: 'Linear Slope (b)',
        min: -5,
        max: 5,
        step: 0.5,
        defaultValue: -1.5,
        unit: ''
      },
      {
        key: 'c',
        label: 'Vertical Intercept (c)',
        min: -4,
        max: 10,
        step: 1,
        defaultValue: 3,
        unit: ''
      }
    ],
    outputFormula: 'a * 4 * 4 + b * 4 + c',
    outputLabel: 'Evaluated f(4)',
    outputUnit: 'units',
    visualMode: 'function_curve' as const,
    graphExpression: 'a * x * x + b * x + c'
  };
}

export function buildDefaultFormulaSheet(subject: string) {
  return [
    {
      name: `${subject} — Linear & Rate Accumulation Model`,
      latex: 'Y(t) = x_0 + k \\cdot t',
      whenToUse:
        'Use when a system starts at initial state x₀ and changes at a constant rate k over time interval t.',
      variablesMeaning: 'x₀ = initial baseline, k = rate of change, t = elapsed duration'
    },
    {
      name: 'Quadratic Function & Discriminant Criterion',
      latex: 'f(x) = ax^2 + bx + c, \\quad \\Delta = b^2 - 4ac',
      whenToUse:
        'Use to find roots, vertex coordinates x_v = -b/(2a), and whether a parabola crosses the x-axis.',
      variablesMeaning: 'a = leading curvature, b = linear slope at origin, c = y-intercept'
    },
    {
      name: 'Conservation & Normalized Efficiency Ratio',
      latex: '\\eta = 1 - \\frac{E_{\\text{out}}}{E_{\\text{in}}}',
      whenToUse:
        'Use when comparing useful output work against total input energy or capacity bounds.',
      variablesMeaning: 'η = efficiency ratio, E_in = total input magnitude, E_out = rejected/lost magnitude'
    }
  ];
}

export function enrichQuestionsWithActiveTools(
  questions: any[],
  body: GenerateRequest,
  activeTools: Set<ToolId>
) {
  const subject = body.subjectTitle || 'Course Study Material';
  const wantDiagrams = activeTools.has('diagram_generator');
  const wantPlayground = activeTools.has('interactive_playground');
  const wantEli5 = activeTools.has('eli5_intuition');

  return questions.map((q, idx) => {
    const enriched = { ...q };
    if (wantEli5 && (!enriched.eli5Spec || !enriched.eli5Spec.analogyBody)) {
      enriched.eli5Spec = buildDefaultEli5Spec(
        enriched.topic || subject,
        'rate & equilibrium',
        body.outputLanguage,
        enriched.type === 'parametric'
      );
    }
    if (wantDiagrams && !enriched.diagramSpec && (idx % 2 === 0 || enriched.type === 'parametric')) {
      enriched.diagramSpec = buildDefaultDiagramSpec(
        subject,
        enriched.type,
        idx,
        enriched.parametricSpec
      );
    }
    if (wantPlayground && !enriched.playgroundSpec) {
      enriched.playgroundSpec = buildDefaultPlaygroundSpec(
        subject,
        enriched.type,
        enriched.parametricSpec
      );
    }
    return enriched;
  });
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
      const normalizedQs = (Array.isArray(parsed.questions) ? parsed.questions : []).map((q: any) => {
        if (q && typeof q === 'object') {
          q.questionText =
            q.questionText ||
            q.question ||
            q.prompt ||
            q.problem ||
            q.stem ||
            q.text ||
            q.content ||
            '';
        }
        return q;
      });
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
              const qObj = JSON.parse(candidate);
              if (qObj && typeof qObj === 'object') {
                qObj.questionText =
                  qObj.questionText ||
                  qObj.question ||
                  qObj.prompt ||
                  qObj.problem ||
                  qObj.stem ||
                  qObj.text ||
                  qObj.content ||
                  '';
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

async function callOpenRouterWithRetry(
  activeKey: string,
  model: string,
  systemPrompt: string,
  userContent: Array<{ type: string; text?: string; image_url?: { url: string } }>
): Promise<{ data: any; modelUsed: string }> {
  // Never silently swap the user's chosen model: retry the same model only.
  const candidateModels = [model];

  let lastErrorText = '';
  let lastStatus = 500;

  for (const candidate of candidateModels) {
    for (let attempt = 0; attempt < 1; attempt++) {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${activeKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://practiceexam.pages.dev',
          'X-Title': 'PracticeExam Platform'
        },
        body: JSON.stringify({
          model: candidate,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent }
          ],
          temperature: 0.4,
          max_tokens: 16000
        })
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
      const isRateLimit =
        response.status === 429 ||
        lastErrorText.toLowerCase().includes('rate-limit') ||
        lastErrorText.toLowerCase().includes('rate limit');

      if (isRateLimit && attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 3000 * (attempt + 1)));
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

export async function runOrchestratedQuestionGeneration(params: {
  body: GenerateRequest;
  activeKey?: string;
  userKey?: string;
  chosenModel: string;
}) {
  const { body, activeKey, userKey } = params;
  const chosenModel = normalizeOpenRouterModelId(params.chosenModel || body.model || 'google/gemini-2.0-flash-001');
  const requestedCount = Math.min(Math.max(body.count || 25, 1), 35);
  const selectedTypes = body.questionTypes?.length
    ? body.questionTypes
    : ['mcq_single', 'parametric', 'numerical'];
  const activeTools = resolveActiveTools(body);

  if (activeKey) {
    const extraLanguages =
      body.languages && body.languages.length > 0
        ? body.languages.filter((l) => l && l.code && l.name)
        : body.outputLanguage === 'bilingual'
          ? [{ code: 'my', name: 'Burmese' }]
          : [];
    const translationInstruction = extraLanguages.length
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

    const langInstruction = extraLanguages.length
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
      toolInstructions.push(`- Include "eli5Spec" on every question:
      "eli5Spec": {
        "analogyTitle": "Real-World Concept Intuition",
        "analogyBody": "Explain the core concept using an everyday real-world analogy with respectful, clear educational phrasing",
        "mentalModel": "One-line visual rule of thumb",
        "commonTrap": "The #1 mistake or trap students fall into on exams for this question"
      }`);
    }
    if (activeTools.has('diagram_generator')) {
      toolInstructions.push(`- For questions involving functions, graphs, geometry, forces, or state structures, include "diagramSpec":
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
      toolInstructions.push(`- Include "playgroundSpec" so students can drag interactive sliders in a Gemini Canvas-style visual lab:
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

    const systemPrompt = `You are an expert University Examination Compiler, Visual Diagram Designer, and Zero-to-Hero Pedagogical Tutor.
Your task is to generate ${requestedCount} high-rigor final exam preparation questions from the provided study material${body.enableWebSearch ? ' and online past exam patterns' : ''}.

CRITICAL REQUIREMENTS:
1. Every question object in the "questions" array MUST include:
   - "questionText": Full, formal problem statement describing the scenario, given constraints, and what to calculate or choose. (NEVER leave empty or write 'Question prompt missing'!)
   - "type": One of ${selectedTypes.map(t => `"${t}"`).join(', ')}.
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
   - "numerical": exact numeric calculation, options is [], correctAnswer is a number string (e.g. "42.5"), tolerance is 0.05.
   - "parametric": a reusable question template where numbers in "questionText" are written as {{varName}} placeholders! Must include "parametricSpec":
     {
       "variables": { "m": { "min": 2, "max": 12, "step": 1, "unit": "kg" }, "a": { "min": 1.5, "max": 9.5, "step": 0.5, "unit": "m/s^2" } },
       "answerFormula": "m * a",
       "unit": "N",
       "decimals": 2
     }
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
Output STRICT JSON with keys "questions" (array) and "formulaSheet" (array of 3-4 key course formulas: { "name", "latex", "whenToUse", "variablesMeaning" }).`;

    const pastExamContextBlock =
      body.enableWebSearch &&
        (body.pastExamDigest || (body.pastExamSources && body.pastExamSources.length > 0))
        ? `\n\n--- ONLINE PAST EXAM PATTERNS & WEB REFERENCES (Target Blend: ~${body.pastExamBlendRatio || 50}%) ---\n${body.pastExamDigest || ''
        }\nOnline Sources:\n${(body.pastExamSources || [])
          .map((s, idx) => `${idx + 1}. ${s.title} (${s.url})${s.snippet ? ` — ${s.snippet}` : ''}`)
          .join('\n')}`
        : '';

    const userContent: Array<{ type: string; text?: string; image_url?: { url: string } }> = [
      {
        type: 'text',
        text: `Subject/Context: ${body.subjectTitle || 'Course Material'}\nDifficulty Target: ${body.difficulty}\nRequested Question Count: ${requestedCount}\nRequested Question Types: ${selectedTypes.join(', ')}\nActive Tools: ${Array.from(activeTools).join(', ')}\n\nSource Material Chunk:\n${body.chunkText || '(Synthesize from Course Title & Online Past Exam References)'}${pastExamContextBlock}`
      }
    ];

    if (body.images && body.images.length > 0) {
      for (const img of body.images.slice(0, 3)) {
        userContent.push({
          type: 'image_url',
          image_url: { url: img.dataUrl }
        });
      }
    }

    const { data, modelUsed } = await callOpenRouterWithRetry(
      activeKey,
      chosenModel,
      systemPrompt,
      userContent
    );

    const rawContent = data.choices?.[0]?.message?.content || '{"questions":[]}';
    const parsed = safeParseQuestionsJson(rawContent);
    const aiQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
    if (aiQuestions.length < requestedCount) {
      const deficit = requestedCount - aiQuestions.length;
      const supplemental = compileDeterministicQuestions(body, deficit, selectedTypes, activeTools);
      aiQuestions.push(...supplemental);
    }

    const enrichedQuestions = enrichQuestionsWithActiveTools(
      aiQuestions.slice(0, requestedCount),
      body,
      activeTools
    );
    const formulaSheet =
      Array.isArray(parsed.formulaSheet) && parsed.formulaSheet.length > 0
        ? parsed.formulaSheet
        : buildDefaultFormulaSheet(body.subjectTitle || 'Course Material');

    return {
      questions: enrichedQuestions,
      formulaSheet,
      source: userKey ? 'openrouter_byok' : 'openrouter_shared_proxy',
      modelUsed: data.model || modelUsed || chosenModel
    };
  }

  const fallbackQuestions = compileDeterministicQuestions(
    body,
    requestedCount,
    selectedTypes,
    activeTools
  );
  return {
    questions: fallbackQuestions,
    formulaSheet: buildDefaultFormulaSheet(body.subjectTitle || 'Course Material'),
    source: 'local_deterministic_compiler',
    modelUsed: 'built-in-script-compiler-v1'
  };
}

export function compileDeterministicQuestions(
  body: GenerateRequest,
  count: number,
  selectedTypes: string[],
  activeTools: Set<ToolId> = new Set(DEFAULT_ENABLED_TOOLS)
) {
  const text = (body.chunkText || '').trim();
  const sentences = text
    .split(/(?<=[.?!])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 35 && s.length < 280);

  const isBilingual = body.outputLanguage === 'bilingual';
  const isMy = body.outputLanguage === 'my';
  const subject = body.subjectTitle || 'Course Study Material';
  const webSources = Array.isArray(body.pastExamSources) ? body.pastExamSources : [];
  const blendRatio = body.pastExamBlendRatio || 50;

  const generated = [];
  for (let i = 0; i < count; i++) {
    const qType = selectedTypes[i % selectedTypes.length];
    const isPastExamItem =
      Boolean(body.enableWebSearch) && (i * 100) % 100 < blendRatio;
    const matchedWebSource =
      isPastExamItem && webSources.length > 0
        ? webSources[i % webSources.length]
        : undefined;
    const sourceType = isPastExamItem
      ? i % 2 === 0
        ? 'past_exam_web'
        : 'hybrid'
      : 'notes';
    const sourceReference = matchedWebSource
      ? { title: matchedWebSource.title, url: matchedWebSource.url }
      : isPastExamItem
        ? { title: `${subject} — University Past Exam Archive` }
        : undefined;

    const refSentence =
      (isPastExamItem && matchedWebSource?.snippet && matchedWebSource.snippet.length > 35
        ? matchedWebSource.snippet
        : sentences[i % Math.max(sentences.length, 1)]) ||
      `In ${subject}, conservation of energy and algorithmic rate of change govern system equilibrium under bounded constraints.`;

    const words = refSentence.split(/\s+/).filter((w) => w.replace(/[^a-zA-Z]/g, '').length > 5);
    const keyTerm = (words[Math.floor(words.length / 2)] || 'equilibrium').replace(/[.,;?!]/g, '');

    if (qType === 'parametric') {
      const parametricSpec = {
        variables: {
          x0: { min: 10, max: 50, step: 5, unit: 'units' },
          k: { min: 2, max: 12, step: 0.5, unit: 'units/s' },
          t: { min: 4, max: 20, step: 2, unit: 's' }
        },
        answerFormula: 'x0 + k * t',
        unit: 'units',
        decimals: 1
      };
      generated.push({
        type: 'parametric',
        topic: isPastExamItem
          ? `${subject} — Past Exam Parametric Problem`
          : `${subject} — Quantitative Modeling`,
        difficulty: body.difficulty === 'mixed' ? 'exam_level' : body.difficulty,
        sourceType,
        sourceReference,
        questionText: isMy
          ? `${subject} ${isPastExamItem ? '(မေးခွန်းဟောင်း ပုံစံ) ' : ''}စမ်းသပ်မှုတစ်ခုတွင် ကနဦးတန်ဖိုး $x_0 = {{x0}}\\text{ units}$ နှုန်းဖြင့် အချိန် $t = {{t}}\\text{ s}$ အတွင်း ပြောင်းလဲနှုန်း ကိန်းသေ $k = {{k}}\\text{ units/s}$ ရှိပါက စုစုပေါင်း ရလဒ် $Y = x_0 + k \\cdot t$ ကို ပုံနှင့်တကွ တွက်ချက်ပါ။`
          : `${isPastExamItem ? `[Past Exam Pattern] ` : ''}Based on the quantitative model in ${subject} (see accompanying figure), if a system starts at initial baseline $x_0 = {{x0}}\\text{ units}$ and scales linearly at rate $k = {{k}}\\text{ units/s}$ over duration $t = {{t}}\\text{ s}$, calculate the final state $Y = x_0 + k \\cdot t$.`,
        options: [],
        correctAnswer: '0',
        tolerance: 0.05,
        parametricSpec,
        steps: [
          {
            title: isMy ? 'အဆင့် ၁ — ပေးထားချက်များကို စုစည်းခြင်း' : 'Identify Given Parameters from Prompt & Figure',
            formula: 'x_0 = {{x0}}, \\quad k = {{k}}, \\quad t = {{t}}',
            explanation: isBilingual || isMy
              ? `ပုဒ်မနှင့် ပုံတွင် ပေးထားသော ကနဦးတန်ဖိုး $x_0 = {{x0}}$၊ ပြောင်းလဲနှုန်း $k = {{k}}$ နှင့် အချိန် $t = {{t}}$ တို့ကို ထုတ်ယူပါ။`
              : `Extract the randomized initial baseline $x_0 = {{x0}}$, linear rate $k = {{k}}$, and elapsed time $t = {{t}}$.`
          },
          {
            title: isMy ? 'အဆင့် ၂ — ပုံသေနည်းတွင် အစားသွင်းခြင်း' : 'Apply Linear Accumulation Formula',
            formula: 'Y = x_0 + (k \\cdot t) = {{x0}} + ({{k}} \\times {{t}})',
            explanation: isBilingual || isMy
              ? `နှုန်းထား $k$ နှင့် အချိန် $t$ ကို မြှောက်ပြီး ကနဦးတန်ဖိုး $x_0$ နှင့် ပေါင်းပါ။`
              : `Multiply the rate constant $k$ by time $t$, then add the initial state $x_0$.`
          },
          {
            title: isMy ? 'အဆင့် ၃ — နောက်ဆုံးအဖြေ ထုတ်ယူခြင်း' : 'Compute Final Numerical State',
            formula: 'Y = {{ans}}\\text{ units}',
            explanation: isBilingual || isMy
              ? `တွက်ချက်မှုအရ နောက်ဆုံးအဖြေမှာ $Y = {{ans}}$ ဖြစ်ပါသည်။ အောက်ပါ Interactive Playground တွင် Slider ဆွဲပြီး ကိန်းဂဏန်းပြောင်းလဲပုံကို စမ်းကြည့်နိုင်ပါသည်။`
              : `Evaluating the expression yields the exact result $Y = {{ans}}\\text{ units}$. Use the Interactive Playground below to drag parameters and watch the curve update.`
          }
        ]
      });
    } else if (qType === 'numerical') {
      const baseVal = (i + 3) * 12;
      const factor = 2.5;
      const ans = baseVal * factor;
      generated.push({
        type: 'numerical',
        topic: isPastExamItem ? `${subject} — Past Paper Calculation` : `${subject} — Calculation`,
        difficulty: 'exam_level',
        sourceType,
        sourceReference,
        questionText: `In the context of "${refSentence.slice(0, 120)}...", suppose the measured input magnitude is $${baseVal}$ and the scaling coefficient is $${factor}$. Compute the resulting output magnitude.`,
        options: [],
        correctAnswer: String(ans),
        tolerance: 0.05,
        steps: [
          {
            title: 'Extract Input Magnitude and Coefficient',
            formula: `M_{\\text{in}} = ${baseVal}, \\quad c = ${factor}`,
            explanation: isBilingual
              ? `ပေးထားသော input တန်ဖိုး $${baseVal}$ နှင့် မြှောက်ဖော်ကိန်း $${factor}$ ကို မှတ်သားပါ။`
              : `Identify the input magnitude $${baseVal}$ and scaling coefficient $${factor}$ from the problem statement.`
          },
          {
            title: 'Multiply Input by Scaling Coefficient',
            formula: `M_{\\text{out}} = ${baseVal} \\times ${factor} = ${ans}`,
            explanation: isBilingual
              ? `$M_{\\text{out}} = ${baseVal} \\times ${factor}$ ကို တွက်ချက်ရာ $${ans}$ ရရှိပါသည်။`
              : `Direct multiplication produces the exact output value of $${ans}$.`
          }
        ]
      });
    } else if (qType === 'true_false') {
      generated.push({
        type: 'true_false',
        topic: `${subject} — Core Principles`,
        difficulty: 'foundation',
        sourceType,
        sourceReference,
        questionText: `Evaluate the validity of the following statement from your study notes: "${refSentence}"`,
        options: ['True', 'False'],
        correctAnswer: 'True',
        steps: [
          {
            title: 'Verify Against Source Passage',
            formula: '\\text{Statement} \\equiv \\text{Source Text}',
            explanation: isBilingual
              ? `ဤဝါကျသည် တင်ထားသော သင်ခန်းစာမှတ်စုထဲမှ အချက်အလက်အတိုင်း အတိအကျ မှန်ကန်သောကြောင့် True ဖြစ်ပါသည်။`
              : `This statement directly reflects the uploaded course text regarding "${keyTerm}", making it True.`
          }
        ]
      });
    } else if (qType === 'mcq_multi') {
      const opt1 = `It directly governs the behavior of ${keyTerm} described in the material.`;
      const opt2 = `It remains invariant when unrelated external labels are changed.`;
      const opt3 = `It completely eliminates all conservation laws in ${subject}.`;
      const opt4 = `It only applies when all variables equal zero simultaneously.`;
      generated.push({
        type: 'mcq_multi',
        topic: isPastExamItem ? `${subject} — Past Exam Multi-Factor` : `${subject} — Multi-Factor Analysis`,
        difficulty: 'challenging',
        sourceType,
        sourceReference,
        questionText: `Consider the principle from your ${isPastExamItem ? 'past exam reference & syllabus' : 'uploaded text'}: "${refSentence}" — Which TWO of the following analytical statements accurately characterize this concept?`,
        options: [opt1, opt2, opt3, opt4],
        correctAnswer: [opt1, opt2],
        steps: [
          {
            title: 'Analyze Source Context',
            formula: `\\text{Key Concept: } \\text{${keyTerm}}`,
            explanation: isBilingual
              ? `သင်ခန်းစာပါ "${refSentence}" ၏ အဓိကဆိုလိုရင်းမှာ ${keyTerm} ၏ သက်ရောက်မှုကို ရှင်းပြထားခြင်း ဖြစ်သည်။`
              : `The passage establishes how ${keyTerm} operates within ${subject}.`
          },
          {
            title: 'Eliminate Extreme Distractors',
            formula: '\\text{Select } \\{A, B\\}',
            explanation: isBilingual
              ? `Conservation law များကို ပယ်ဖျက်သည်ဟု ဆိုထားသော အဖြေမှားများကို ဖယ်ရှားပြီး မှန်ကန်သော အချက် (၂) ချက်ကို ရွေးချယ်ရပါမည်။`
              : `Statements claiming total elimination of governing laws or zero-only triviality are false distractors.`
          }
        ]
      });
    } else {
      const masked = refSentence.replace(new RegExp(`\\b${keyTerm}\\b`, 'i'), '________');
      const distractors = ['stochastic divergence', 'adiabatic damping', 'lexical recursion'];
      generated.push({
        type: 'mcq_single',
        topic: isPastExamItem ? `${subject} — Past Paper Concept` : `${subject} — Conceptual Mastery`,
        difficulty: 'exam_level',
        sourceType,
        sourceReference,
        questionText: `Complete the critical principle extracted from your ${isPastExamItem ? 'past exam reference & study material' : 'study material'}:\n\n"${masked}"`,
        options: [keyTerm, ...distractors],
        correctAnswer: keyTerm,
        steps: [
          {
            title: 'Contextual Clue Identification',
            formula: `\\text{Target Term} \\rightarrow \\text{${keyTerm}}`,
            explanation: isBilingual
              ? `ဝါကျ၏ ရှေ့နောက်ဆက်စပ်မှုအရ ကွက်လပ်တွင် ဖြည့်ရမည့် အဓိကစကားလုံးမှာ "${keyTerm}" ဖြစ်ပါသည်။`
              : `Reading the surrounding clause from the source text confirms that "${keyTerm}" is the exact governing term.`
          },
          {
            title: 'Verify Distractor Mismatch',
            formula: `\\text{Verified} = \\text{${keyTerm}}`,
            explanation: isBilingual
              ? `ကျန်ရွေးချယ်စရာများမှာ သင်ခန်းစာ၏ ဆိုလိုရင်းနှင့် မသက်ဆိုင်သောကြောင့် "${keyTerm}" သာ အမှန်ဖြစ်သည်။`
              : `Full original source sentence: "${refSentence}"`
          }
        ]
      });
    }
  }

  return enrichQuestionsWithActiveTools(generated, body, activeTools);
}
