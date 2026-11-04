import { db, type QuestionBankRecord, type QuestionRecord } from '../db/database';

const SAMPLE_BANK_ID = 'bank-stem-final-2026';

export async function loadExampleBank(): Promise<string> {
  const existing = await db.questionBanks.get(SAMPLE_BANK_ID);
  const existingQs = existing
    ? await db.questions.where('bankId').equals(SAMPLE_BANK_ID).toArray()
    : [];
  const hasNewFormats =
    existingQs.some((q) => q.type === 'fill_blank') &&
    existingQs.some((q) => q.type === 'matching') &&
    existingQs.some((q) => q.type === 'short_answer');
  if (existing && existing.formulaSheet && existing.formulaSheet.length >= 7 && hasNewFormats) {
    return SAMPLE_BANK_ID;
  }

  const now = Date.now();

  const starterBank: QuestionBankRecord = {
    id: SAMPLE_BANK_ID,
    code: 'PHYS-CS-301',
    title: 'Applied Mechanics, Electromagnetism & Algorithms Final Prep (Sample Bank)',
    subject: 'Physics & Computer Science',
    description:
      'Synthetic demonstration Question Bank pre-compiled with Parametric Variable Templates, Numerical Calculations, Single & Multi-Select MCQs, fill-in-the-blank, matching, short-answer, and Bilingual Step-by-Step KaTeX Derivations.',
    outputLanguage: 'bilingual',
    sourceSummary:
      '3 Textbook Chapters + 2 Past Midterm Quizzes + Discussion Threads (Demo Dataset)',
    questionCount: 11,
    parametricCount: 3,
    formulaSheet: [
      {
        name: 'Work-Energy Theorem',
        latex: 'W_{\\text{net}} = \\Delta K = \\frac{1}{2}m(v^2 - u^2)',
        whenToUse:
          'Use when net force accelerates a rigid body of mass m from initial speed u to final speed v.',
        variablesMeaning: 'm = mass (kg), u = initial velocity (m/s), v = final velocity (m/s)'
      },
      {
        name: 'Series DC Circuit Power Law',
        latex: 'R_{\\text{eq}} = R_1 + R_2, \\quad P_{\\text{total}} = \\frac{V_s^2}{R_1 + R_2}',
        whenToUse: 'Use for resistors in series connected across an ideal DC source V_s.',
        variablesMeaning: 'V_s = source voltage (V), R_1, R_2 = series resistances (Ω)'
      },
      {
        name: 'Knuth Linear Probing Expected Lookup Cost',
        latex:
          '\\alpha = \\frac{N}{M}, \\quad C = \\frac{1}{2}\\left(1 + \\frac{1}{1 - \\alpha}\\right)',
        whenToUse:
          'Expected number of probes C for a successful lookup in an open-addressed hash table under uniform hashing.',
        variablesMeaning: 'N = active keys, M = total bucket slots, α = load factor (0 ≤ α < 1)'
      },
      {
        name: 'Dijkstra Binary-Heap Complexity & Precondition',
        latex: 'T(V, E) = \\mathcal{O}((|V| + |E|)\\log |V|), \\quad w(u, v) \\ge 0',
        whenToUse:
          'Single-source shortest path asymptotic time complexity using an adjacency list and binary min-heap.',
        variablesMeaning: '|V| = vertices, |E| = directed edges, w(u,v) = non-negative edge weight'
      },
      {
        name: 'Faraday–Lenz Law of Electromagnetic Induction',
        latex: '\\Phi_B = B A \\cos\\theta, \\quad \\mathcal{E} = -\\frac{d\\Phi_B}{dt}',
        whenToUse:
          'Determines induced EMF in a conducting loop when magnetic field B, loop area A, or angle θ changes with time.',
        variablesMeaning:
          'Φ_B = magnetic flux (Wb), B = magnetic field (T), A = loop area (m²), θ = normal angle'
      },
      {
        name: 'Shannon–Hartley Channel Capacity Theorem',
        latex: 'C = B \\log_2(1 + \\text{SNR})',
        whenToUse:
          'Maximum error-free data rate C (in bps) over an AWGN communication channel of bandwidth B and linear SNR.',
        variablesMeaning:
          'B = bandwidth (Hz), SNR = linear signal-to-noise ratio, C = capacity (divide bps by 1000 for kbps)'
      },
      {
        name: 'First Law of Thermodynamics (Isothermal Ideal Gas)',
        latex: '\\Delta U = n C_v \\Delta T = Q - W \\implies Q = W \\text{ for } \\Delta T = 0',
        whenToUse:
          'Relates internal energy change ΔU, heat absorbed Q, and expansion work W for an ideal gas.',
        variablesMeaning:
          'ΔU = internal energy change (J), Q = heat transfer (J), W = expansion work (J)'
      }
    ],
    createdAt: existing?.createdAt ?? now - 86400_000,
    updatedAt: now
  };

  const questions: QuestionRecord[] = [
    {
      id: 'q-param-kinematics-1',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-P01',
      type: 'parametric',
      topic: 'Kinematics & Work-Energy',
      difficulty: 'exam_level',
      questionText:
        'A test sled of mass $m = {{m}}\\text{ kg}$ is accelerated across a frictionless horizontal test track from an initial velocity $u = {{u}}\\text{ m/s}$ to a final velocity $v = {{v}}\\text{ m/s}$. Calculate the net work $W_{\\text{net}}$ (in Joules) performed on the sled during this interval.',
      options: [],
      correctAnswer: '0',
      tolerance: 0.03,
      unit: 'J',
      decimals: 1,
      answerRemark:
        'Express net work in Joules (J) rounded to 1 decimal place. Do not include unit text inside the numeric box.',
      parametricSpec: {
        variables: {
          m: { min: 4, max: 16, step: 2, unit: 'kg' },
          u: { min: 2, max: 6, step: 1, unit: 'm/s' },
          v: { min: 10, max: 20, step: 2, unit: 'm/s' }
        },
        answerFormula: '0.5 * m * (v * v - u * u)',
        unit: 'J',
        decimals: 1
      },
      diagramSpec: {
        kind: 'vector_forces',
        title: 'Horizontal Sled Acceleration (m = {{m}} kg, u = {{u}} m/s → v = {{v}} m/s)',
        labels: {
          body: 'Sled ({{m}} kg)',
          rightForce: 'F_net → v={{v}} m/s',
          leftForce: 'u={{u}} m/s',
          topForce: 'N (Normal)',
          bottomForce: 'W = m·g'
        }
      },
      eli5Spec: {
        analogyTitle: 'Real-World Analogy',
        analogyBody:
          'ကားတစ်စီးကို အရှိန်မြှင့်တဲ့အခါ အင်ဂျင်က စိုက်ထုတ်လိုက်ရတဲ့ စုစုပေါင်းအလုပ် (Work) ဟာ ကားရဲ့ နောက်ဆုံးအရွေ့စွမ်းအင်ထဲက မူလအရွေ့စွမ်းအင်ကို နှုတ်ထားတာနဲ့ အတူတူပါပဲ။ အလျင် (Velocity) က နှစ်ထပ်ကိန်း ($v^2$) ဖြစ်လို့ အလျင် ၂ ဆ တိုးရင် စွမ်းအင် ၄ ဆ တက်သွားပါတယ်။',
        mentalModel: 'Net Work = Final Kinetic Energy (½mv²) − Initial Kinetic Energy (½mu²)',
        commonTrap:
          'အမှားများတတ်သည့်အချက် — $(v - u)^2$ ဟု မှားတွက်မိတတ်ပါသည်။ အမှန်မှာ $v^2 - u^2$ (တစ်ခုချင်းစီ နှစ်ထပ်တင်ပြီးမှ နှုတ်ရန်) ဖြစ်ပါသည်။'
      },
      socraticHints: {
        nudge:
          'Consider how kinetic energy depends on speed. Does total work relate to the change in speed or the change in speed squared?',
        conceptClue:
          'Work-Energy Theorem: $W_{\\text{net}} = \\Delta K = \\frac{1}{2}m v^2 - \\frac{1}{2}m u^2$.',
        derivationBlueprint:
          '1. Compute initial kinetic energy $K_i$. 2. Compute final kinetic energy $K_f$. 3. Subtract $K_i$ from $K_f$ to find net work in Joules.'
      },
      unitAnalysis: {
        dimension: '[M][L]^2[T]^-2 (Work & Energy)',
        siUnit: 'Joules (J) = kg·m²/s²',
        conversions: [
          { from: 'calories', to: 'Joules', formula: '1 cal = 4.184 J' },
          { from: 'electron-volts', to: 'Joules', formula: '1 eV = 1.602 × 10^-19 J' }
        ]
      },
      playgroundSpec: {
        title: 'Work-Energy Interactive Canvas Playground',
        description:
          'Drag the mass (m), initial velocity (u), and final velocity (v) sliders to see how Kinetic Energy and Net Work scale quadratically.',
        sliders: [
          { key: 'm', label: 'Mass m', min: 2, max: 20, step: 1, defaultValue: 8, unit: 'kg' },
          {
            key: 'u',
            label: 'Initial Speed u',
            min: 0,
            max: 10,
            step: 1,
            defaultValue: 4,
            unit: 'm/s'
          },
          {
            key: 'v',
            label: 'Final Speed v',
            min: 10,
            max: 25,
            step: 1,
            defaultValue: 14,
            unit: 'm/s'
          }
        ],
        outputFormula: '0.5 * m * (v * v - u * u)',
        outputLabel: 'Net Work W_net',
        outputUnit: 'J',
        visualMode: 'function_curve',
        graphExpression: '0.5 * m * x * x'
      },
      steps: [
        {
          title: 'Step 1 — State the Work-Energy Theorem',
          formula: 'W_{\\text{net}} = \\Delta K = \\frac{1}{2} m v^2 - \\frac{1}{2} m u^2',
          explanation:
            'By the Work-Energy Theorem, net work done on a rigid body equals the change in its kinetic energy ($\\Delta K$). (အလုပ်-စွမ်းအင် သီအိုရီအရ စုစုပေါင်းအလုပ် $W_{\\text{net}}$ သည် အရွေ့စွမ်းအင် ပြောင်းလဲမှု $\\Delta K$ နှင့် တူညီပါသည်။)'
        },
        {
          title: 'Step 2 — Substitute Active Parameters',
          formula: 'W_{\\text{net}} = 0.5 \\times {{m}} \\times ({{v}}^2 - {{u}}^2)',
          explanation:
            'Substitute mass $m = {{m}}\\text{ kg}$, final speed $v = {{v}}\\text{ m/s}$, and initial speed $u = {{u}}\\text{ m/s}$ into the factored equation. (ပေးထားသော ဒြပ်ထု $m = {{m}}\\text{ kg}$၊ နောက်ဆုံးအလျင် $v = {{v}}\\text{ m/s}$ နှင့် ကနဦးအလျင် $u = {{u}}\\text{ m/s}$ တို့ကို အစားသွင်းပါ။)'
        },
        {
          title: 'Step 3 — Evaluate Final Work in Joules',
          formula: 'W_{\\text{net}} = {{ans}}\\text{ J}',
          explanation:
            'Evaluating the difference of squares and multiplying by $\\frac{1}{2}m$ yields the exact work $W_{\\text{net}} = {{ans}}\\text{ J}$. (တွက်ချက်မှုအရ စုစုပေါင်းအလုပ်မှာ ${{ans}}\\text{ J}$ ဖြစ်ပါသည်။)'
        }
      ],
      stats: { timesSeen: 2, timesCorrect: 1, timesWrong: 1, bookmarked: false },
      createdAt: now - 80000
    },
    {
      id: 'q-param-circuits-2',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-P02',
      type: 'parametric',
      topic: 'DC Circuits & Power Dissipation',
      difficulty: 'exam_level',
      questionText:
        'Two precision resistors $R_1 = {{R1}}\\text{ }\\Omega$ and $R_2 = {{R2}}\\text{ }\\Omega$ are connected in series across an ideal DC voltage source of $V_s = {{Vs}}\\text{ V}$. Compute the total electrical power $P_{\\text{total}}$ (in Watts) dissipated by the series network.',
      options: [],
      correctAnswer: '0',
      tolerance: 0.03,
      unit: 'W',
      decimals: 2,
      answerRemark: 'Express total power in Watts (W) rounded to 2 decimal places.',
      parametricSpec: {
        variables: {
          R1: { min: 10, max: 40, step: 5, unit: 'Ω' },
          R2: { min: 15, max: 45, step: 5, unit: 'Ω' },
          Vs: { min: 24, max: 120, step: 12, unit: 'V' }
        },
        answerFormula: '(Vs * Vs) / (R1 + R2)',
        unit: 'W',
        decimals: 2
      },
      steps: [
        {
          title: 'Step 1 — Determine Equivalent Series Resistance',
          formula: 'R_{\\text{eq}} = R_1 + R_2 = {{R1}} + {{R2}}\\text{ }\\Omega',
          explanation:
            'For resistors in series, equivalent resistance is the direct sum of individual resistances. (တန်းဆက် ဆက်ထားသော လျှပ်ခံများအတွက် စုစုပေါင်းလျှပ်ခံ $R_{\\text{eq}}$ သည် $R_1 + R_2$ ပေါင်းခြင်းနှင့် တူညီသည်။)'
        },
        {
          title: 'Step 2 — Apply Joule’s Power Law',
          formula:
            'P_{\\text{total}} = \\frac{V_s^2}{R_{\\text{eq}}} = \\frac{{{Vs}}^2}{{{R1}} + {{R2}}}',
          explanation:
            'Total power dissipated across $R_{\\text{eq}}$ driven by voltage $V_s = {{Vs}}\\text{ V}$ is $V_s^2 / R_{\\text{eq}}$. (ဗို့အား $V_s = {{Vs}}\\text{ V}$ ကို နှစ်ထပ်တင်ပြီး စုစုပေါင်းလျှပ်ခံဖြင့် စားပါ။)'
        },
        {
          title: 'Step 3 — Round to Two Decimal Places',
          formula: 'P_{\\text{total}} = {{ans}}\\text{ W}',
          explanation:
            'Completing the division gives $P_{\\text{total}} = {{ans}}\\text{ W}$. (နောက်ဆုံးရလဒ်မှာ ${{ans}}\\text{ W}$ ဖြစ်ပါသည်။)'
        }
      ],
      stats: { timesSeen: 1, timesCorrect: 0, timesWrong: 1, bookmarked: false },
      createdAt: now - 70000
    },
    {
      id: 'q-param-Projectile-3',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-P03',
      type: 'parametric',
      topic: 'Algorithmic Hash Table Load Factor',
      difficulty: 'challenging',
      questionText:
        'An open-addressed hash table contains $M = {{M}}$ total bucket slots and currently stores $N = {{N}}$ active keys. Under uniform hashing assumptions, if each successful lookup inspects an average of $C = \\frac{1}{2}\\left(1 + \\frac{1}{1 - \\alpha}\\right)$ probes where $\\alpha = N / M$, calculate the expected number of probes $C$.',
      options: [],
      correctAnswer: '0',
      tolerance: 0.04,
      unit: 'probes',
      decimals: 2,
      answerRemark:
        'Compute load factor α = N/M first, then round expected probe count C to 2 decimal places.',
      parametricSpec: {
        variables: {
          M: { min: 100, max: 200, step: 25, unit: 'slots' },
          N: { min: 40, max: 80, step: 10, unit: 'keys' }
        },
        answerFormula: '0.5 * (1 + 1 / (1 - (N / M)))',
        unit: 'probes',
        decimals: 2
      },
      steps: [
        {
          title: 'Step 1 — Calculate Load Factor α',
          formula: '\\alpha = \\frac{N}{M} = \\frac{{{N}}}{{{M}}}',
          explanation:
            'The load factor $\\alpha$ measures table occupancy ratio $N / M$. (Hash Table ၏ ပြည့်နှုန်း $\\alpha$ ကို သိမ်းထားသော key အရေအတွက် $N = {{N}}$ ကို စုစုပေါင်း slot $M = {{M}}$ ဖြင့် စား၍ ရှာပါ။)'
        },
        {
          title: 'Step 2 — Substitute α into Knuth’s Linear Probing Formula',
          formula: 'C = 0.5 \\times \\left(1 + \\frac{1}{1 - ({{N}} / {{M}})}\\right)',
          explanation:
            'Evaluate the reciprocal term $1 / (1 - \\alpha)$ and average with $1$. ($1 - \\alpha$ ကို တွက်ချက်ပြီး ပုံသေနည်းထဲသို့ အစားသွင်းပါ။)'
        },
        {
          title: 'Step 3 — Compute Expected Probe Count',
          formula: 'C = {{ans}}\\text{ probes}',
          explanation:
            'The expected probe count for a successful search is ${{ans}}$. (ပျမ်းမျှ စစ်ဆေးရမည့် အကြိမ်ရေမှာ ${{ans}}$ probes ဖြစ်ပါသည်။)'
        }
      ],
      stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
      createdAt: now - 60000
    },
    {
      id: 'q-mcq-single-dijkstra',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-M04',
      type: 'mcq_single',
      topic: 'Graph Algorithms & Shortest Paths',
      difficulty: 'exam_level',
      questionText:
        'Suppose a weighted directed graph $G = (V, E)$ is implemented with an adjacency list and a binary min-heap priority queue. What is the asymptotic worst-case time complexity of Dijkstra’s single-source shortest path algorithm, and what precondition on edge weights $w(u,v)$ must hold?',
      options: [
        'O((|V| + |E|) log |V|) with non-negative edge weights w(u,v) ≥ 0',
        'O(|V| · |E|) permitting arbitrary negative edge weights without cycles',
        'O(|V|^3) requiring strictly positive integer edge weights only',
        'O(|E| log |log V|) even when negative-weight cycles are reachable'
      ],
      correctAnswer: 'O((|V| + |E|) log |V|) with non-negative edge weights w(u,v) ≥ 0',
      distractorAnalysis: [
        {
          option: 'O(|V| · |E|) permitting arbitrary negative edge weights without cycles',
          explanation: 'This describes the Bellman-Ford algorithm, not Dijkstra.',
          misconception: 'Confusing Dijkstra with the Bellman-Ford algorithm'
        },
        {
          option: 'O(|V|^3) requiring strictly positive integer edge weights only',
          explanation: 'This describes the Floyd-Warshall all-pairs shortest paths algorithm.',
          misconception: 'Confusing single-source with all-pairs algorithms'
        },
        {
          option: 'O(|E| log |log V|) even when negative-weight cycles are reachable',
          explanation:
            'Shortest paths are undefined when negative cycles are reachable because distance diverges to -∞.',
          misconception: 'Overlooking that negative cycles cause path lengths to diverge'
        }
      ],
      codeRunnerSpec: {
        language: 'python',
        code: `import heapq

def dijkstra(graph, start):
    dist = {v: float('inf') for v in graph}
    dist[start] = 0
    pq = [(0, start)]
    while pq:
        d, u = heapq.heappop(pq)
        if d > dist[u]: continue
        for v, weight in graph[u]:
            if dist[u] + weight < dist[v]:
                dist[v] = dist[u] + weight
                heapq.heappush(pq, (dist[v], v))
    return dist`,
        timeComplexity: 'O((|V| + |E|) log |V|)',
        spaceComplexity: 'O(|V|)',
        explanation: 'Standard binary min-heap Dijkstra in Python using heapq.'
      },
      steps: [
        {
          title: 'Step 1 — Count Priority Queue Operations',
          formula: 'T = |V| \\cdot T_{\\text{extract-min}} + |E| \\cdot T_{\\text{decrease-key}}',
          explanation:
            'Each of the $|V|$ vertices is extracted from the binary min-heap once ($O(\\log |V|)$), and each of the $|E|$ edges can trigger at most one relaxation/decrease-key ($O(\\log |V|)$). (Binary min-heap မှ vertex ထုတ်ယူမှု $|V|$ ကြိမ်နှင့် edge များကို စစ်ဆေးပြင်ဆင်မှု $|E|$ ကြိမ် ရှိပါသည်။)'
        },
        {
          title: 'Step 2 — Verify Greedy Invariant Precondition',
          formula: 'w(u, v) \\ge 0 \\quad \\forall (u, v) \\in E',
          explanation:
            'Dijkstra’s greedy settlement assumes that adding an edge to a path can never decrease its total weight; hence $w(u, v) \\ge 0$ is mandatory. (အနှုတ်တန်ဖိုးရှိသော edge များပါဝင်ပါက Dijkstra ၏ Greedy ယူဆချက် မှားယွင်းသွားနိုင်သောကြောင့် $w(u,v) \\ge 0$ ဖြစ်ရပါမည်။)'
        }
      ],
      stats: { timesSeen: 2, timesCorrect: 2, timesWrong: 0, bookmarked: false },
      createdAt: now - 50000
    },
    {
      id: 'q-mcq-multi-maxwell',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-M05',
      type: 'mcq_multi',
      topic: 'Electromagnetic Induction',
      difficulty: 'challenging',
      questionText:
        'According to Faraday’s Law of Induction $\\mathcal{E} = -\\frac{d\\Phi_B}{dt}$ and Lenz’s Law, which TWO of the following physical actions will induce a non-zero electromotive force ($\\mathcal{E} \\neq 0$) in a closed conducting loop?',
      options: [
        'Changing the magnitude of the magnetic field B passing perpendicularly through the loop over time',
        'Rotating the conducting loop so the angle θ between the area vector A and uniform magnetic field B changes',
        'Holding a stationary rigid loop inside a spatially uniform, time-independent magnetic field B₀',
        'Translating the loop at constant velocity completely inside an infinite, uniform magnetic field region'
      ],
      correctAnswer: [
        'Changing the magnitude of the magnetic field B passing perpendicularly through the loop over time',
        'Rotating the conducting loop so the angle θ between the area vector A and uniform magnetic field B changes'
      ],
      steps: [
        {
          title: 'Step 1 — Expand Magnetic Flux Definition',
          formula: '\\Phi_B = \\vec{B} \\cdot \\vec{A} = B A \\cos\\theta',
          explanation:
            'Magnetic flux $\\Phi_B$ depends on three variables: field strength $B$, loop area $A$, and orientation angle $\\theta$. (သံလိုက်စက်ကွင်းစီး $\\Phi_B$ သည် $B$, ဧရိယာ $A$ နှင့် ထောင့် $\\theta$ တို့အပေါ် မူတည်ပါသည်။)'
        },
        {
          title: 'Step 2 — Differentiate with Respect to Time',
          formula: '\\mathcal{E} = -\\frac{d}{dt}(B A \\cos\\theta) \\neq 0',
          explanation:
            'Either varying $B(t)$ or rotating $\\theta(t)$ produces a non-zero time derivative $d\\Phi_B/dt$, whereas a stationary or uniformly translated loop inside a constant field keeps $\\Phi_B$ constant ($\\mathcal{E} = 0$). ($B$ သို့မဟုတ် ထောင့် $\\theta$ အချိန်နှင့်အမျှ ပြောင်းလဲမှသာ လျှပ်စစ်တွန်းအား $\\mathcal{E}$ ထွက်ပေါ်ပါမည်။)'
        }
      ],
      stats: { timesSeen: 1, timesCorrect: 0, timesWrong: 1, bookmarked: false },
      createdAt: now - 40000
    },
    {
      id: 'q-numerical-shannon',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-N06',
      type: 'numerical',
      topic: 'Information Theory & Channel Capacity',
      difficulty: 'exam_level',
      questionText:
        'A noiseless telemetry channel has a bandwidth of $B = 4000\\text{ Hz}$ and operates at a Signal-to-Noise Ratio of $\\text{SNR} = 15$ (linear ratio, not dB). Using the Shannon-Hartley Theorem $C = B \\log_2(1 + \\text{SNR})$, calculate the maximum theoretical channel capacity $C$ in kilobits per second ($\\text{kbps}$).',
      options: [],
      correctAnswer: '16',
      tolerance: 0.02,
      unit: 'kbps',
      decimals: 0,
      answerRemark:
        'Convert channel capacity from bits/sec (bps) to kilobits/sec (kbps) by dividing by 1,000.',
      steps: [
        {
          title: 'Step 1 — Evaluate the Logarithmic Factor',
          formula:
            '\\log_2(1 + \\text{SNR}) = \\log_2(1 + 15) = \\log_2(16) = 4\\text{ bits/symbol}',
          explanation:
            'Since $2^4 = 16$, the spectral efficiency term $\\log_2(16)$ equals exactly $4$. ($1 + 15 = 16$ ဖြစ်ပြီး $\\log_2(16) = 4$ ရရှိပါသည်။)'
        },
        {
          title: 'Step 2 — Multiply by Bandwidth and Convert to kbps',
          formula: 'C = 4000\\text{ Hz} \\times 4 = 16000\\text{ bps} = 16\\text{ kbps}',
          explanation:
            'Multiplying $4000\\text{ Hz}$ by $4$ gives $16,000\\text{ bps}$, which equals $16\\text{ kbps}$. (Bandwidth $4000\\text{ Hz}$ နှင့် မြှောက်ပြီး $1000$ ဖြင့် စားပါက $16\\text{ kbps}$ ရရှိပါသည်။)'
        }
      ],
      stats: { timesSeen: 1, timesCorrect: 1, timesWrong: 0, bookmarked: false },
      createdAt: now - 30000
    },
    {
      id: 'q-tf-dp-optimal',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-T07',
      type: 'true_false',
      topic: 'Dynamic Programming & Memoization',
      difficulty: 'foundation',
      questionText:
        'True or False: Every optimization problem that exhibits the Optimal Substructure property can be solved globally using a pure Greedy choice without needing Dynamic Programming.',
      options: ['True', 'False'],
      correctAnswer: 'False',
      steps: [
        {
          title: 'Step 1 — Distinguish Optimal Substructure from Greedy Choice Property',
          formula: '\\text{Greedy} \\subsetneq \\text{Optimal Substructure}',
          explanation:
            'While both Greedy and Dynamic Programming require Optimal Substructure, Greedy algorithms additionally require the Greedy Choice Property (a locally optimal choice is guaranteed to be part of a globally optimal solution). Classic counterexample: the $0/1$ Knapsack Problem has optimal substructure but fails under greedy selection. (Optimal Substructure ရှိတိုင်း Greedy ဖြင့် အဖြေမှန် မရနိုင်ပါ၊ ဥပမာ 0/1 Knapsack ပုစ္ဆာတွင် Dynamic Programming လိုအပ်ပါသည်။)'
        }
      ],
      stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
      createdAt: now - 20000
    },
    {
      id: 'q-mcq-single-thermo',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-M08',
      type: 'mcq_single',
      topic: 'Thermodynamics & Isothermal Expansion',
      difficulty: 'exam_level',
      questionText:
        'An ideal monatomic gas undergoes a reversible isothermal expansion at constant absolute temperature $T$. How does the internal energy $\\Delta U$ of the gas change, and how is the heat $Q$ absorbed by the gas related to the work $W$ done by the gas?',
      options: [
        'ΔU = 0, and heat absorbed equals work done by the gas (Q = W)',
        'ΔU > 0, and no heat is exchanged with the reservoir (Q = 0)',
        'ΔU < 0, and work done by the gas is zero (W = 0)',
        'ΔU = (3/2)nRΔT > 0, and Q = -W'
      ],
      correctAnswer: 'ΔU = 0, and heat absorbed equals work done by the gas (Q = W)',
      steps: [
        {
          title: 'Step 1 — Apply Joule’s Law for Ideal Gas Internal Energy',
          formula: '\\Delta U = n C_v \\Delta T = 0 \\quad (\\text{since } \\Delta T = 0)',
          explanation:
            'Internal energy $U$ of an ideal gas is solely a function of temperature $T$. In an isothermal process ($\\Delta T = 0$), $\\Delta U = 0$. (အပူချိန် ကိန်းသေဖြစ်သော Isothermal ဖြစ်စဉ်တွင် $\\Delta T = 0$ ဖြစ်သောကြောင့် အတွင်းစွမ်းအင် ပြောင်းလဲမှု $\\Delta U = 0$ ဖြစ်သည်။)'
        },
        {
          title: 'Step 2 — Apply the First Law of Thermodynamics',
          formula: '\\Delta U = Q - W \\implies 0 = Q - W \\implies Q = W',
          explanation:
            'Substituting $\\Delta U = 0$ into $\\Delta U = Q - W$ shows that all heat $Q$ absorbed from the thermal reservoir is converted into expansion work $W$. (ပထမ သာမိုဒိုင်းနမစ် နိယာမအရ $\\Delta U = 0$ ဖြစ်သဖြင့် စုပ်ယူသောအပူ $Q$ သည် အလုပ် $W$ နှင့် တူညီပါသည်။)'
        }
      ],
      stats: { timesSeen: 1, timesCorrect: 1, timesWrong: 0, bookmarked: false },
      createdAt: now - 10000
    },
    {
      id: 'q-fill-blank-newton',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-F09',
      type: 'fill_blank',
      topic: 'Newtonian Mechanics',
      difficulty: 'foundation',
      questionText:
        'Newton’s second law states that net force equals [[blank]] times [[blank]].',
      options: [],
      correctAnswer: ['mass', 'acceleration'],
      steps: [
        {
          title: 'Recall F = ma',
          explanation:
            'Net force $\\vec{F}$ equals mass $m$ times acceleration $\\vec{a}$. Spelling of both terms is required.'
        }
      ],
      stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
      createdAt: now - 9000
    },
    {
      id: 'q-matching-units',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-K10',
      type: 'matching',
      topic: 'SI Units',
      difficulty: 'foundation',
      questionText: 'Match each quantity to its SI unit.',
      options: [],
      correctAnswer: ['newton', 'joule', 'watt'],
      pairs: [
        { left: 'Force', right: 'newton' },
        { left: 'Energy', right: 'joule' },
        { left: 'Power', right: 'watt' }
      ],
      steps: [
        {
          title: 'SI base mapping',
          explanation: 'Force is the newton, energy the joule, and power the watt.'
        }
      ],
      stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
      createdAt: now - 8000
    },
    {
      id: 'q-short-work-energy',
      bankId: SAMPLE_BANK_ID,
      serialCode: 'Q-301-S11',
      type: 'short_answer',
      topic: 'Work-Energy Theorem',
      difficulty: 'exam_level',
      questionText:
        'In one or two sentences, state the work–energy theorem and name the two kinetic-energy terms it compares.',
      options: [],
      correctAnswer: 'Net work equals the change in kinetic energy.',
      wordLimit: 40,
      minKeywords: 2,
      rubric: [
        { keyword: 'work', synonyms: ['net work'], weight: 1 },
        { keyword: 'kinetic', synonyms: ['kinetic energy'], weight: 1 },
        { keyword: 'change', synonyms: ['difference', 'delta'], weight: 1 }
      ],
      steps: [
        {
          title: 'Work–energy theorem',
          formula: 'W_{\\text{net}} = \\Delta K',
          explanation:
            'Net work on a particle equals the change in its kinetic energy, $K_f - K_i$.'
        }
      ],
      stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
      createdAt: now - 7000
    }
  ];

  await db.transaction('rw', db.questionBanks, db.questions, async () => {
    await db.questionBanks.put(starterBank);
    await db.questions.bulkPut(questions);
  });
  return SAMPLE_BANK_ID;
}
