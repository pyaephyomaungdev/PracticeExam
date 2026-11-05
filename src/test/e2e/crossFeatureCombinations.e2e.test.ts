import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockPracticeExamDB, defaultQuestionStats } from './harness/mockDexie';
import { MockDirectoryHandle, installMockFSA } from './harness/mockFSA';
import { MockGoogleDriveServer } from './harness/mockGoogleDrive';
import {
  getBackupEngine,
  getFileSystemSyncModule,
  getGoogleDriveSyncModule
} from './harness/backupAdapter';
import { AutoBackupCoordinator } from './harness/referenceBackupEngine';
import type { PracticeExamBackupPayload } from './types';

describe('E2E Tier 3: Cross-Feature Combinations', () => {
  let db: MockPracticeExamDB;
  let server: MockGoogleDriveServer;
  let engine: Awaited<ReturnType<typeof getBackupEngine>>;
  let fsa: Awaited<ReturnType<typeof getFileSystemSyncModule>>;
  let drive: Awaited<ReturnType<typeof getGoogleDriveSyncModule>>;
  let fsaMock: ReturnType<typeof installMockFSA>;
  let uninstallFetch: () => void;
  let uninstallGis: () => void;

  beforeEach(async () => {
    db = new MockPracticeExamDB();
    server = new MockGoogleDriveServer();
    engine = await getBackupEngine();
    fsa = await getFileSystemSyncModule();
    drive = await getGoogleDriveSyncModule();
    fsaMock = installMockFSA(true);
    uninstallFetch = server.installFetchInterceptor();
    uninstallGis = server.installGisMock();
  });

  afterEach(() => {
    fsaMock.uninstall();
    uninstallFetch();
    uninstallGis();
  });

  it('3.1: cross-channel roundtrip: backup exported via FSA API is uploaded and restored via Google Drive pipeline and vice-versa', async () => {
    // 1. Seed initial data
    await db.seedRealisticDataset();
    const originalBanks = await db.questionBanks.toArray();
    const originalQuestions = await db.questions.toArray();

    // 2. Export via File System Access API to local folder
    const localPayload = await engine.createFullBackupPayload(db);
    const dirHandle = fsaMock.defaultHandle;
    await fsa.exportBackupToDirectory(dirHandle, localPayload);

    // 3. Read back from local folder and upload through Google Drive pipeline
    const filePayload = await fsa.readBackupFromDirectory(dirHandle);
    const driveUpload = await drive.uploadBackupToDrive(
      server,
      server.currentValidToken,
      filePayload
    );

    // 4. Wipe local database completely (simulating browser cache wipe)
    await db.clearAll();
    expect(await db.questionBanks.count()).toBe(0);

    // 5. Download from Google Drive and restore to database
    const cloudPayload = await drive.downloadBackupFromDrive(
      server,
      server.currentValidToken,
      driveUpload.fileId
    );
    const restoreResult = await engine.restoreDexieDatabase(db, cloudPayload, 'overwrite');

    // 6. Assert restored data matches original 100%
    expect(restoreResult.restoredCounts.questionBanks).toBe(originalBanks.length);
    expect(restoreResult.restoredCounts.questions).toBe(originalQuestions.length);
    const restoredBanks = await db.questionBanks.toArray();
    expect(restoredBanks[0].code).toBe(originalBanks[0].code);

    // 7. Vice-Versa: Mutate, export to Drive, download, save to local FSA folder
    await db.questionBanks.put({
      id: 'bank_drive_2',
      code: 'CHEM-201',
      title: 'Organic Chemistry',
      subject: 'Chemistry',
      description: 'Reaction mechanisms and stereochemistry',
      outputLanguage: 'en',
      sourceSummary: 'Chemistry lab syllabus',
      questionCount: 1,
      parametricCount: 0,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });

    const newDrivePayload = await engine.createFullBackupPayload(db);
    const driveUpload2 = await drive.uploadBackupToDrive(
      server,
      server.currentValidToken,
      newDrivePayload
    );

    const cloudSnapshot = await drive.downloadBackupFromDrive(
      server,
      server.currentValidToken,
      driveUpload2.fileId
    );
    await fsa.exportBackupToDirectory(dirHandle, cloudSnapshot);

    const finalFsaPayload = await fsa.readBackupFromDirectory(dirHandle);
    expect(finalFsaPayload.data.questionBanks).toHaveLength(2);
    expect(finalFsaPayload.data.questionBanks.some((b: any) => b.code === 'CHEM-201')).toBe(true);
  });

  it('3.2: mutation hook triggers debounced export -> database cleared -> 100% restored from exported file', async () => {
    let lastExportedPayload: PracticeExamBackupPayload | null = null;
    const dirHandle = fsaMock.defaultHandle;

    // Initialize AutoBackupCoordinator with 10s debounce
    const coordinator = new AutoBackupCoordinator(
      db,
      async (payload) => {
        lastExportedPayload = payload;
        await fsa.exportBackupToDirectory(dirHandle, payload);
      },
      10000
    );

    try {
      // Perform database mutations: create bank & question
      await db.questionBanks.put({
        id: 'bank_auto_hook',
        code: 'BIO-101',
        title: 'Cellular Biology',
        subject: 'Biology',
        description: 'Mitochondria, ATP synthesis, and cell division',
        outputLanguage: 'en',
        sourceSummary: 'Bio textbook chapter 1-4',
        questionCount: 1,
        parametricCount: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });

      await db.questions.put({
        id: 'q_bio_1',
        bankId: 'bank_auto_hook',
        serialCode: 'Q-BIO-01',
        type: 'mcq_single',
        topic: 'Cell Biology',
        difficulty: 'foundation',
        questionText: 'Which organelle is considered the powerhouse of the eukaryotic cell?',
        options: ['Mitochondrion', 'Ribosome', 'Golgi apparatus', 'Endoplasmic reticulum'],
        correctAnswer: 'Mitochondrion',
        steps: [
          {
            title: 'Cellular Respiration Site',
            explanation:
              'Mitochondria generate the majority of cellular ATP via oxidative phosphorylation.'
          }
        ],
        stats: { ...defaultQuestionStats },
        createdAt: Date.now()
      });

      // Coordinator is dirty; flush triggers atomic export to directory
      await coordinator.flush();

      expect(coordinator.exportCount).toBe(1);
      expect(lastExportedPayload).not.toBeNull();
      expect(
        (lastExportedPayload as PracticeExamBackupPayload | null)?.data.questionBanks[0].code
      ).toBe('BIO-101');

      // Now student accidentally clears site data (IndexedDB erased)
      await db.clearAll();
      expect(await db.questionBanks.count()).toBe(0);

      // Disaster recovery: read latest backup from local directory
      const recoveredPayload = await fsa.readBackupFromDirectory(dirHandle);
      const restoreResult = await engine.restoreDexieDatabase(db, recoveredPayload, 'overwrite');

      expect(restoreResult.restoredCounts.questionBanks).toBe(1);
      expect(restoreResult.restoredCounts.questions).toBe(1);
      const recoveredBanks = await db.questionBanks.toArray();
      expect(recoveredBanks[0].title).toBe('Cellular Biology');
    } finally {
      coordinator.destroy();
    }
  });

  it('3.3: concurrent mutations during serialization complete cleanly without snapshot corruption', async () => {
    await db.seedRealisticDataset();

    // Start concurrent operations: simultaneous serialization while writing new questions
    const serializationPromise = engine.createFullBackupPayload(db);

    const concurrentMutationPromise = (async () => {
      for (let i = 0; i < 20; i++) {
        await db.questions.put({
          id: `q_concurrent_${i}`,
          bankId: 'bank_physics_101',
          serialCode: `Q-CONC-${i}`,
          type: 'mcq_single',
          topic: 'Concurrent Dynamics',
          difficulty: 'exam_level',
          questionText: `Concurrent mutation question ${i}`,
          options: ['A', 'B', 'C', 'D'],
          correctAnswer: 'A',
          steps: [{ title: 'Step', explanation: 'Step explanation' }],
          stats: { ...defaultQuestionStats },
          createdAt: Date.now() + i
        });
      }
    })();

    const [payload] = await Promise.all([serializationPromise, concurrentMutationPromise]);

    // Verify serialized payload is structurally intact and valid JSON
    expect(payload.meta).toBeDefined();
    expect(payload.meta.appName).toBe('PracticeExam');
    expect(payload.data.questionBanks).toHaveLength(1);

    // Verify checksum matches data payload
    const computedHash = await engine.computePayloadChecksum(payload.data);
    expect(computedHash).toBe(payload.meta.checksum);

    // Verify payload can be cleanly restored without integrity errors
    const testDb = new MockPracticeExamDB();
    const result = await engine.restoreDexieDatabase(testDb, payload, 'overwrite');
    expect(result.restoredCounts.questionBanks).toBe(1);
  });
});
