import type { GenerateRequest, GenerateResponse, ToolId } from './types';
import { HttpError } from './guards';
import { enforceRequestedTypes } from './typeEnforcement';
import {
  DEFAULT_SUB_AGENT_MODEL,
  callOpenRouterWithRetry,
  isLikelyTextOnlyModel,
  normalizeOpenRouterModelId
} from './openrouterClient';
import { safeParseQuestionsJson } from './questionNormalizer';
import { runQuestionTranslationSubAgent, runVisionOcrSubAgent } from './subAgents';
import { isFreeModelId } from './freeModels';

export {
  DEFAULT_SUB_AGENT_MODEL,
  buildOpenRouterDeferredTools,
  normalizeOpenRouterModelId
} from './openrouterClient';
export { safeParseQuestionsJson } from './questionNormalizer';
export { runQuestionTranslationSubAgent, runStandaloneTranslateEndpoint } from './subAgents';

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
  const chosenModel = normalizeOpenRouterModelId(
    params.chosenModel || body.model || 'google/gemini-2.5-flash'
  );
  const visionModel = normalizeOpenRouterModelId(
    body.subAgentModels?.vision || DEFAULT_SUB_AGENT_MODEL
  );
  const translationModel = normalizeOpenRouterModelId(
    body.subAgentModels?.translation || DEFAULT_SUB_AGENT_MODEL
  );
  // Sub-agents require the user's own key. Without it, everything runs on the main model
  // (which is still checked against the shared-key allowlist in index.ts).
  // Free models (suffixed or zero-priced router endpoints) always compile single-model: a
  // sub-agent fan-out would double the request count against a 20/min, 50/day free ceiling.
  const isMultiAgent =
    Boolean(userKey) && body.agentRoutingMode !== 'single_model' && !isFreeModelId(chosenModel);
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
  if (activeTools.has('memory_mnemonic')) {
    toolInstructions.push(`- Memory Mnemonic: On questions that hinge on a rule, formula, list, or definition worth memorising, include a short "memoryAid":
      "memoryAid": {
        "mnemonic": "A catchy acronym, rhyme, or vivid image (max 15 words)",
        "keyIdea": "The single fact the mnemonic encodes"
      }`);
  }
  if (activeTools.has('exam_strategy')) {
    toolInstructions.push(`- Exam Time Strategy: On EVERY question include "examStrategy" so students practise pacing:
      "examStrategy": {
        "targetSeconds": 90,
        "shortcut": "Fastest reliable route to the answer (1 sentence)",
        "skipIf": "Optional: when to skip and come back later"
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
  if (activeTools.has('step_by_step_diagram')) {
    toolInstructions.push(`- Step-by-Step Walkthroughs: on multi-step derivation, proof, algorithm, or architecture questions, attach a "diagramSpec" with "kind":"flow":
      "diagramSpec": {
        "kind": "flow",
        "title": "What the walkthrough shows",
        "steps": [
          { "id": "s1", "label": "Short imperative name of the step", "detail": "One-sentence justification or rule used", "latex": "the formula on this line, in LaTeX" }
        ],
        "edges": [{ "from": "s1", "to": "s2" }]
      }
      Use 3-8 steps with proper LaTeX in "latex". Omit "edges" for linear derivations (the chain is implicit and revealed one step at a time); include them for branching structures, which render as a graph.`);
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
    toolInstructions.push(
      `- Symbolic Math Verification: Cross-verify all arithmetic, algebraic substitutions, signs, and calculus derivations in "steps" to guarantee 100% mathematical accuracy. All fractions, roots, and derivatives MUST be mathematically exact without approximations.`
    );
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
   - "type": EXACTLY one of ${selectedTypes.map((t) => `"${t}"`).join(', ')}. This is a hard constraint, not a suggestion: a "numerical" (fill-in-the-blank) item is INVALID unless "numerical" is in that list, and an "mcq_single" item is INVALID unless "mcq_single" is in that list. Never invent other type names.
   - "topic": Topic or concept name.
   - "difficulty": "foundation" | "exam_level" | "challenging".
   - "options": Array of strings (for mcq_single, mcq_multi, true_false) or [] (for numerical, parametric, fill_blank, matching, short_answer).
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
   - "fill_blank": "questionText" MUST contain one or more [[blank]] markers where the student types. options is []. correctAnswer is a string or an array of accepted variants (exact, case-insensitive — do not rely on fuzzy spelling). If the blank is numeric, also set tolerance.
   - "matching": include "pairs": [{ "left": "...", "right": "..." }, ...] with 4–6 pairs. options is []. correctAnswer may repeat the rights in left order.
   - "short_answer": a 1–3 sentence concept. include "rubric": [{ "keyword": "...", "synonyms": ["..."], "weight": 1 }, ...] covering the essential terms (3–8 keywords). options is []. correctAnswer is a model answer for the marking scheme. Optional "minKeywords" and "wordLimit".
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
      ? `\n\n--- ONLINE PAST EXAM PATTERNS & WEB REFERENCES (Target Blend: ~${body.pastExamBlendRatio || 50}%) ---\n${
          body.pastExamDigest || ''
        }\nOnline Sources:\n${(body.pastExamSources || [])
          .map((s, idx) => `${idx + 1}. ${s.title} (${s.url})${s.snippet ? ` — ${s.snippet}` : ''}`)
          .join('\n')}`
      : '';

  let effectiveChunkText = body.chunkText || '';
  if (isMultiAgent && body.images && body.images.length > 0 && isLikelyTextOnlyModel(chosenModel)) {
    const ocrText = await runVisionOcrSubAgent(userKey, visionModel, body.images, costBox);
    if (ocrText) {
      effectiveChunkText =
        `${effectiveChunkText}\n\n[Extracted from Uploaded Study Images via Vision Sub-Agent]:\n${ocrText}`.trim();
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

  /**
   * Tools are declared as prompt instructions only, not as callable functions.
   *
   * The tool catalogue (`activeTools`) shapes the system prompt — diagrams, ELI5 blocks, exam
   * strategy — and the model answers in one JSON object. Sending function definitions alongside
   * was worse than useless: nothing in this worker ever executes a returned `tool_calls`, so a
   * model that called `math_symbolic_solver` returned no content at all, and the batch silently
   * produced zero questions. Every provider reliably answers in JSON without them.
   */
  const { data, modelUsed } = await callOpenRouterWithRetry(
    activeKey,
    chosenModel,
    systemPrompt,
    userContent
  );

  costBox.usd += Number(data.usage?.cost) || 0;
  const rawContent = data.choices?.[0]?.message?.content || '{"questions":[]}';
  const parsed = safeParseQuestionsJson(rawContent);
  // Enforce the requested types before anything downstream sees them: a model asked for MCQ-only
  // regularly still emits fill-in-the-blank (`numerical`) items, which the student never wanted.
  const typeFilter = enforceRequestedTypes(
    (Array.isArray(parsed.questions) ? parsed.questions : []).filter(
      (q) =>
        q && typeof q === 'object' && typeof q.questionText === 'string' && q.questionText.trim()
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
      const fallbackResult = await callOpenRouterWithRetry(activeKey, chosenModel, fallbackPrompt, [
        {
          type: 'text',
          text: `Generate ${Math.min(requestedCount, 6)} questions for subject: ${body.subjectTitle || 'General Principles'}`
        }
      ]);
      costBox.usd += Number(fallbackResult.data.usage?.cost) || 0;
      const fallbackRaw = fallbackResult.data.choices?.[0]?.message?.content || '{"questions":[]}';
      const fallbackParsed = safeParseQuestionsJson(fallbackRaw);
      const fallbackUsable = enforceRequestedTypes(
        (Array.isArray(fallbackParsed.questions) ? fallbackParsed.questions : []).filter(
          (q) =>
            q &&
            typeof q === 'object' &&
            typeof q.questionText === 'string' &&
            q.questionText.trim()
        ),
        selectedTypes
      ).kept;
      if (fallbackUsable.length > 0) {
        usableQuestions.push(...fallbackUsable);
      }
    } catch {
      // ignore fallback error and evaluate usableQuestions below
    }
  } else if (usableQuestions.length < requestedCount && !isFreeModelId(chosenModel)) {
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
          (q) =>
            q &&
            typeof q === 'object' &&
            typeof q.questionText === 'string' &&
            q.questionText.trim()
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
    throw new HttpError(
      502,
      'The AI model returned no usable questions. Try again or choose another model.'
    );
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
