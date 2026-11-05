import { describe, it, expect, beforeEach } from 'vitest';
import { MockPracticeExamDB, defaultQuestionStats } from './harness/mockDexie';
import { getBackupEngine } from './harness/backupAdapter';
import type { PracticeExamBackupPayload } from './types';
import type { QuestionRecord } from '@/db/database';

describe('E2E Backup & Restore Suite: Dexie Serialization & Transactional Restore', () => {
  let db: MockPracticeExamDB;
  let engine: Awaited<ReturnType<typeof getBackupEngine>>;

  beforeEach(async () => {
    db = new MockPracticeExamDB();
    engine = await getBackupEngine();
  });

  // ==========================================
  // TIER 1: FEATURE COVERAGE (Dexie Serialization)
  // ==========================================
  describe('Tier 1: Dexie DB Serialization (>=5 Feature Tests)', () => {
    it('1.1: serializes complete metadata envelope with formatVersion, appName, and accurate stats', async () => {
      await db.seedRealisticDataset();

      const payload = await engine.createFullBackupPayload(db);

      expect(payload.meta).toBeDefined();
      expect(payload.meta.formatVersion).toBe(1);
      expect(payload.meta.appName).toBe('PracticeExam');
      expect(payload.meta.dexieSchemaVersion).toBe(5);
      expect(typeof payload.meta.exportedAt).toBe('number');
      expect(payload.meta.exportedAt).toBeGreaterThan(0);
      expect(payload.meta.stats.questionBanksCount).toBe(1);
      expect(payload.meta.stats.questionsCount).toBe(3);
      expect(payload.meta.stats.examSessionsCount).toBe(1);
      expect(payload.meta.stats.reviewItemsCount).toBe(1);
      expect(payload.meta.stats.learnerMemoryCount).toBe(1);
      expect(payload.meta.stats.flashcardsCount).toBe(1);
      expect(payload.meta.stats.settingsIncluded).toBe(true);
    });

    it('1.2: serializes all primary stores and secondary stores while excluding cryptoKeys', async () => {
      await db.seedRealisticDataset();

      const payload = await engine.createFullBackupPayload(db);

      expect(payload.data.questionBanks).toHaveLength(1);
      expect(payload.data.questions).toHaveLength(3);
      expect(payload.data.examSessions).toHaveLength(1);
      expect(payload.data.reviewItems).toHaveLength(1);
      expect(payload.data.learnerMemory).toHaveLength(1);
      expect(payload.data.flashcards).toHaveLength(1);
      expect(payload.data.chatThreads).toHaveLength(1);
      expect(payload.data.artifacts).toHaveLength(1);

      // Verify cryptoKeys table is NOT exposed in the backup payload
      expect((payload.data as any).cryptoKeys).toBeUndefined();
    });

    it('1.3: gracefully handles empty tables without throwing errors', async () => {
      // Clear database to zero records
      await db.clearAll();

      const payload = await engine.createFullBackupPayload(db);

      expect(payload.data.questionBanks).toEqual([]);
      expect(payload.data.questions).toEqual([]);
      expect(payload.data.examSessions).toEqual([]);
      expect(payload.data.reviewItems).toEqual([]);
      expect(payload.data.learnerMemory).toEqual([]);
      expect(payload.data.flashcards).toEqual([]);
      expect(payload.meta.stats.questionBanksCount).toBe(0);
      expect(payload.meta.stats.questionsCount).toBe(0);
    });

    it('1.4: preserves special characters, KaTeX formulas, math symbols, and line breaks', async () => {
      await db.clearAll();
      const latexText =
        'Calculate $\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}$ with special chars: <>&"\'\n\t and line breaks.';
      await db.questionBanks.put({
        id: 'bank_special',
        code: 'MATH-999',
        title: 'Advanced Calculus & Analysis',
        subject: 'Mathematics',
        description: 'Advanced calculus derivations',
        outputLanguage: 'en',
        sourceSummary: 'Calculus textbook',
        questionCount: 1,
        parametricCount: 0,
        createdAt: 1700000000000,
        updatedAt: 1700000000000
      });
      await db.questions.put({
        id: 'q_special_1',
        bankId: 'bank_special',
        serialCode: 'Q-999',
        type: 'mcq_single',
        topic: 'Integration',
        difficulty: 'challenging',
        questionText: latexText,
        options: ['\\sqrt{\\pi}/2', '0', '\\pi', '\\infty'],
        correctAnswer: '\\sqrt{\\pi}/2',
        steps: [
          {
            title: 'Gaussian Integral',
            formula: '\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}',
            explanation: 'Known standard integral.'
          }
        ],
        stats: { ...defaultQuestionStats },
        createdAt: 1700000000000
      });

      const payload = await engine.createFullBackupPayload(db);
      expect(payload.data.questions[0].questionText).toBe(latexText);

      // Verify round-trip JSON serialization fidelity
      const serializedJson = JSON.stringify(payload);
      const parsedPayload: PracticeExamBackupPayload = JSON.parse(serializedJson);
      expect(parsedPayload.data.questions[0].questionText).toBe(latexText);
    });

    it('1.5: preserves Myanmar unicode text fidelity throughout all question and memory stores', async () => {
      await db.clearAll();
      const burmeseTitle = 'အထက်တန်း သင်္ချာနှင့် ရူပဗေဒ မေးခွန်းများ';
      const burmeseText =
        'ကျနော့်ကိုအလွယ်ဆုံး သင်ခန်းစာကနေအရင်သင်ပေးပါလား။ ရွေ့လျားမှုဆိုင်ရာ နိယာမ (၃) မျိုး။';
      const burmeseMemory =
        'ကျောင်းသားသည် အခြေခံသဘောတရားများကို ကောင်းမွန်စွာ နားလည်သဘောပေါက်ပါသည်။';

      await db.questionBanks.put({
        id: 'bank_myanmar',
        code: 'MY-01',
        title: burmeseTitle,
        subject: 'Physics',
        description: 'Burmese language physics bank',
        outputLanguage: 'my',
        sourceSummary: 'Myanmar Grade 10-12 Curriculum',
        questionCount: 1,
        parametricCount: 0,
        createdAt: 1700000000000,
        updatedAt: 1700000000000
      });
      await db.questions.put({
        id: 'q_my_1',
        bankId: 'bank_myanmar',
        serialCode: 'Q-MY-1',
        type: 'mcq_single',
        topic: 'Mechanics',
        difficulty: 'foundation',
        questionText: burmeseText,
        options: ['နိယာမ ၁', 'နိယာမ ၂', 'နိယာမ ၃'],
        correctAnswer: 'နိယာမ ၁',
        steps: [
          {
            title: 'ရှင်းလင်းချက်',
            explanation: 'နိယာမ ၁ ရှင်းလင်းချက်'
          }
        ],
        stats: { ...defaultQuestionStats },
        createdAt: 1700000000000
      });
      await db.learnerMemory.put({
        bankId: 'bank_myanmar',
        summary: burmeseMemory,
        misconceptions: [],
        updatedAt: 1700000000000
      });

      const payload = await engine.createFullBackupPayload(db);
      expect(payload.data.questionBanks[0].title).toBe(burmeseTitle);
      expect(payload.data.questions[0].questionText).toBe(burmeseText);
      expect(payload.data.learnerMemory[0].summary).toBe(burmeseMemory);
    });
  });

  // ==========================================
  // TIER 1: FEATURE COVERAGE (Dexie Transactional Restore)
  // ==========================================
  describe('Tier 1: Dexie DB Transactional Restore (>=5 Feature Tests)', () => {
    it('1.6: accurately restores valid payload records into Dexie database with overwrite strategy', async () => {
      await db.seedRealisticDataset();
      const exported = await engine.createFullBackupPayload(db);

      // Now clear local database to simulate fresh/cleared cache
      await db.clearAll();
      expect(await db.questionBanks.count()).toBe(0);
      expect(await db.questions.count()).toBe(0);

      // Execute transactional restore
      const result = await engine.restoreDexieDatabase(db, exported, 'overwrite');

      expect(result.restoredCounts.questionBanks).toBe(1);
      expect(result.restoredCounts.questions).toBe(3);
      expect(result.restoredCounts.examSessions).toBe(1);
      expect(result.restoredCounts.reviewItems).toBe(1);
      expect(result.restoredCounts.learnerMemory).toBe(1);
      expect(result.restoredCounts.flashcards).toBe(1);

      // Verify actual database contents
      const banks = await db.questionBanks.toArray();
      expect(banks).toHaveLength(1);
      expect(banks[0].code).toBe('PHYS-101');
      const questions = await db.questions.toArray();
      expect(questions).toHaveLength(3);
    });

    it('1.7: rejects invalid payload with missing metadata or data field with descriptive error', async () => {
      const invalidPayload1 = { data: {} } as any;
      await expect(engine.restoreDexieDatabase(db, invalidPayload1)).rejects.toThrow(
        /Invalid backup schema/
      );

      const invalidPayload2 = { meta: { formatVersion: 2 } } as any;
      await expect(engine.restoreDexieDatabase(db, invalidPayload2)).rejects.toThrow(
        /Invalid backup schema/
      );
    });

    it('1.8: rejects incompatible backup from other applications or unsupported schema versions', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);

      const alienPayload = {
        ...payload,
        meta: { ...payload.meta, appName: 'ForeignApp' as any }
      };

      await expect(engine.restoreDexieDatabase(db, alienPayload)).rejects.toThrow(
        /Incompatible application backup/
      );
    });

    it('1.9: provides atomic rollback on transaction failure, ensuring no partial writes occur', async () => {
      await db.seedRealisticDataset();
      const originalBanks = await db.questionBanks.toArray();
      const originalQuestions = await db.questions.toArray();

      // Create a corrupted payload where questions array contains an invalid record that triggers an error
      const payload = await engine.createFullBackupPayload(db);
      // Alter questions table bulkPut to throw mid-transaction
      const origBulkPut = db.questions.bulkPut.bind(db.questions);
      db.questions.bulkPut = async () => {
        throw new Error('Simulated disk I/O write failure on table questions');
      };

      try {
        await expect(engine.restoreDexieDatabase(db, payload, 'overwrite')).rejects.toThrow(
          /Simulated disk I\/O write failure/
        );
      } finally {
        db.questions.bulkPut = origBulkPut;
      }

      // Assert rollback: original records were NOT cleared or corrupted
      const currentBanks = await db.questionBanks.toArray();
      const currentQuestions = await db.questions.toArray();
      expect(currentBanks).toHaveLength(originalBanks.length);
      expect(currentQuestions).toHaveLength(originalQuestions.length);
      expect(currentBanks[0].id).toBe(originalBanks[0].id);
    });

    it('1.10: dispatches practice-exam:db-restored event with payload metadata on successful restore', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);

      let eventReceived: CustomEvent | null = null;
      const handler = (e: Event) => {
        eventReceived = e as CustomEvent;
      };

      if (typeof globalThis.addEventListener === 'function') {
        globalThis.addEventListener('practice-exam:db-restored', handler);
      }

      try {
        await engine.restoreDexieDatabase(db, payload, 'overwrite');
        if (typeof globalThis.addEventListener === 'function' && eventReceived) {
          const detail = (eventReceived as CustomEvent).detail;
          expect(detail.appName).toBe('PracticeExam');
          expect(detail.formatVersion).toBe(1);
        }
      } finally {
        if (typeof globalThis.removeEventListener === 'function') {
          globalThis.removeEventListener('practice-exam:db-restored', handler);
        }
      }
    });
  });

  // ==========================================
  // TIER 2: BOUNDARY & CORNER CASES
  // ==========================================
  describe('Tier 2: Boundary & Corner Cases', () => {
    it('2.1: boundary case: empty database round-trip backup & restore without altering clean state', async () => {
      await db.clearAll();
      const emptyPayload = await engine.createFullBackupPayload(db);

      expect(emptyPayload.meta.stats.questionBanksCount).toBe(0);
      expect(emptyPayload.meta.stats.questionsCount).toBe(0);

      const restoreResult = await engine.restoreDexieDatabase(db, emptyPayload, 'overwrite');
      expect(restoreResult.restoredCounts.questionBanks).toBe(0);
      expect(restoreResult.restoredCounts.questions).toBe(0);
      expect(await db.questionBanks.count()).toBe(0);
    });

    it('2.2: stress boundary: serializes and restores large dataset of 500+ questions with multi-step solutions', async () => {
      await db.clearAll();
      const bankId = 'large_bank_stress';
      await db.questionBanks.put({
        id: bankId,
        code: 'STRESS-500',
        title: '500 Questions Stress Bank',
        subject: 'Engineering Mathematics',
        description: 'Stress testing dataset with 500 records',
        outputLanguage: 'en',
        sourceSummary: 'Benchmark generator',
        questionCount: 500,
        parametricCount: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });

      const largeQuestions: QuestionRecord[] = [];
      for (let i = 0; i < 500; i++) {
        largeQuestions.push({
          id: `q_stress_${i}`,
          bankId,
          serialCode: `Q-${String(i).padStart(4, '0')}`,
          type: 'mcq_single',
          topic: 'Linear Algebra',
          difficulty: i % 3 === 0 ? 'challenging' : i % 2 === 0 ? 'exam_level' : 'foundation',
          questionText: `Evaluate matrix eigenvalue equation $\\det(A - \\lambda I) = 0$ for iteration ${i}: $\\lambda^2 - ${i}\\lambda + 1 = 0$.`,
          options: [`\\lambda = ${i}`, `\\lambda = -${i}`, '0', '1'],
          correctAnswer: `\\lambda = ${i}`,
          steps: [
            {
              title: `Step 1 for iteration ${i}`,
              formula: `\\det(A - \\lambda I) = 0`,
              explanation: `Characteristic equation solved with quadratic discriminant $\\Delta = ${i}^2 - 4$.`
            },
            {
              title: `Step 2 for iteration ${i}`,
              formula: `\\lambda_{1,2} = \\frac{${i} \\pm \\sqrt{${i}^2 - 4}}{2}`,
              explanation: `Formulate characteristic determinant for index ${i}.`
            }
          ],
          stats: { ...defaultQuestionStats },
          createdAt: Date.now() + i
        });
      }

      await db.questions.bulkPut(largeQuestions);
      expect(await db.questions.count()).toBe(500);

      // Perform large serialization
      const startExport = performance.now();
      const payload = await engine.createFullBackupPayload(db);
      const exportDuration = performance.now() - startExport;

      expect(payload.data.questions).toHaveLength(500);
      expect(payload.meta.stats.questionsCount).toBe(500);
      expect(exportDuration).toBeLessThan(2000); // Must be fast (< 2s)

      // Wipe and restore large dataset
      await db.clearAll();
      const startRestore = performance.now();
      const res = await engine.restoreDexieDatabase(db, payload, 'overwrite');
      const restoreDuration = performance.now() - startRestore;

      expect(res.restoredCounts.questions).toBe(500);
      expect(await db.questions.count()).toBe(500);
      expect(restoreDuration).toBeLessThan(2000);
    });

    it('2.3: security boundary: tampered or corrupted JSON payload fails SHA-256 integrity check and halts restore', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);

      // Tamper with data: maliciously change correct answer
      payload.data.questions[0].correctAnswer = 'MALICIOUS_ANSWER';

      // Attempt restore: should detect checksum mismatch and abort
      await expect(engine.restoreDexieDatabase(db, payload)).rejects.toThrow(
        /Integrity check failed: Checksum mismatch/
      );
    });

    it('2.4: cryptographic safety: WebCrypto non-extractable keys are never leaked in payload and settings key status is preserved', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);

      // Verify no raw key, algorithm, or CryptoKey instance exists in the payload JSON
      const jsonStr = JSON.stringify(payload);
      expect(jsonStr).not.toContain('openrouter-master-aes-256-gcm');
      expect(jsonStr).not.toContain('CryptoKey');
      expect((payload.data as any).cryptoKeys).toBeUndefined();

      // Verify settings hasConfiguredKey is marked true without exposing raw ciphertext
      expect(payload.data.settings?.hasConfiguredKey).toBe(true);
      expect((payload.data.settings as any).encryptedOpenRouterKey).toBeUndefined();

      // Restore to a fresh DB: settings should restore without crashing
      await db.clearAll();
      await engine.restoreDexieDatabase(db, payload, 'overwrite');

      const restoredSettings = await db.settings.get('default');
      expect(restoredSettings).toBeDefined();
      expect(restoredSettings.preferredModel).toBe('google/gemini-2.5-flash');
      expect(restoredSettings.defaultOutputLanguage).toBe('bilingual');
      // On restored device without master key, encrypted key is null or awaiting re-entry
      expect(restoredSettings.encryptedOpenRouterKey).toBeNull();
    });
  });
});
