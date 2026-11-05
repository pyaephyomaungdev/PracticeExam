/**
 * Milestone 6 Challenger 1: Empirical Stress Testing & Disaster Recovery Verification Suite
 *
 * Rigorously challenges the Dexie serialization and disaster recovery engine across:
 * 1. Massive Datasets (1,200+ questions, KaTeX formulas, Unicode characters including Myanmar script).
 * 2. Atomic Multi-Table Transaction Rollback under simulated I/O and bulkPut write failures.
 * 3. Differential Restore (Merge vs Overwrite) with deep collision and zero-data-loss validation.
 * 4. SHA-256 Integrity Tamper Rejection across multiple payload nodes.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { MockPracticeExamDB, defaultQuestionStats } from './harness/mockDexie';
import {
  createFullBackupPayload,
  restoreDexieDatabase,
  validateBackupPayload,
  computePayloadChecksum
} from '../../lib/backup/backupEngine';
import type {
  QuestionRecord,
  QuestionBankRecord,
  ExamSessionRecord,
  ReviewItemRecord,
  LearnerMemoryRecord,
  FlashcardRecord
} from '../../lib/backup/types';
import type { PracticeExamBackupPayload, SerializedChatThread, SerializedArtifact } from './types';

describe('Milestone 6 Challenger 1: Empirical Stress & Disaster Recovery Verification', () => {
  let db: MockPracticeExamDB;

  beforeEach(() => {
    db = new MockPracticeExamDB();
  });

  // =========================================================================
  // CHALLENGE 1: Massive Dataset Serialization, KaTeX Formulas & Myanmar Script
  // =========================================================================
  describe('Challenge 1: Massive Dataset (1,200+ items), KaTeX Formulas & Myanmar Script', () => {
    it('1.1: serializes, stringifies, and restores 1,200+ questions with complex KaTeX and Myanmar Unicode without loss', async () => {
      await db.clearAll();

      const TOTAL_QUESTIONS = 1200;
      const BANKS_COUNT = 5;

      // 1. Seed 5 question banks with Burmese and scientific titles
      const banks: QuestionBankRecord[] = [
        {
          id: 'bank_physics_my',
          code: 'PHYS-MY-01',
          title: 'အထက်တန်း ရူပဗေဒ မေးခွန်းတွဲများ (Physics in Burmese)',
          subject: 'Physics',
          description: 'ရွေ့လျားမှု၊ အင်အား၊ စွမ်းအင်နှင့် သာမိုဒိုင်းနမစ်',
          outputLanguage: 'my',
          sourceSummary: 'Myanmar National Curriculum 2024',
          questionCount: 300,
          parametricCount: 50,
          createdAt: Date.now() - 500000,
          updatedAt: Date.now() - 100000
        },
        {
          id: 'bank_calculus_katex',
          code: 'MATH-CALC-02',
          title: 'Advanced Calculus & Mathematical Analysis',
          subject: 'Mathematics',
          description: 'Multivariable calculus, differential forms, and Fourier analysis',
          outputLanguage: 'en',
          sourceSummary: 'Spivak & Apostol Analysis Textbooks',
          questionCount: 300,
          parametricCount: 20,
          createdAt: Date.now() - 400000,
          updatedAt: Date.now() - 200000
        },
        {
          id: 'bank_quantum_mech',
          code: 'PHYS-QM-03',
          title: 'Quantum Mechanics & Wave Equations: $\\hat{H}\\psi = E\\psi$',
          subject: 'Physics',
          description: 'Hilbert spaces, Dirac notation, and harmonic oscillators',
          outputLanguage: 'bilingual',
          sourceSummary: 'Griffiths QM',
          questionCount: 200,
          parametricCount: 0,
          createdAt: Date.now() - 300000,
          updatedAt: Date.now() - 150000
        },
        {
          id: 'bank_organic_chem',
          code: 'CHEM-ORG-04',
          title: 'Organic Chemistry & Stereochemistry: အော်ဂဲနစ် ဓာတုဗေဒ',
          subject: 'Chemistry',
          description: 'Reaction mechanisms, SN1/SN2 kinetics, chirality',
          outputLanguage: 'bilingual',
          sourceSummary: 'Wade Organic Chemistry',
          questionCount: 200,
          parametricCount: 10,
          createdAt: Date.now() - 200000,
          updatedAt: Date.now() - 80000
        },
        {
          id: 'bank_discrete_math',
          code: 'CS-DISC-05',
          title: 'Discrete Structures & Combinatorics',
          subject: 'Computer Science',
          description: 'Graph theory, modular arithmetic, asymptotic bounds',
          outputLanguage: 'en',
          sourceSummary: 'Rosen Discrete Mathematics',
          questionCount: 200,
          parametricCount: 0,
          createdAt: Date.now() - 100000,
          updatedAt: Date.now() - 50000
        }
      ];

      for (const b of banks) {
        await db.questionBanks.put(b);
      }

      // 2. Generate 1,200 questions with complex KaTeX formulas and Burmese script
      const questions: QuestionRecord[] = [];
      const burmeseStems = [
        'နယူတန်၏ ဒုတိယရွေ့လျားမှု နိယာမအရ ဒြပ်ထု $m$ နှင့် အရှိန် $a$ တို့၏ မြှောက်လဒ်သည် အင်အား $F = ma$ ဖြစ်သည်။ အကယ်၍ $m = {i} \\text{ kg}$ နှင့် $a = 9.8 \\text{ m/s}^2$ ဖြစ်ပါက $F$ ကို တွက်ချက်ပါ။',
        'အပူစွမ်းအင် လျှောက်ကူးမှု နိယာမ $\\frac{dQ}{dt} = -k A \\frac{dT}{dx}$ အရ အပူစီးကူးနှုန်းကို ရှာဖွေပါ။ ကိန်းသေ $k = {i} \\times 10^{-2} \\text{ W/(m}\\cdot\\text{K)}$ ဖြစ်သည်။',
        'အလင်းယိုင်ညွှန်းကိန်း $n_1 \\sin(\\theta_1) = n_2 \\sin(\\theta_2)$ (Snell နိယာမ) ကို သုံး၍ အလင်းယိုင်ထောင့်ကို တွက်ပါ။ အကယ်၍ $n_1 = 1.0, n_2 = {i}.5$ ဖြစ်လျှင်။',
        'ဒြပ်ဆွဲအား ကိန်းသေ $G = 6.674 \\times 10^{-11} \\text{ m}^3/(\\text{kg}\\cdot\\text{s}^2)$ ကို သုံးပြီး ဒြပ်ထုနှစ်ခုကြား ဆွဲငင်အား $F_g = G \\frac{m_1 m_2}{r^2}$ ကို ရှာပါ။'
      ];

      const mathKatexStems = [
        'Evaluate the contour integral $\\oint_C \\frac{e^{z}}{z^2 + {i}^2} dz$ along $|z| = {i} + 1$ using Cauchy’s Residue Theorem: $\\text{Res}(f, z_0) = \\lim_{z \\to z_0} (z - z_0) f(z)$.',
        'Find the eigenvalues of matrix $A = \\begin{pmatrix} {i} & -1 \\\\ 2 & {i} \\end{pmatrix}$ by solving the characteristic equation $\\det(A - \\lambda I) = \\lambda^2 - 2{i}\\lambda + ({i}^2 + 2) = 0$.',
        'Compute the Fourier transform $\\hat{f}(\\omega) = \\frac{1}{\\sqrt{2\\pi}} \\int_{-\\infty}^{+\\infty} e^{-{i} x^2} e^{-i\\omega x} dx = \\frac{1}{\\sqrt{2{i}}} e^{-\\frac{\\omega^2}{4{i}}}$.',
        'Solve the Euler-Lagrange equation $\\frac{\\partial L}{\\partial q} - \\frac{d}{dt}\\left(\\frac{\\partial L}{\\partial \\dot{q}}\\right) = 0$ for Lagrangian $L = \\frac{1}{2}m\\dot{q}^2 - \\frac{1}{2}k q^2 + {i}q$.'
      ];

      const complexSpecialChars = '& < > " \' / \\ \n \r \t \u200B \u1039';

      for (let i = 0; i < TOTAL_QUESTIONS; i++) {
        const bankIndex = i % BANKS_COUNT;
        const currentBank = banks[bankIndex];
        const isBurmese = bankIndex === 0 || bankIndex === 3;

        const stemTemplate = isBurmese
          ? burmeseStems[i % burmeseStems.length]
          : mathKatexStems[i % mathKatexStems.length];

        const questionText =
          stemTemplate.replace(/\{i\}/g, String(i + 1)) +
          ` [Test Ref #${i} ${complexSpecialChars}]`;

        questions.push({
          id: `q_stress_${i}`,
          bankId: currentBank.id,
          serialCode: `Q-${String(i + 1).padStart(5, '0')}`,
          type: i % 4 === 0 ? 'mcq_multi' : 'mcq_single',
          topic: isBurmese ? 'မြန်မာ ရူပဗေဒ အခြေခံ' : 'Analysis & Field Theory',
          difficulty: i % 3 === 0 ? 'challenging' : i % 2 === 0 ? 'exam_level' : 'foundation',
          questionText,
          options: [
            `$\\frac{\\sqrt{${i + 1}\\pi}}{2}$`,
            `$\\int_0^1 x^{${i}} dx = \\frac{1}{${i + 1}}$`,
            `နိယာမ အဖြေ #${i + 1}`,
            `0 J \\quad (${complexSpecialChars})`
          ],
          correctAnswer: `$\\frac{\\sqrt{${i + 1}\\pi}}{2}$`,
          steps: [
            {
              title: `အဆင့် (၁) / Step 1 for #${i + 1}`,
              formula: `\\nabla \\times \\mathbf{B} = \\mu_0 \\mathbf{J} + \\mu_0 \\epsilon_0 \\frac{\\partial \\mathbf{E}}{\\partial t}`,
              explanation: `Maxwell's fourth equation combined with Myanmar script: မက်စ်ဝဲလ်၏ ညီမျှခြင်း #${i + 1}.`
            },
            {
              title: `အဆင့် (၂) / Step 2 for #${i + 1}`,
              formula: `\\oint_{\\partial \\Sigma} \\mathbf{B} \\cdot d\\boldsymbol{\\ell} = \\mu_0 I_{\\text{enc}}`,
              explanation: `Stokes' theorem application with quotes and ampersands: "Ampere's Law" & Flux.`
            }
          ],
          stats: {
            timesSeen: i % 10,
            timesCorrect: i % 8,
            timesWrong: i % 2,
            bookmarked: i % 5 === 0
          },
          createdAt: Date.now() - (TOTAL_QUESTIONS - i) * 1000
        });
      }

      await db.questions.bulkPut(questions);

      // 3. Seed 100 Exam Sessions
      const sessions: ExamSessionRecord[] = [];
      for (let s = 0; s < 100; s++) {
        const bank = banks[s % BANKS_COUNT];
        sessions.push({
          id: `session_stress_${s}`,
          bankId: bank.id,
          bankTitle: bank.title,
          mode: s % 2 === 0 ? 'timed' : 'practice',
          selectionStrategy: 'random',
          timeLimitSec: 1800,
          elapsedSec: 600,
          status: 'completed',
          score: (s % 10) + 1,
          totalQuestions: 10,
          startedAt: Date.now() - (100 - s) * 3600000,
          completedAt: Date.now() - (100 - s) * 3600000 + 1800000,
          items: []
        });
      }
      await db.examSessions.bulkPut(sessions);

      // 4. Seed 200 Review Items (Spaced Repetition)
      const reviewItems: ReviewItemRecord[] = [];
      for (let r = 0; r < 200; r++) {
        reviewItems.push({
          id: `rev_stress_${r}`,
          bankId: banks[r % BANKS_COUNT].id,
          questionId: `q_stress_${r}`,
          ease: 2.5 + (r % 5) * 0.1,
          intervalDays: (r % 30) + 1,
          repetitions: (r % 5) + 1,
          dueAt: Date.now() + r * 86400000,
          lastResult: r % 2 === 0 ? 'correct' : 'wrong',
          createdAt: Date.now() - 1000000
        });
      }
      await db.reviewItems.bulkPut(reviewItems);

      // 5. Seed Learner Memory for all banks
      for (const b of banks) {
        await db.learnerMemory.put({
          bankId: b.id,
          summary: `ကျောင်းသားသည် ${b.title} ဘာသာရပ်တွင် အခြေခံ သဘောတရားများကို ကျွမ်းကျင်စွာ ဖြေဆိုနိုင်သော်လည်း သင်္ချာဆိုင်ရာ ပုံသေနည်း တွက်ချက်မှုများတွင် အနည်းငယ် လေ့ကျင့်ရန် လိုအပ်ပါသည်။`,
          misconceptions: [
            {
              topic: 'Thermodynamics & Motion',
              note: 'Sign error in work done $\\Delta W$ vs heat added $\\Delta Q$. အမှတ်လက္ခဏာ မှားယွင်းတတ်သည်။',
              questionId: 'q_stress_0',
              updatedAt: Date.now()
            }
          ],
          updatedAt: Date.now()
        });
      }

      // 6. Seed 300 Flashcards
      const flashcards: FlashcardRecord[] = [];
      for (let f = 0; f < 300; f++) {
        flashcards.push({
          id: `fc_stress_${f}`,
          bankId: banks[f % BANKS_COUNT].id,
          front: `What is formula #${f + 1}? အမေး #${f + 1}`,
          back: `$E = mc^2$ with $c = 3 \\times 10^8 \\text{ m/s}$ (အဖြေ #${f + 1})`,
          source: 'bank',
          ease: 2.5,
          intervalDays: 1,
          repetitions: 1,
          dueAt: Date.now() + f * 10000,
          lastResult: 'correct',
          createdAt: Date.now()
        });
      }
      await db.flashcards.bulkPut(flashcards);

      // 7. Seed Secondary stores (Chat threads and Artifacts)
      const threads: SerializedChatThread[] = [];
      const artifacts: SerializedArtifact[] = [];
      for (let t = 0; t < 50; t++) {
        threads.push({
          id: `thread_stress_${t}`,
          bankId: banks[t % BANKS_COUNT].id,
          title: `Discussion #${t + 1}: မြန်မာလို ဆွေးနွေးချက် & $\\int f(x)dx$`,
          messages: [
            {
              id: `m_${t}_1`,
              role: 'user',
              content: `Can you explain theorem #${t}? ကူညီပေးပါလား။`
            },
            {
              id: `m_${t}_2`,
              role: 'assistant',
              content: `Here is the explanation for #${t}: $y = mx + c$.`
            }
          ],
          createdAt: Date.now() - 50000,
          updatedAt: Date.now() - 20000
        });
        artifacts.push({
          id: `art_stress_${t}`,
          bankId: banks[t % BANKS_COUNT].id,
          title: `Formula Sheet #${t + 1} - ဇယား #${t + 1}`,
          type: 'cheat_sheet',
          content: `# Formula Sheet #${t + 1}\n\n- $F = ma$\n- $E = \\frac{1}{2}mv^2$\n- မြန်မာ အညွှန်း`,
          createdAt: Date.now()
        });
      }
      await db.chatThreads.bulkPut(threads);
      await db.artifacts.bulkPut(artifacts);

      // Verify pre-export database state
      expect(await db.questionBanks.count()).toBe(5);
      expect(await db.questions.count()).toBe(TOTAL_QUESTIONS);
      expect(await db.examSessions.count()).toBe(100);
      expect(await db.reviewItems.count()).toBe(200);
      expect(await db.learnerMemory.count()).toBe(5);
      expect(await db.flashcards.count()).toBe(300);
      expect(await db.chatThreads.count()).toBe(50);
      expect(await db.artifacts.count()).toBe(50);

      // 8. MEASURE SERIALIZATION TIME & FIDELITY
      const startExport = performance.now();
      const backupPayload = await createFullBackupPayload(db);
      const exportElapsed = performance.now() - startExport;

      // Telemetry & envelope checks
      expect(backupPayload.meta.stats.questionBanksCount).toBe(5);
      expect(backupPayload.meta.stats.questionsCount).toBe(TOTAL_QUESTIONS);
      expect(backupPayload.meta.stats.examSessionsCount).toBe(100);
      expect(backupPayload.meta.stats.reviewItemsCount).toBe(200);
      expect(backupPayload.meta.stats.learnerMemoryCount).toBe(5);
      expect(backupPayload.meta.stats.flashcardsCount).toBe(300);
      expect(backupPayload.meta.stats.chatThreadsCount).toBe(50);
      expect(backupPayload.meta.stats.artifactsCount).toBe(50);
      expect(exportElapsed).toBeLessThan(4000); // Must serialize within reasonable latency (<4s)

      // 9. STRINGIFY & PARSE ROUND TRIP (Simulate disk write and read)
      const jsonText = JSON.stringify(backupPayload);
      expect(jsonText.length).toBeGreaterThan(1_500_000); // Over 1.5MB of rich JSON
      const parsedPayload: PracticeExamBackupPayload = JSON.parse(jsonText);

      // Verify checksum verification passes on round-tripped payload
      const recomputedChecksum = await computePayloadChecksum(parsedPayload.data);
      expect(recomputedChecksum).toBe(parsedPayload.meta.checksum);

      // 10. SIMULATE DISASTER RECOVERY (Wipe database and restore 100%)
      await db.clearAll();
      expect(await db.questions.count()).toBe(0);
      expect(await db.questionBanks.count()).toBe(0);

      const startRestore = performance.now();
      const restoreReport = await restoreDexieDatabase(db, parsedPayload, 'overwrite');
      const restoreElapsed = performance.now() - startRestore;

      expect(restoreReport.restoredCounts.questionBanks).toBe(5);
      expect(restoreReport.restoredCounts.questions).toBe(TOTAL_QUESTIONS);
      expect(restoreReport.restoredCounts.examSessions).toBe(100);
      expect(restoreReport.restoredCounts.reviewItems).toBe(200);
      expect(restoreReport.restoredCounts.learnerMemory).toBe(5);
      expect(restoreReport.restoredCounts.flashcards).toBe(300);
      expect(restoreReport.restoredCounts.chatThreads).toBe(50);
      expect(restoreReport.restoredCounts.artifacts).toBe(50);
      expect(restoreElapsed).toBeLessThan(4000);

      // 11. DEEP EMPIRICAL SAMPLE VERIFICATION (Spot check indices 0, 299, 599, 899, 1199)
      const sampleIndices = [0, 299, 599, 899, 1199];
      for (const idx of sampleIndices) {
        const originalQ = questions[idx];
        const restoredQ = await db.questions.get(originalQ.id);

        expect(restoredQ).toBeDefined();
        expect(restoredQ!.questionText).toBe(originalQ.questionText);
        expect(restoredQ!.correctAnswer).toBe(originalQ.correctAnswer);
        expect(restoredQ!.options).toEqual(originalQ.options);
        expect(restoredQ!.steps).toEqual(originalQ.steps);
        expect(restoredQ!.stats).toEqual(originalQ.stats);

        // Verify Burmese characters survived exactly without Unicode normalization or corruption
        if (idx === 0) {
          expect(restoredQ!.questionText).toContain('နယူတန်၏ ဒုတိယရွေ့လျားမှု နိယာမအရ');
          expect(restoredQ!.steps[0].explanation).toContain('မက်စ်ဝဲလ်၏ ညီမျှခြင်း');
        }
      }

      // Verify Burmese Learner Memory survived
      const restoredMemory = await db.learnerMemory.get('bank_physics_my');
      expect(restoredMemory).toBeDefined();
      expect(restoredMemory!.summary).toContain('ကျောင်းသားသည် အထက်တန်း ရူပဗေဒ မေးခွန်းတွဲများ');
      expect(restoredMemory!.misconceptions[0].note).toContain('အမှတ်လက္ခဏာ မှားယွင်းတတ်သည်။');
    });
  });

  // =========================================================================
  // CHALLENGE 2: Atomic Transaction Rollback under Simulated Write Failures
  // =========================================================================
  describe('Challenge 2: Atomic Transaction Rollback under Simulated Write Failures', () => {
    it('2.1: rolls back completely when questions.bulkPut fails mid-transaction, leaving original data 100% intact', async () => {
      // 1. Seed original database with 3 banks and 10 questions
      await db.seedRealisticDataset();
      const initialBanks = await db.questionBanks.toArray();
      const initialQuestions = await db.questions.toArray();
      const initialSessions = await db.examSessions.toArray();
      const initialSettings = await db.settings.toArray();

      expect(initialBanks.length).toBeGreaterThan(0);
      expect(initialQuestions.length).toBeGreaterThan(0);

      // 2. Prepare a backup payload to restore
      const payload = await createFullBackupPayload(db);

      // Mutate payload questions to verify they don't leak, and recompute checksum so it passes integrity check
      payload.data.questions[0].questionText = 'NEW_LEAKED_QUESTION_TEXT';
      payload.meta.checksum = await computePayloadChecksum(payload.data);

      // 3. Inject simulated failure into questions.bulkPut
      const origBulkPut = db.questions.bulkPut.bind(db.questions);
      db.questions.bulkPut = async () => {
        throw new Error('EMPIRICAL_SIMULATED_DISK_IO_FAILURE_ON_QUESTIONS');
      };

      try {
        await expect(restoreDexieDatabase(db, payload, 'overwrite')).rejects.toThrow(
          'EMPIRICAL_SIMULATED_DISK_IO_FAILURE_ON_QUESTIONS'
        );
      } finally {
        db.questions.bulkPut = origBulkPut;
      }

      // 4. CRITICAL EMPIRICAL PROOF: All tables must retain their PRE-TRANSACTION state!
      const afterBanks = await db.questionBanks.toArray();
      const afterQuestions = await db.questions.toArray();
      const afterSessions = await db.examSessions.toArray();
      const afterSettings = await db.settings.toArray();

      expect(afterBanks).toHaveLength(initialBanks.length);
      expect(afterQuestions).toHaveLength(initialQuestions.length);
      expect(afterSessions).toHaveLength(initialSessions.length);
      expect(afterSettings).toHaveLength(initialSettings.length);

      // Verify the clear() that happened before bulkPut was rolled back
      expect(afterBanks[0].id).toBe(initialBanks[0].id);
      expect(afterQuestions[0].questionText).toBe(initialQuestions[0].questionText);
      expect(afterQuestions[0].questionText).not.toBe('NEW_LEAKED_QUESTION_TEXT');
    });

    it('2.2: rolls back completely when examSessions.bulkPut fails after questionBanks and questions have succeeded', async () => {
      await db.seedRealisticDataset();
      const initialBanks = await db.questionBanks.toArray();
      const initialQuestions = await db.questions.toArray();

      const payload = await createFullBackupPayload(db);

      // Inject simulated failure on examSessions.bulkPut (called AFTER questionBanks and questions)
      const origBulkPut = db.examSessions.bulkPut.bind(db.examSessions);
      db.examSessions.bulkPut = async () => {
        throw new Error('EMPIRICAL_SIMULATED_FAILURE_ON_EXAM_SESSIONS');
      };

      try {
        await expect(restoreDexieDatabase(db, payload, 'overwrite')).rejects.toThrow(
          'EMPIRICAL_SIMULATED_FAILURE_ON_EXAM_SESSIONS'
        );
      } finally {
        db.examSessions.bulkPut = origBulkPut;
      }

      // Assert rollback: questionBanks and questions were NOT committed despite succeeding earlier in callback
      const afterBanks = await db.questionBanks.toArray();
      const afterQuestions = await db.questions.toArray();
      expect(afterBanks).toHaveLength(initialBanks.length);
      expect(afterQuestions).toHaveLength(initialQuestions.length);
      expect(afterBanks[0].id).toBe(initialBanks[0].id);
    });

    it('2.3: rolls back completely when settings.put fails at the final step of the transaction', async () => {
      await db.seedRealisticDataset();
      const initialBanks = await db.questionBanks.toArray();
      const initialSettings = await db.settings.get('default');

      const payload = await createFullBackupPayload(db);

      // Inject failure on settings.put (very last operation in Dexie transaction)
      const origPut = db.settings.put.bind(db.settings);
      db.settings.put = async () => {
        throw new Error('EMPIRICAL_SIMULATED_FAILURE_ON_SETTINGS_PUT');
      };

      try {
        await expect(restoreDexieDatabase(db, payload, 'overwrite')).rejects.toThrow(
          'EMPIRICAL_SIMULATED_FAILURE_ON_SETTINGS_PUT'
        );
      } finally {
        db.settings.put = origPut;
      }

      // Assert complete rollback: tables are not wiped, settings intact
      const afterBanks = await db.questionBanks.toArray();
      const afterSettings = await db.settings.get('default');
      expect(afterBanks).toHaveLength(initialBanks.length);
      expect(afterSettings).toEqual(initialSettings);
    });

    it('2.4: rolls back completely during merge strategy if an item insertion throws mid-loop', async () => {
      await db.clearAll();

      // Pre-seed local database with 5 questions
      const localQuestions: QuestionRecord[] = [];
      for (let i = 0; i < 5; i++) {
        localQuestions.push({
          id: `local_q_${i}`,
          bankId: 'bank_local',
          serialCode: `LQ-${i}`,
          type: 'mcq_single',
          topic: 'Local Topic',
          difficulty: 'foundation',
          questionText: `Local Question #${i}`,
          options: ['A', 'B'],
          correctAnswer: 'A',
          steps: [],
          stats: { ...defaultQuestionStats },
          createdAt: 1000 + i
        });
      }
      await db.questions.bulkPut(localQuestions);
      expect(await db.questions.count()).toBe(5);

      // Create backup with 5 local questions PLUS 5 new questions to merge
      const newQuestions: QuestionRecord[] = [];
      for (let j = 0; j < 5; j++) {
        newQuestions.push({
          id: `new_q_${j}`,
          bankId: 'bank_local',
          serialCode: `NQ-${j}`,
          type: 'mcq_single',
          topic: 'New Topic',
          difficulty: 'exam_level',
          questionText: `New Question #${j}`,
          options: ['C', 'D'],
          correctAnswer: 'C',
          steps: [],
          stats: { ...defaultQuestionStats },
          createdAt: 2000 + j
        });
      }

      const payload = await createFullBackupPayload(db);
      payload.data.questions = [...localQuestions, ...newQuestions];
      payload.meta.checksum = await computePayloadChecksum(payload.data);

      // Inject failure on the 3rd new question insertion
      let putCallCount = 0;
      const origPut = db.questions.put.bind(db.questions);
      db.questions.put = async (item: any) => {
        putCallCount++;
        if (item.id === 'new_q_2') {
          throw new Error('SIMULATED_MERGE_FAILURE_ON_NEW_Q_2');
        }
        return origPut(item);
      };

      try {
        await expect(restoreDexieDatabase(db, payload, { strategy: 'merge' })).rejects.toThrow(
          'SIMULATED_MERGE_FAILURE_ON_NEW_Q_2'
        );
      } finally {
        db.questions.put = origPut;
      }

      expect(putCallCount).toBeGreaterThan(0);

      // Assert rollback: none of the new questions (new_q_0, new_q_1) leaked into the DB
      const remainingQuestions = await db.questions.toArray();
      expect(remainingQuestions).toHaveLength(5);
      const remainingIds = new Set(remainingQuestions.map((q) => q.id));
      expect(remainingIds.has('new_q_0')).toBe(false);
      expect(remainingIds.has('new_q_1')).toBe(false);
      expect(remainingIds.has('local_q_0')).toBe(true);
      expect(remainingIds.has('local_q_4')).toBe(true);
    });
  });

  // =========================================================================
  // CHALLENGE 3: Differential Restore (Merge vs Overwrite) & Zero Data Loss
  // =========================================================================
  describe('Challenge 3: Differential Restore (Merge vs Overwrite) & Zero Data Loss', () => {
    it('3.1: Merge strategy preserves all local user modifications and statistics while importing non-colliding records', async () => {
      await db.clearAll();

      // Local state: Bank A with locally edited description and question Q1 with 45 correct answers
      const bankA_local: QuestionBankRecord = {
        id: 'bank_A',
        code: 'PHYS-101',
        title: 'Local Custom Title: Modern Physics',
        subject: 'Physics',
        description: 'Locally edited notes that must NEVER be overwritten!',
        outputLanguage: 'bilingual',
        sourceSummary: 'Local Notes',
        questionCount: 2,
        parametricCount: 0,
        createdAt: 1000,
        updatedAt: 5000 // newer local timestamp
      };

      const q1_local: QuestionRecord = {
        id: 'q_shared_1',
        bankId: 'bank_A',
        serialCode: 'Q-01',
        type: 'mcq_single',
        topic: 'Relativity',
        difficulty: 'challenging',
        questionText: 'Local Question 1: What is $\\gamma$?',
        options: ['1', '2', '3'],
        correctAnswer: '1',
        steps: [],
        stats: {
          timesSeen: 50,
          timesCorrect: 45,
          timesWrong: 5,
          bookmarked: true,
          lastAttemptedAt: 999999
        },
        createdAt: 1000
      };

      const q2_local_only: QuestionRecord = {
        id: 'q_local_only_2',
        bankId: 'bank_A',
        serialCode: 'Q-02',
        type: 'mcq_single',
        topic: 'Relativity',
        difficulty: 'foundation',
        questionText: 'Local-only Question 2',
        options: ['A', 'B'],
        correctAnswer: 'A',
        steps: [],
        stats: { ...defaultQuestionStats },
        createdAt: 1500
      };

      const session_local: ExamSessionRecord = {
        id: 'session_local_1',
        bankId: 'bank_A',
        bankTitle: bankA_local.title,
        mode: 'timed',
        selectionStrategy: 'random',
        timeLimitSec: 1800,
        elapsedSec: 600,
        status: 'completed',
        score: 10,
        totalQuestions: 10,
        startedAt: 1000,
        completedAt: 2000,
        items: []
      };

      const memory_local: LearnerMemoryRecord = {
        bankId: 'bank_A',
        summary: 'Local memory: Student mastered time dilation.',
        misconceptions: [
          {
            topic: 'Relativity',
            note: 'Local misconception note',
            questionId: 'q_shared_1',
            updatedAt: 5000
          }
        ],
        updatedAt: 5000
      };

      const flashcard_local: FlashcardRecord = {
        id: 'fc_shared_1',
        bankId: 'bank_A',
        front: 'Local Flashcard Front',
        back: 'Local Flashcard Back',
        source: 'manual',
        ease: 3.2, // customized SM-2 ease
        intervalDays: 14,
        repetitions: 5,
        dueAt: 9000000,
        lastResult: 'correct',
        createdAt: 1000
      };

      const thread_local: SerializedChatThread = {
        id: 'thread_shared_1',
        bankId: 'bank_A',
        title: 'Local Chat Thread',
        messages: [{ id: 'm_local', role: 'user', content: 'Local question' }],
        createdAt: 1000,
        updatedAt: 5000
      };

      const artifact_local: SerializedArtifact = {
        id: 'art_shared_1',
        bankId: 'bank_A',
        title: 'Local Artifact',
        type: 'notes',
        content: '# Local Notes',
        createdAt: 1000
      };

      const settings_local = {
        id: 'default',
        preferredModel: 'anthropic/claude-3.5-sonnet',
        defaultOutputLanguage: 'bilingual' as const,
        defaultExamDurationMinutes: 45,
        encryptedOpenRouterKey: {
          algorithm: 'AES-256-GCM-NonExtractable' as const,
          ivBase64: 'LOCAL_IV',
          ciphertextBase64: 'LOCAL_CIPHER',
          maskedPreview: 'sk-or-••••9999',
          updatedAt: 5000
        }
      };

      await db.questionBanks.put(bankA_local);
      await db.questions.put(q1_local);
      await db.questions.put(q2_local_only);
      await db.examSessions.put(session_local);
      await db.learnerMemory.put(memory_local);
      await db.flashcards.put(flashcard_local);
      await db.chatThreads.put(thread_local);
      await db.artifacts.put(artifact_local);
      await db.settings.put(settings_local);

      // Now create cloud backup with modified bank_A and new bank_B
      const bankA_cloud: QuestionBankRecord = {
        id: 'bank_A',
        code: 'PHYS-101',
        title: 'Old Cloud Title: Classical Physics',
        subject: 'Physics',
        description: 'Old cloud description that must be ignored in merge!',
        outputLanguage: 'en',
        sourceSummary: 'Cloud Source',
        questionCount: 1,
        parametricCount: 0,
        createdAt: 500,
        updatedAt: 600
      };

      const bankB_cloud: QuestionBankRecord = {
        id: 'bank_B',
        code: 'CHEM-201',
        title: 'New Cloud Bank: Chemistry',
        subject: 'Chemistry',
        description: 'Brand new cloud bank that should be imported',
        outputLanguage: 'en',
        sourceSummary: 'Cloud Source',
        questionCount: 1,
        parametricCount: 0,
        createdAt: 700,
        updatedAt: 700
      };

      const q1_cloud: QuestionRecord = {
        id: 'q_shared_1',
        bankId: 'bank_A',
        serialCode: 'Q-01',
        type: 'mcq_single',
        topic: 'Relativity',
        difficulty: 'foundation',
        questionText: 'Old Cloud Question 1',
        options: ['X', 'Y'],
        correctAnswer: 'X',
        steps: [],
        stats: { ...defaultQuestionStats }, // Zero stats in cloud!
        createdAt: 500
      };

      const q3_cloud_only: QuestionRecord = {
        id: 'q_cloud_only_3',
        bankId: 'bank_B',
        serialCode: 'Q-03',
        type: 'mcq_single',
        topic: 'Organic',
        difficulty: 'exam_level',
        questionText: 'Cloud-only Question 3',
        options: ['Z', 'W'],
        correctAnswer: 'Z',
        steps: [],
        stats: { ...defaultQuestionStats },
        createdAt: 700
      };

      const session_cloud: ExamSessionRecord = {
        id: 'session_cloud_2',
        bankId: 'bank_B',
        bankTitle: bankB_cloud.title,
        mode: 'practice',
        selectionStrategy: 'random',
        timeLimitSec: 1800,
        elapsedSec: 600,
        status: 'completed',
        score: 5,
        totalQuestions: 5,
        startedAt: 600,
        completedAt: 700,
        items: []
      };

      const memory_cloud_bankA: LearnerMemoryRecord = {
        bankId: 'bank_A',
        summary: 'Old cloud memory that must be ignored.',
        misconceptions: [],
        updatedAt: 600
      };

      const memory_cloud_bankB: LearnerMemoryRecord = {
        bankId: 'bank_B',
        summary: 'New cloud memory for bank B.',
        misconceptions: [],
        updatedAt: 700
      };

      const flashcard_cloud: FlashcardRecord = {
        id: 'fc_shared_1',
        bankId: 'bank_A',
        front: 'Old Cloud FC',
        back: 'Old Cloud Back',
        source: 'bank',
        ease: 2.5,
        intervalDays: 1,
        repetitions: 1,
        dueAt: 1000,
        lastResult: 'wrong',
        createdAt: 500
      };

      const flashcard_new_cloud: FlashcardRecord = {
        id: 'fc_cloud_2',
        bankId: 'bank_B',
        front: 'New Cloud FC Front',
        back: 'New Cloud FC Back',
        source: 'bank',
        ease: 2.5,
        intervalDays: 1,
        repetitions: 1,
        dueAt: 800,
        lastResult: null,
        createdAt: 700
      };

      const thread_cloud: SerializedChatThread = {
        id: 'thread_shared_1',
        bankId: 'bank_A',
        title: 'Old Cloud Thread Title',
        messages: [{ id: 'm_cloud', role: 'user', content: 'Cloud question' }],
        createdAt: 500,
        updatedAt: 600
      };

      const thread_new_cloud: SerializedChatThread = {
        id: 'thread_cloud_2',
        bankId: 'bank_B',
        title: 'New Cloud Thread',
        messages: [{ id: 'm_cloud_2', role: 'user', content: 'Cloud question 2' }],
        createdAt: 700,
        updatedAt: 700
      };

      const artifact_cloud: SerializedArtifact = {
        id: 'art_shared_1',
        bankId: 'bank_A',
        title: 'Old Cloud Artifact',
        type: 'notes',
        content: '# Old Cloud Content',
        createdAt: 500
      };

      const artifact_new_cloud: SerializedArtifact = {
        id: 'art_cloud_2',
        bankId: 'bank_B',
        title: 'New Cloud Artifact',
        type: 'guide',
        content: '# New Cloud Guide',
        createdAt: 700
      };

      const cloudData = {
        questionBanks: [bankA_cloud, bankB_cloud],
        questions: [q1_cloud, q3_cloud_only],
        examSessions: [session_cloud],
        reviewItems: [],
        learnerMemory: [memory_cloud_bankA, memory_cloud_bankB],
        flashcards: [flashcard_cloud, flashcard_new_cloud],
        settings: {
          id: 'default' as const,
          preferredModel: 'openai/gpt-4o',
          defaultOutputLanguage: 'en' as const,
          defaultExamDurationMinutes: 15,
          hasConfiguredKey: true
        },
        chatThreads: [thread_cloud, thread_new_cloud],
        artifacts: [artifact_cloud, artifact_new_cloud]
      };

      const cloudPayload: PracticeExamBackupPayload = {
        meta: {
          formatVersion: 1,
          appVersion: '1.0.0',
          dexieSchemaVersion: 5,
          exportedAt: 700,
          exportedAtIso: new Date(700).toISOString(),
          appName: 'PracticeExam',
          checksum: await computePayloadChecksum(cloudData),
          stats: {
            questionBanksCount: 2,
            questionsCount: 2,
            examSessionsCount: 1,
            reviewItemsCount: 0,
            learnerMemoryCount: 2,
            flashcardsCount: 2,
            chatThreadsCount: 2,
            artifactsCount: 2,
            settingsIncluded: true
          }
        },
        data: cloudData
      };

      // EXECUTE DIFFERENTIAL RESTORE WITH MERGE STRATEGY
      await restoreDexieDatabase(db, cloudPayload, { strategy: 'merge' });

      // =========================================================
      // EMPIRICAL VERIFICATION: ZERO DATA LOSS ON COLLISION
      // =========================================================

      // 1. Bank A must preserve local title and description
      const bankA = await db.questionBanks.get('bank_A');
      expect(bankA?.title).toBe('Local Custom Title: Modern Physics');
      expect(bankA?.description).toBe('Locally edited notes that must NEVER be overwritten!');

      // Bank B must be newly inserted
      const bankB = await db.questionBanks.get('bank_B');
      expect(bankB?.title).toBe('New Cloud Bank: Chemistry');

      // 2. Question Q1 must preserve local question text, difficulty, and 45 correct answers stats!
      const q1 = await db.questions.get('q_shared_1');
      expect(q1?.questionText).toBe('Local Question 1: What is $\\gamma$?');
      expect(q1?.difficulty).toBe('challenging');
      expect(q1?.stats.timesSeen).toBe(50);
      expect(q1?.stats.timesCorrect).toBe(45);
      expect(q1?.stats.bookmarked).toBe(true);

      // Question Q2 (local only) must STILL be in the database
      const q2 = await db.questions.get('q_local_only_2');
      expect(q2).toBeDefined();

      // Question Q3 (cloud only) must be added
      const q3 = await db.questions.get('q_cloud_only_3');
      expect(q3).toBeDefined();
      expect(q3?.questionText).toBe('Cloud-only Question 3');

      // 3. Exam sessions: local session_1 kept, cloud session_2 added
      expect(await db.examSessions.count()).toBe(2);
      expect(await db.examSessions.get('session_local_1')).toBeDefined();
      expect(await db.examSessions.get('session_cloud_2')).toBeDefined();

      // 4. Learner Memory: Bank A keeps local summary and misconceptions; Bank B added
      const memA = await db.learnerMemory.get('bank_A');
      expect(memA?.summary).toBe('Local memory: Student mastered time dilation.');
      expect(memA?.misconceptions).toHaveLength(1);
      const memB = await db.learnerMemory.get('bank_B');
      expect(memB?.summary).toBe('New cloud memory for bank B.');

      // 5. Flashcards: FC1 keeps local SM-2 ease (3.2) and interval (14 days); FC2 added
      const fc1 = await db.flashcards.get('fc_shared_1');
      expect(fc1?.front).toBe('Local Flashcard Front');
      expect(fc1?.ease).toBe(3.2);
      expect(fc1?.intervalDays).toBe(14);
      expect(fc1?.repetitions).toBe(5);
      expect(await db.flashcards.get('fc_cloud_2')).toBeDefined();

      // 6. Secondary stores: threads and artifacts
      const thread1 = await db.chatThreads.get('thread_shared_1');
      expect(thread1?.title).toBe('Local Chat Thread');
      expect(await db.chatThreads.get('thread_cloud_2')).toBeDefined();

      const art1 = await db.artifacts.get('art_shared_1');
      expect(art1?.title).toBe('Local Artifact');
      expect(await db.artifacts.get('art_cloud_2')).toBeDefined();

      // 7. Settings: local model ('anthropic/claude-3.5-sonnet') and local encrypted key preserved!
      const currentSettings = await db.settings.get('default');
      expect(currentSettings.preferredModel).toBe('anthropic/claude-3.5-sonnet');
      expect(currentSettings.defaultExamDurationMinutes).toBe(45);
      expect(currentSettings.encryptedOpenRouterKey).toEqual(settings_local.encryptedOpenRouterKey);
    });

    it('3.2: Overwrite strategy cleanly replaces all application tables while strictly preserving device WebCrypto key envelope', async () => {
      await db.seedRealisticDataset();

      // Seed local device key
      const deviceMasterKey = {
        algorithm: 'AES-256-GCM-NonExtractable' as const,
        ivBase64: 'DEVICE_IV_SPECIFIC_TO_HARDWARE',
        ciphertextBase64: 'DEVICE_CIPHERTEXT',
        maskedPreview: 'sk-or-••••7777',
        updatedAt: 123456
      };
      await db.settings.put({
        id: 'default',
        preferredModel: 'google/gemini-2.5-flash',
        defaultOutputLanguage: 'bilingual',
        defaultExamDurationMinutes: 30,
        encryptedOpenRouterKey: deviceMasterKey
      });

      // Prepare an incoming backup payload from another laptop
      const freshCloudData = {
        questionBanks: [
          {
            id: 'bank_cloud_overwrite',
            code: 'OVERWRITE-99',
            title: 'Overwritten Bank',
            subject: 'History',
            description: 'New history bank',
            outputLanguage: 'en' as const,
            sourceSummary: 'History text',
            questionCount: 1,
            parametricCount: 0,
            createdAt: 1000,
            updatedAt: 1000
          }
        ],
        questions: [],
        examSessions: [],
        reviewItems: [],
        learnerMemory: [],
        flashcards: [],
        settings: {
          id: 'default' as const,
          preferredModel: 'meta-llama/llama-3.3-70b-instruct',
          defaultOutputLanguage: 'en' as const,
          defaultExamDurationMinutes: 50,
          hasConfiguredKey: true
        },
        chatThreads: [],
        artifacts: []
      };

      const overwritePayload: PracticeExamBackupPayload = {
        meta: {
          formatVersion: 1,
          appVersion: '1.0.0',
          dexieSchemaVersion: 5,
          exportedAt: Date.now(),
          exportedAtIso: new Date().toISOString(),
          appName: 'PracticeExam',
          checksum: await computePayloadChecksum(freshCloudData),
          stats: {
            questionBanksCount: 1,
            questionsCount: 0,
            examSessionsCount: 0,
            reviewItemsCount: 0,
            learnerMemoryCount: 0,
            flashcardsCount: 0,
            chatThreadsCount: 0,
            artifactsCount: 0,
            settingsIncluded: true
          }
        },
        data: freshCloudData
      };

      await restoreDexieDatabase(db, overwritePayload, 'overwrite');

      // Verify all tables were cleanly overwritten
      const banks = await db.questionBanks.toArray();
      expect(banks).toHaveLength(1);
      expect(banks[0].id).toBe('bank_cloud_overwrite');
      expect(await db.questions.count()).toBe(0);

      // Verify settings took the backup's preferredModel
      const settings = await db.settings.get('default');
      expect(settings.preferredModel).toBe('meta-llama/llama-3.3-70b-instruct');
      expect(settings.defaultExamDurationMinutes).toBe(50);

      // CRITICAL SECURITY ASSERTION: The device's local encrypted OpenRouter key envelope was PRESERVED!
      expect(settings.encryptedOpenRouterKey).toEqual(deviceMasterKey);
    });
  });

  // =========================================================================
  // CHALLENGE 4: Cryptographic SHA-256 Tamper Rejection across Nodes
  // =========================================================================
  describe('Challenge 4: Cryptographic SHA-256 Tamper Rejection across Nodes', () => {
    it('4.1: rejects payload when 1 character of questionText is altered', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      // Tamper: change 1 character in questionText
      payload.data.questions[0].questionText += '!';

      await expect(restoreDexieDatabase(db, payload)).rejects.toThrow(
        /Integrity check failed: Checksum mismatch/
      );
    });

    it('4.2: rejects payload when options array is mutated or reordered', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      // Tamper: reverse options array
      payload.data.questions[0].options.reverse();

      await expect(restoreDexieDatabase(db, payload)).rejects.toThrow(
        /Integrity check failed: Checksum mismatch/
      );
    });

    it('4.3: rejects payload when exam session score is maliciously elevated', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      // Tamper: elevate score from 3 to 100
      payload.data.examSessions[0].score = 100;

      await expect(restoreDexieDatabase(db, payload)).rejects.toThrow(
        /Integrity check failed: Checksum mismatch/
      );
    });

    it('4.4: rejects payload when an unhashed flashcard is injected', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      // Tamper: inject an extra flashcard into data
      payload.data.flashcards.push({
        id: 'fc_injected_cheat',
        bankId: 'bank_physics_101',
        front: 'Cheat front',
        back: 'Cheat back',
        source: 'manual',
        ease: 2.5,
        intervalDays: 1,
        repetitions: 1,
        dueAt: 1000,
        lastResult: null,
        createdAt: 1000
      });

      await expect(restoreDexieDatabase(db, payload)).rejects.toThrow(
        /Integrity check failed: Checksum mismatch/
      );
    });

    it('4.5: rejects payload when checksum hex string is modified by a single character', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      // Flip 1 character in checksum hex
      const lastChar = payload.meta.checksum.slice(-1);
      const flipped = lastChar === 'a' ? 'b' : 'a';
      payload.meta.checksum = payload.meta.checksum.slice(0, -1) + flipped;

      await expect(restoreDexieDatabase(db, payload)).rejects.toThrow(
        /Integrity check failed: Checksum mismatch/
      );
    });

    it('4.6: respects skipChecksumVerification when explicitly requested for recovery of legacy/unhashed payloads', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      // Tamper data
      payload.data.questions[0].questionText = 'INTENTIONALLY_ALTERED_FOR_RECOVERY';

      // Bypass verification
      const report = await restoreDexieDatabase(db, payload, {
        strategy: 'overwrite',
        skipChecksumVerification: true
      });

      expect(report.restoredCounts.questions).toBe(3);
      const restored = await db.questions.get(payload.data.questions[0].id);
      expect(restored?.questionText).toBe('INTENTIONALLY_ALTERED_FOR_RECOVERY');
    });

    it('4.7: validateBackupPayload rejects payloads with missing or non-string checksums', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      // Missing checksum
      (payload.meta as any).checksum = undefined;
      const res1 = validateBackupPayload(payload);
      expect(res1.valid).toBe(false);
      expect(res1.errors.some((e) => e.includes('checksum'))).toBe(true);

      // Empty string checksum
      payload.meta.checksum = '';
      const res2 = validateBackupPayload(payload);
      expect(res2.valid).toBe(false);
      expect(res2.errors.some((e) => e.includes('checksum'))).toBe(true);
    });

    it('4.8: respects custom targetDb passed as 3rd argument in restoreDexieDatabase(payload, options, customDb)', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      const customIsolatedDb = new MockPracticeExamDB();
      expect(await customIsolatedDb.questions.count()).toBe(0);

      // Call signature used by RestoreModal: restoreDexieDatabase(payload, options, customDb)
      const report = await restoreDexieDatabase(
        payload,
        { strategy: 'overwrite' },
        customIsolatedDb
      );

      expect(report.restoredCounts.questions).toBe(3);
      expect(await customIsolatedDb.questions.count()).toBe(3);
      expect(await customIsolatedDb.questionBanks.count()).toBe(1);
    });
  });
});
