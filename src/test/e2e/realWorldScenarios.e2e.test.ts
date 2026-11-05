import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockPracticeExamDB, defaultQuestionStats } from './harness/mockDexie';
import { installMockFSA } from './harness/mockFSA';
import { MockGoogleDriveServer } from './harness/mockGoogleDrive';
import {
  getBackupEngine,
  getFileSystemSyncModule,
  getGoogleDriveSyncModule
} from './harness/backupAdapter';
import { AutoBackupCoordinator } from './harness/referenceBackupEngine';
import type { PracticeExamBackupPayload } from './types';

describe('E2E Tier 4: Real-World Application Scenarios', () => {
  let server: MockGoogleDriveServer;
  let engine: Awaited<ReturnType<typeof getBackupEngine>>;
  let fsa: Awaited<ReturnType<typeof getFileSystemSyncModule>>;
  let drive: Awaited<ReturnType<typeof getGoogleDriveSyncModule>>;
  let fsaMock: ReturnType<typeof installMockFSA>;
  let uninstallFetch: () => void;
  let uninstallGis: () => void;

  beforeEach(async () => {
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

  it('4.1: Scenario A: Student completes exam -> automated export fires -> cache clear -> startup disaster recovery banner prompts restore -> 100% data intact', async () => {
    const studentDb = new MockPracticeExamDB();
    const backupFolder = fsaMock.defaultHandle;
    let autoExportedCount = 0;

    // Step 1: Set up auto-backup coordinator targeting designated local folder
    const coordinator = new AutoBackupCoordinator(
      studentDb,
      async (payload) => {
        await fsa.exportBackupToDirectory(backupFolder, payload);
        autoExportedCount++;
      },
      5000 // 5s debounce for tests
    );

    try {
      // Step 2: Student imports physics exam booklet
      const bankId = 'phys_mechanics_bank';
      await studentDb.questionBanks.put({
        id: bankId,
        code: 'PHYS-201',
        title: 'Classical Mechanics & Oscillations',
        subject: 'Physics',
        description: 'Harmonic oscillators, central forces, Lagrangian mechanics',
        outputLanguage: 'bilingual',
        sourceSummary: 'Standard university syllabus',
        questionCount: 2,
        parametricCount: 0,
        createdAt: 1700000000000,
        updatedAt: 1700000000000
      });

      const q1Id = 'q_pendulum_1';
      const q2Id = 'q_damping_2';

      await studentDb.questions.put({
        id: q1Id,
        bankId,
        serialCode: 'Q-01',
        type: 'mcq_single',
        topic: 'Simple Harmonic Motion',
        difficulty: 'exam_level',
        questionText:
          'What is the natural period of a simple pendulum of length $L$ in gravitational field $g$?',
        options: ['$T = 2\\pi \\sqrt{L/g}$', '$T = 2\\pi \\sqrt{g/L}$', '$T = \\pi \\sqrt{L/g}$'],
        correctAnswer: '$T = 2\\pi \\sqrt{L/g}$',
        steps: [
          {
            title: 'Equation of Motion',
            formula: '\\ddot{\\theta} + \\frac{g}{L}\\sin(\\theta) = 0',
            explanation: 'Small angle approximation yields $\\omega = \\sqrt{g/L}$.'
          }
        ],
        stats: { ...defaultQuestionStats },
        createdAt: 1700000100000
      });

      await studentDb.questions.put({
        id: q2Id,
        bankId,
        serialCode: 'Q-02',
        type: 'mcq_single',
        topic: 'Damped Oscillations',
        difficulty: 'challenging',
        questionText: 'Under what condition does critical damping occur in a harmonic oscillator?',
        options: ['$\\gamma = 2\\omega_0$', '$\\gamma < 2\\omega_0$', '$\\gamma > 2\\omega_0$'],
        correctAnswer: '$\\gamma = 2\\omega_0$',
        steps: [
          {
            title: 'Characteristic Roots',
            explanation:
              'Repeated real roots occur when damping coefficient matches natural frequency.'
          }
        ],
        stats: { ...defaultQuestionStats },
        createdAt: 1700000200000
      });

      // Step 3: Student completes a 30-minute exam sitting
      const sessionId = 'session_student_final';
      await studentDb.examSessions.put({
        id: sessionId,
        bankId,
        bankTitle: 'Classical Mechanics & Oscillations',
        mode: 'timed',
        selectionStrategy: 'random',
        timeLimitSec: 1800,
        elapsedSec: 1240,
        startedAt: 1700010000000,
        completedAt: 1700011240000,
        status: 'completed',
        score: 2,
        totalQuestions: 2,
        items: [
          {
            questionId: q1Id,
            serialCode: 'Q-01',
            type: 'mcq_single',
            topic: 'Simple Harmonic Motion',
            difficulty: 'exam_level',
            renderedQuestionText: 'Period of pendulum',
            shuffledOptions: ['$T = 2\\pi \\sqrt{L/g}$'],
            resolvedCorrectAnswer: '$T = 2\\pi \\sqrt{L/g}$',
            renderedSteps: [],
            userAnswer: '$T = 2\\pi \\sqrt{L/g}$',
            isCorrect: true,
            flagged: false
          },
          {
            questionId: q2Id,
            serialCode: 'Q-02',
            type: 'mcq_single',
            topic: 'Damped Oscillations',
            difficulty: 'challenging',
            renderedQuestionText: 'Critical damping',
            shuffledOptions: ['$\\gamma = 2\\omega_0$'],
            resolvedCorrectAnswer: '$\\gamma = 2\\omega_0$',
            renderedSteps: [],
            userAnswer: '$\\gamma = 2\\omega_0$',
            isCorrect: true,
            flagged: false
          }
        ]
      });

      // Step 4: SM-2 spaced repetition queue updates
      await studentDb.reviewItems.put({
        id: `${bankId}:${q1Id}`,
        bankId,
        questionId: q1Id,
        ease: 2.6,
        intervalDays: 3,
        repetitions: 2,
        dueAt: 1700269200000,
        lastResult: 'correct',
        createdAt: 1700011240000
      });

      // Flush automated export triggered by exam completion
      await coordinator.flush();
      expect(autoExportedCount).toBeGreaterThan(0);

      // Verify backup file exists in the OS folder
      const backupFile = await backupFolder.getFileHandle('practice-exam-backup-latest.json');
      expect(backupFile).toBeDefined();

      // Step 5: Disaster strikes! Accidental browser cache / site data wipe
      await studentDb.clearAll();
      expect(await studentDb.questionBanks.count()).toBe(0);
      expect(await studentDb.questions.count()).toBe(0);
      expect(await studentDb.examSessions.count()).toBe(0);

      // Step 6: App startup detects empty DB (disaster recovery state)
      const count = await studentDb.questionBanks.count();
      const isDisasterRecoveryNeeded = count === 0;
      expect(isDisasterRecoveryNeeded).toBe(true);

      // Step 7: Student clicks "Restore from Backup Folder"
      const snapshotToRestore = await fsa.readBackupFromDirectory(backupFolder);
      const restoreResult = await engine.restoreDexieDatabase(
        studentDb,
        snapshotToRestore,
        'overwrite'
      );

      // Step 8: Assert 100% data intact
      expect(restoreResult.restoredCounts.questionBanks).toBe(1);
      expect(restoreResult.restoredCounts.questions).toBe(2);
      expect(restoreResult.restoredCounts.examSessions).toBe(1);
      expect(restoreResult.restoredCounts.reviewItems).toBe(1);

      const restoredSession = await studentDb.examSessions.get(sessionId);
      expect(restoredSession).toBeDefined();
      expect(restoredSession?.score).toBe(2);
      expect(restoredSession?.status).toBe('completed');

      const restoredReviewItem = await studentDb.reviewItems.get(`${bankId}:${q1Id}`);
      expect(restoredReviewItem?.intervalDays).toBe(3);
      expect(restoredReviewItem?.ease).toBe(2.6);
    } finally {
      coordinator.destroy();
    }
  });

  it('4.2: Scenario B: Multi-device sync scenario: Device A studies -> Google Drive sync -> Device B restores, studies, syncs back -> Device A receives updates', async () => {
    // ------------------------------------
    // Phase 1: Device A (Laptop at home)
    // ------------------------------------
    const deviceADb = new MockPracticeExamDB();
    const bankId = 'bio_genetics';

    await deviceADb.questionBanks.put({
      id: bankId,
      code: 'BIO-202',
      title: 'Genetics & Molecular Biology',
      subject: 'Biology',
      description: 'Mendelian genetics, DNA replication, PCR',
      outputLanguage: 'en',
      sourceSummary: 'Genetics Lab Manual',
      questionCount: 1,
      parametricCount: 0,
      createdAt: 1700000000000,
      updatedAt: 1700000000000
    });

    await deviceADb.flashcards.put({
      id: 'fc_dna_1',
      bankId,
      front: 'Which enzyme synthesizes DNA primers during replication?',
      back: 'Primase (RNA polymerase)',
      source: 'bank',
      ease: 2.5,
      intervalDays: 1,
      repetitions: 1,
      dueAt: 1700096400000,
      lastResult: 'correct',
      createdAt: 1700000000000
    });

    // Device A triggers 1-Click Sync to Google Drive
    const deviceAPayload = await engine.createFullBackupPayload(deviceADb);
    const uploadRes = await drive.uploadBackupToDrive(
      server,
      server.currentValidToken,
      deviceAPayload
    );
    expect(uploadRes.fileId).toBeDefined();

    // ------------------------------------
    // Phase 2: Device B (Tablet on campus)
    // ------------------------------------
    const deviceBDb = new MockPracticeExamDB();

    // Device B connects to Google Drive, queries appDataFolder backups
    const driveSnapshots = await drive.listDriveBackups(server, server.currentValidToken);
    expect(driveSnapshots).toHaveLength(1);
    expect(driveSnapshots[0].fileId).toBe(uploadRes.fileId);

    // Device B downloads and restores cloud backup
    const snapshotForB = await drive.downloadBackupFromDrive(
      server,
      server.currentValidToken,
      driveSnapshots[0].fileId
    );
    await engine.restoreDexieDatabase(deviceBDb, snapshotForB, 'overwrite');

    // Verify Device B has the exact flashcard
    const cardOnB = await deviceBDb.flashcards.get('fc_dna_1');
    expect(cardOnB).toBeDefined();
    expect(cardOnB?.intervalDays).toBe(1);

    // Student reviews the card on Device B, answering correctly -> interval increases to 6 days
    await deviceBDb.flashcards.put({
      ...cardOnB!,
      intervalDays: 6,
      repetitions: 2,
      ease: 2.6,
      dueAt: 1700614800000
    });

    // Device B syncs updated progress back to Google Drive
    const deviceBUpdatedPayload = await engine.createFullBackupPayload(deviceBDb);
    await drive.uploadBackupToDrive(server, server.currentValidToken, deviceBUpdatedPayload);

    // ------------------------------------
    // Phase 3: Device A pulls newest cloud state
    // ------------------------------------
    const latestDriveSnapshots = await drive.listDriveBackups(server, server.currentValidToken);
    const newestSnapshot = await drive.downloadBackupFromDrive(
      server,
      server.currentValidToken,
      latestDriveSnapshots[0].fileId
    );
    await engine.restoreDexieDatabase(deviceADb, newestSnapshot, 'overwrite');

    // Verify Device A now reflects the review session performed on Device B
    const cardOnA = await deviceADb.flashcards.get('fc_dna_1');
    expect(cardOnA?.intervalDays).toBe(6);
    expect(cardOnA?.repetitions).toBe(2);
    expect(cardOnA?.ease).toBe(2.6);
  });
});
