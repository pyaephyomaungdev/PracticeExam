import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  createFullBackupPayload,
  validateBackupPayload,
  restoreDexieDatabase,
  computePayloadChecksum,
  exportBackupToJsonFile,
  importBackupFromJsonFile
} from './backupEngine';
import { MockPracticeExamDB, defaultQuestionStats } from '../../test/e2e/harness/mockDexie';
import type { PracticeExamBackupPayload } from './types';
import * as downloadModule from '../download';

describe('backupEngine: Core Serialization, Validation & Transactional Restore', () => {
  let db: MockPracticeExamDB;

  beforeEach(async () => {
    db = new MockPracticeExamDB();
  });

  // ==========================================
  // 1. Serialization & Metadata Envelope
  // ==========================================
  describe('createFullBackupPayload', () => {
    it('serializes complete metadata envelope with formatVersion 1, appName, and accurate stats', async () => {
      await db.seedRealisticDataset();

      const payload = await createFullBackupPayload(db);

      expect(payload.meta).toBeDefined();
      expect(payload.meta.formatVersion).toBe(1);
      expect(payload.meta.appName).toBe('PracticeExam');
      expect(payload.meta.dexieSchemaVersion).toBe(5);
      expect(payload.meta.appVersion).toBe('1.0.0');
      expect(typeof payload.meta.exportedAt).toBe('number');
      expect(payload.meta.exportedAt).toBeGreaterThan(0);
      expect(payload.meta.exportedAtIso).toBeDefined();

      expect(payload.meta.stats.questionBanksCount).toBe(1);
      expect(payload.meta.stats.questionsCount).toBe(3);
      expect(payload.meta.stats.examSessionsCount).toBe(1);
      expect(payload.meta.stats.reviewItemsCount).toBe(1);
      expect(payload.meta.stats.learnerMemoryCount).toBe(1);
      expect(payload.meta.stats.flashcardsCount).toBe(1);
      expect(payload.meta.stats.chatThreadsCount).toBe(1);
      expect(payload.meta.stats.artifactsCount).toBe(1);
      expect(payload.meta.stats.settingsIncluded).toBe(true);
    });

    it('serializes all 8 primary stores and secondary stores while omitting cryptoKeys', async () => {
      await db.seedRealisticDataset();

      const payload = await createFullBackupPayload(db);

      expect(payload.data.questionBanks).toHaveLength(1);
      expect(payload.data.questions).toHaveLength(3);
      expect(payload.data.examSessions).toHaveLength(1);
      expect(payload.data.reviewItems).toHaveLength(1);
      expect(payload.data.learnerMemory).toHaveLength(1);
      expect(payload.data.flashcards).toHaveLength(1);
      expect(payload.data.chatThreads).toHaveLength(1);
      expect(payload.data.artifacts).toHaveLength(1);

      // WebCrypto raw keys and cryptoKeys table must never exist in output
      expect((payload.data as any).cryptoKeys).toBeUndefined();
    });

    it('gracefully handles empty tables returning empty arrays and zero stats', async () => {
      await db.clearAll();

      const payload = await createFullBackupPayload(db);

      expect(payload.data.questionBanks).toEqual([]);
      expect(payload.data.questions).toEqual([]);
      expect(payload.data.examSessions).toEqual([]);
      expect(payload.data.reviewItems).toEqual([]);
      expect(payload.data.learnerMemory).toEqual([]);
      expect(payload.data.flashcards).toEqual([]);
      expect(payload.meta.stats.questionBanksCount).toBe(0);
      expect(payload.meta.stats.questionsCount).toBe(0);
    });

    it('preserves LaTeX math equations, KaTeX notation, and special characters', async () => {
      await db.clearAll();
      const latexQuestion =
        'Evaluate $\\int_0^\\infty e^{-x^2} dx = \\frac{\\sqrt{\\pi}}{2}$ with chars: & < > " \' \n \t';

      await db.questionBanks.put({
        id: 'bank_latex',
        code: 'CALC-101',
        title: 'Calculus & Analysis',
        subject: 'Math',
        description: 'Advanced calculus',
        outputLanguage: 'en',
        sourceSummary: 'Calculus Book',
        questionCount: 1,
        parametricCount: 0,
        createdAt: 1700000000000,
        updatedAt: 1700000000000
      });

      await db.questions.put({
        id: 'q_latex_1',
        bankId: 'bank_latex',
        serialCode: 'Q-001',
        type: 'mcq_single',
        topic: 'Integration',
        difficulty: 'challenging',
        questionText: latexQuestion,
        options: ['\\sqrt{\\pi}/2', '0', '1', '\\pi'],
        correctAnswer: '\\sqrt{\\pi}/2',
        steps: [
          {
            title: 'Standard integral',
            formula: '\\int_0^\\infty e^{-x^2} dx',
            explanation: 'Known Gaussian integral'
          }
        ],
        stats: { ...defaultQuestionStats },
        createdAt: 1700000000000
      });

      const payload = await createFullBackupPayload(db);
      expect(payload.data.questions[0].questionText).toBe(latexQuestion);

      // Verify round-trip stringification
      const jsonStr = JSON.stringify(payload);
      const parsed = JSON.parse(jsonStr) as PracticeExamBackupPayload;
      expect(parsed.data.questions[0].questionText).toBe(latexQuestion);
    });

    it('preserves Myanmar Unicode text across all question, bank, and learner memory stores', async () => {
      await db.clearAll();
      const myanmarTitle = 'အထက်တန်း ရူပဗေဒ မေးခွန်းများ';
      const myanmarStem = 'နယူတန်၏ ဒုတိယရွေ့လျားမှု နိယာမအရ $F = ma$ ဖြစ်သည်။';
      const myanmarMemory = 'ကျောင်းသားသည် အင်အားနှင့် အလျင် အယူအဆကို နားလည်သည်။';

      await db.questionBanks.put({
        id: 'bank_my',
        code: 'PHY-MY',
        title: myanmarTitle,
        subject: 'Physics',
        description: 'Myanmar physics bank',
        outputLanguage: 'my',
        sourceSummary: 'Curriculum',
        questionCount: 1,
        parametricCount: 0,
        createdAt: 1700000000000,
        updatedAt: 1700000000000
      });

      await db.questions.put({
        id: 'q_my_1',
        bankId: 'bank_my',
        serialCode: 'Q-MY-1',
        type: 'mcq_single',
        topic: 'Dynamics',
        difficulty: 'foundation',
        questionText: myanmarStem,
        options: ['F = ma', 'F = m/a', 'F = a/m'],
        correctAnswer: 'F = ma',
        steps: [],
        stats: { ...defaultQuestionStats },
        createdAt: 1700000000000
      });

      await db.learnerMemory.put({
        bankId: 'bank_my',
        misconceptions: [],
        summary: myanmarMemory,
        updatedAt: 1700000000000
      });

      const payload = await createFullBackupPayload(db);
      expect(payload.data.questionBanks[0].title).toBe(myanmarTitle);
      expect(payload.data.questions[0].questionText).toBe(myanmarStem);
      expect(payload.data.learnerMemory[0].summary).toBe(myanmarMemory);
    });
  });

  // ==========================================
  // 2. Schema Validation
  // ==========================================
  describe('validateBackupPayload', () => {
    it('accepts valid backup payloads', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      const result = validateBackupPayload(payload);
      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it('rejects non-object or null input', () => {
      expect(validateBackupPayload(null).valid).toBe(false);
      expect(validateBackupPayload(undefined).valid).toBe(false);
      expect(validateBackupPayload('string').valid).toBe(false);
      expect(validateBackupPayload(123).valid).toBe(false);
    });

    it('rejects payload with missing meta envelope', () => {
      const res = validateBackupPayload({ data: {} });
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes('meta'))).toBe(true);
    });

    it('rejects unsupported formatVersion', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);
      (payload.meta as any).formatVersion = 2;

      const res = validateBackupPayload(payload);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes('formatVersion'))).toBe(true);
    });

    it('rejects alien appName', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);
      (payload.meta as any).appName = 'OtherApp';

      const res = validateBackupPayload(payload);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes('Incompatible application backup'))).toBe(true);
    });

    it('rejects payloads missing core table arrays in data', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);
      delete (payload.data as any).questions;

      const res = validateBackupPayload(payload);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("Table store 'questions'"))).toBe(true);
    });

    it('rejects payloads containing forbidden cryptoKeys store', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);
      (payload.data as any).cryptoKeys = [{ id: 'key_1' }];

      const res = validateBackupPayload(payload);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes('cryptoKeys'))).toBe(true);
    });
  });

  // ==========================================
  // 3. SHA-256 Checksum & Integrity
  // ==========================================
  describe('SHA-256 Checksum & Integrity Verification', () => {
    it('computes consistent 64-char hex SHA-256 hash', async () => {
      const testData = { message: 'hello world', num: 42 };
      const hash1 = await computePayloadChecksum(testData);
      const hash2 = await computePayloadChecksum(testData);

      expect(hash1).toHaveLength(64);
      expect(/^[0-9a-f]{64}$/.test(hash1)).toBe(true);
      expect(hash1).toBe(hash2);
    });

    it('rejects restore if payload data has been altered (tamper detection)', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      // Maliciously tamper with correct answer in questions
      payload.data.questions[0].correctAnswer = 'TAMPERED_ANSWER';

      await expect(restoreDexieDatabase(db, payload)).rejects.toThrow(
        /Integrity check failed: Checksum mismatch/
      );
    });

    it('allows bypassing checksum check when skipChecksumVerification is true', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      // Tamper with data
      payload.data.questions[0].correctAnswer = 'ALTERED';

      // Restore with skipChecksumVerification
      const result = await restoreDexieDatabase(db, payload, {
        strategy: 'overwrite',
        skipChecksumVerification: true
      });

      expect(result.restoredCounts.questions).toBe(3);
    });
  });

  // ==========================================
  // 4. Transactional Restore Engine
  // ==========================================
  describe('restoreDexieDatabase', () => {
    it('accurately restores full database with overwrite strategy', async () => {
      await db.seedRealisticDataset();
      const exported = await createFullBackupPayload(db);

      // Clear DB to simulate fresh or erased state
      await db.clearAll();
      expect(await db.questionBanks.count()).toBe(0);
      expect(await db.questions.count()).toBe(0);

      const report = await restoreDexieDatabase(db, exported, 'overwrite');

      expect(report.restoredCounts.questionBanks).toBe(1);
      expect(report.restoredCounts.questions).toBe(3);
      expect(report.restoredCounts.examSessions).toBe(1);
      expect(report.restoredCounts.reviewItems).toBe(1);
      expect(report.restoredCounts.learnerMemory).toBe(1);
      expect(report.restoredCounts.flashcards).toBe(1);
      expect(report.restoredCounts.chatThreads).toBe(1);
      expect(report.restoredCounts.artifacts).toBe(1);

      // Verify records are populated
      const banks = await db.questionBanks.toArray();
      expect(banks).toHaveLength(1);
      expect(banks[0].code).toBe('PHYS-101');
    });

    it('supports merge strategy without overwriting existing records with matching IDs', async () => {
      await db.clearAll();

      // Seed bank 1 in DB
      await db.questionBanks.put({
        id: 'bank_existing',
        code: 'EXISTING-01',
        title: 'Original Existing Bank',
        subject: 'Math',
        description: 'Original description',
        outputLanguage: 'en',
        sourceSummary: 'Original',
        questionCount: 1,
        parametricCount: 0,
        createdAt: 1000,
        updatedAt: 1000
      });

      // Prepare backup payload containing bank_existing with different title, PLUS new bank_2
      const payload = await createFullBackupPayload(db);
      payload.data.questionBanks = [
        {
          id: 'bank_existing',
          code: 'EXISTING-01',
          title: 'Modified Title in Backup',
          subject: 'Math',
          description: 'Modified description',
          outputLanguage: 'en',
          sourceSummary: 'Modified',
          questionCount: 1,
          parametricCount: 0,
          createdAt: 1000,
          updatedAt: 2000
        },
        {
          id: 'bank_new',
          code: 'NEW-02',
          title: 'Brand New Bank',
          subject: 'Physics',
          description: 'New bank description',
          outputLanguage: 'en',
          sourceSummary: 'New',
          questionCount: 0,
          parametricCount: 0,
          createdAt: 3000,
          updatedAt: 3000
        }
      ];
      payload.meta.checksum = await computePayloadChecksum(payload.data);

      await restoreDexieDatabase(db, payload, { strategy: 'merge' });

      const allBanks = await db.questionBanks.toArray();
      expect(allBanks).toHaveLength(2);

      // The existing bank must preserve its original title in merge mode
      const existingBank = await db.questionBanks.get('bank_existing');
      expect(existingBank?.title).toBe('Original Existing Bank');

      // The new bank must be inserted
      const newBank = await db.questionBanks.get('bank_new');
      expect(newBank?.title).toBe('Brand New Bank');
    });

    it('provides atomic rollback on transaction failure ensuring no partial writes occur', async () => {
      await db.seedRealisticDataset();
      const originalBanks = await db.questionBanks.toArray();
      const originalQuestions = await db.questions.toArray();

      const payload = await createFullBackupPayload(db);

      // Simulate a failure during bulkPut in the questions table
      const origBulkPut = db.questions.bulkPut.bind(db.questions);
      db.questions.bulkPut = async () => {
        throw new Error('Simulated I/O write error during restore transaction');
      };

      try {
        await expect(restoreDexieDatabase(db, payload, 'overwrite')).rejects.toThrow(
          /Simulated I\/O write error/
        );
      } finally {
        db.questions.bulkPut = origBulkPut;
      }

      // Assert complete rollback: original database contents are completely preserved
      const currentBanks = await db.questionBanks.toArray();
      const currentQuestions = await db.questions.toArray();
      expect(currentBanks).toHaveLength(originalBanks.length);
      expect(currentQuestions).toHaveLength(originalQuestions.length);
      expect(currentBanks[0].id).toBe(originalBanks[0].id);
    });

    it('dispatches practice-exam:db-restored event on global window upon success', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      let receivedDetail: any = null;
      const originalDispatch = (globalThis as any).dispatchEvent;
      (globalThis as any).dispatchEvent = vi.fn((event: any) => {
        if (event?.type === 'practice-exam:db-restored') {
          receivedDetail = event.detail;
        }
        return true;
      });

      try {
        await restoreDexieDatabase(db, payload, 'overwrite');
        expect((globalThis as any).dispatchEvent).toHaveBeenCalled();
        expect(receivedDetail).not.toBeNull();
        expect(receivedDetail.appName).toBe('PracticeExam');
        expect(receivedDetail.formatVersion).toBe(1);
      } finally {
        (globalThis as any).dispatchEvent = originalDispatch;
      }
    });

    it('supports both (payload, options) and (targetDb, payload, options) calling signatures', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      // Signature 1: (db, payload, 'overwrite')
      const res1 = await restoreDexieDatabase(db, payload, 'overwrite');
      expect(res1.restoredCounts.questionBanks).toBe(1);

      // Signature 2: (db, payload, { strategy: 'overwrite' })
      const res2 = await restoreDexieDatabase(db, payload, { strategy: 'overwrite' });
      expect(res2.restoredCounts.questionBanks).toBe(1);
    });
  });

  // ==========================================
  // 5. WebCrypto Security & Settings
  // ==========================================
  describe('WebCrypto Security & Settings Isolation', () => {
    it('never leaks WebCrypto keys or API key ciphertext in exported payload', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      const jsonStr = JSON.stringify(payload);
      expect(jsonStr).not.toContain('openrouter-master-aes-256-gcm');
      expect(jsonStr).not.toContain('CryptoKey');
      expect((payload.data as any).cryptoKeys).toBeUndefined();

      // Settings hasConfiguredKey is marked true without ciphertext
      expect(payload.data.settings?.hasConfiguredKey).toBe(true);
      expect((payload.data.settings as any).encryptedOpenRouterKey).toBeUndefined();

      // Restoring to cleared DB does not crash and leaves encryptedOpenRouterKey as null
      await db.clearAll();
      await restoreDexieDatabase(db, payload, 'overwrite');

      const restoredSettings = await db.settings.get('default');
      expect(restoredSettings).toBeDefined();
      expect(restoredSettings.preferredModel).toBe('google/gemini-2.5-flash');
      expect(restoredSettings.encryptedOpenRouterKey).toBeNull();
    });

    it('preserves existing device encryptedOpenRouterKey when restoring onto an active machine', async () => {
      await db.clearAll();

      // Simulate local machine having an active encryption envelope
      const localEnvelope = {
        algorithm: 'AES-256-GCM-NonExtractable' as const,
        ivBase64: 'TEST_IV',
        ciphertextBase64: 'TEST_CIPHERTEXT',
        maskedPreview: 'sk-or-v1-••••1234',
        updatedAt: Date.now()
      };
      await db.settings.put({
        id: 'default',
        preferredModel: 'google/gemini-2.5-flash',
        defaultOutputLanguage: 'bilingual',
        defaultExamDurationMinutes: 30,
        encryptedOpenRouterKey: localEnvelope
      });

      // Prepare an imported payload from another machine (without key)
      const payload = await createFullBackupPayload(db);
      payload.data.settings = {
        id: 'default',
        preferredModel: 'anthropic/claude-3.5-sonnet',
        defaultOutputLanguage: 'en',
        defaultExamDurationMinutes: 45,
        hasConfiguredKey: true
      };
      payload.meta.checksum = await computePayloadChecksum(payload.data);

      await restoreDexieDatabase(db, payload, 'overwrite');

      const restoredSettings = await db.settings.get('default');
      expect(restoredSettings.preferredModel).toBe('anthropic/claude-3.5-sonnet');
      expect(restoredSettings.defaultOutputLanguage).toBe('en');
      // Critical check: the local machine's encrypted key envelope was preserved!
      expect(restoredSettings.encryptedOpenRouterKey).toEqual(localEnvelope);
    });
  });

  // ==========================================
  // 6. File Export & Import Helpers
  // ==========================================
  describe('File Export & Import Helpers', () => {
    it('exportBackupToJsonFile triggers file download with expected filename format', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);

      const spyDownload = vi.spyOn(downloadModule, 'downloadTextFile').mockImplementation(() => {});

      const result = await exportBackupToJsonFile(payload);

      expect(result.filename).toMatch(/^practice-exam-backup-\d{4}-\d{2}-\d{2}\.json$/);
      expect(spyDownload).toHaveBeenCalledTimes(1);
      expect(spyDownload).toHaveBeenCalledWith(
        result.filename,
        expect.any(String),
        'application/json'
      );

      spyDownload.mockRestore();
    });

    it('importBackupFromJsonFile parses and validates a valid JSON file', async () => {
      await db.seedRealisticDataset();
      const payload = await createFullBackupPayload(db);
      const jsonStr = JSON.stringify(payload, null, 2);

      const file = new File([jsonStr], 'backup.json', { type: 'application/json' });
      const imported = await importBackupFromJsonFile(file);

      expect(imported.meta.appName).toBe('PracticeExam');
      expect(imported.data.questions).toHaveLength(3);
    });

    it('importBackupFromJsonFile throws descriptive error on malformed JSON', async () => {
      const file = new File(['{ invalid json ]'], 'corrupt.json', { type: 'application/json' });
      await expect(importBackupFromJsonFile(file)).rejects.toThrow(/Malformed JSON in backup file/);
    });

    it('importBackupFromJsonFile throws descriptive error on schema validation failure', async () => {
      const badPayload = { meta: { appName: 'ForeignApp' }, data: {} };
      const file = new File([JSON.stringify(badPayload)], 'bad.json', { type: 'application/json' });
      await expect(importBackupFromJsonFile(file)).rejects.toThrow(/Invalid backup file/);
    });
  });
});
