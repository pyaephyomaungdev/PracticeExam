import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { MockPracticeExamDB, defaultQuestionStats } from './harness/mockDexie';
import { installMockFSA } from './harness/mockFSA';
import { MockGoogleDriveServer } from './harness/mockGoogleDrive';
import { AutoBackupCoordinator, DEFAULT_DEBOUNCE_MS } from '../../lib/backup/autoBackupCoordinator';
import {
  writeAtomicBackupFile,
  exportBackupToDirectory,
  readLatestBackupFromDirectory,
  clearSavedDirectoryHandle,
  DEFAULT_BACKUP_FILENAME
} from '../../lib/backup/fileSystemSync';
import {
  checkAndRefreshToken,
  downloadBackupFromDrive,
  listDriveBackups,
  getGoogleDriveSyncStatus,
  saveStoredAuth,
  resetGoogleDriveState,
  initGoogleDriveClient,
  findBackupFileId
} from '../../lib/backup/googleDriveSync';
import type { PracticeExamBackupPayload, StoredGoogleAuth } from '../../lib/backup/types';

class MockDocument extends EventTarget {
  public visibilityState: DocumentVisibilityState = 'visible';
}

describe('Challenger 2 Milestone 6 Empirical Stress Tests', () => {
  let db: MockPracticeExamDB;
  let fsaMock: ReturnType<typeof installMockFSA>;
  let driveServer: MockGoogleDriveServer;
  let mockDoc: MockDocument;
  let uninstallFetch: () => void;
  let uninstallGis: () => void;

  beforeEach(async () => {
    vi.useFakeTimers();
    mockDoc = new MockDocument();
    vi.stubGlobal('document', mockDoc);

    db = new MockPracticeExamDB();
    fsaMock = installMockFSA(true);
    driveServer = new MockGoogleDriveServer();
    uninstallFetch = driveServer.installFetchInterceptor();
    uninstallGis = driveServer.installGisMock();
    resetGoogleDriveState();
    await clearSavedDirectoryHandle();
  });

  afterEach(async () => {
    vi.clearAllTimers();
    vi.useRealTimers();
    fsaMock.uninstall();
    uninstallFetch();
    uninstallGis();
    resetGoogleDriveState();
    await clearSavedDirectoryHandle();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // ==========================================================================
  // Challenge 1: High-Frequency Rapid Mutations (50+ mutations)
  // ==========================================================================
  describe('Challenge 1: High-Frequency Rapid Mutations (50+ records & debounce coalescing)', () => {
    it('coalesces 60 rapid multi-table mutations into a single export without disk/network thrashing', async () => {
      let exportCallCount = 0;
      let lastExportedPayload: PracticeExamBackupPayload | null = null;

      const coordinator = new AutoBackupCoordinator(
        db,
        async (payload) => {
          exportCallCount++;
          lastExportedPayload = payload;
        },
        DEFAULT_DEBOUNCE_MS // Exact 10-second debounce specification
      );

      try {
        expect(coordinator.isDirty).toBe(false);
        expect(exportCallCount).toBe(0);

        // Seed 1 question bank
        const bankId = 'bank_rapid_stress';
        await db.questionBanks.put({
          id: bankId,
          code: 'STRESS-101',
          title: 'High-Frequency Mutation Bank',
          subject: 'Concurrency & Resilience',
          description: 'Stress testing rapid mutations',
          outputLanguage: 'en',
          sourceSummary: 'Empirical stress suite',
          questionCount: 0,
          parametricCount: 0,
          createdAt: Date.now(),
          updatedAt: Date.now()
        });

        // Emit 55 rapid question creations/updates spaced 100ms apart (5.5 seconds total)
        const TOTAL_QUESTIONS = 55;
        for (let i = 0; i < TOTAL_QUESTIONS; i++) {
          await db.questions.put({
            id: `q_rapid_${i}`,
            bankId,
            serialCode: `Q-${String(i + 1).padStart(3, '0')}`,
            type: 'mcq_single',
            topic: `Topic ${i % 5}`,
            difficulty: 'foundation',
            questionText: `Stress question item #${i + 1}`,
            options: ['Alpha', 'Beta', 'Gamma', 'Delta'],
            correctAnswer: 'Alpha',
            steps: [],
            stats: { ...defaultQuestionStats },
            createdAt: Date.now()
          });

          // Also mutate reviewItems and flashcards periodically
          if (i % 10 === 0) {
            await db.reviewItems.put({
              id: `${bankId}:q_rapid_${i}`,
              bankId,
              questionId: `q_rapid_${i}`,
              ease: 2.5,
              intervalDays: 1,
              repetitions: 1,
              dueAt: Date.now() + 86400000,
              lastResult: 'correct',
              createdAt: Date.now()
            });
          }

          // Advance 100ms between each mutation
          await vi.advanceTimersByTimeAsync(100);

          // Zero disk/network thrashing: exportCallCount must strictly remain 0 throughout the burst
          expect(exportCallCount).toBe(0);
          expect(coordinator.isDirty).toBe(true);
        }

        // At this point, 55 * 100ms = 5.5s has elapsed since the first question write.
        // The last mutation occurred at t = 5,400ms.
        // Advancing by 9,000ms brings total time from last mutation to 9.1s (< 10s debounce)
        await vi.advanceTimersByTimeAsync(9000);
        expect(exportCallCount).toBe(0);
        expect(coordinator.isDirty).toBe(true);

        // Advance 1,200ms further (total 10.3s since the last mutation at 5,400ms)
        await vi.advanceTimersByTimeAsync(1200);

        // Coordinator should now flush exactly ONCE
        await vi.waitFor(() => {
          expect(exportCallCount).toBe(1);
        });

        expect(coordinator.isDirty).toBe(false);
        expect(coordinator.exportCount).toBe(1);

        // Verify NO DATA LOSS: All 55 questions and the question bank must be present in the backup payload
        expect(lastExportedPayload).not.toBeNull();
        const payload = lastExportedPayload as unknown as PracticeExamBackupPayload;
        expect(payload.data.questionBanks).toHaveLength(1);
        expect(payload.data.questionBanks[0].code).toBe('STRESS-101');
        expect(payload.data.questions).toHaveLength(TOTAL_QUESTIONS);
        expect(payload.data.reviewItems.length).toBeGreaterThanOrEqual(6);

        // Advance another 30 seconds into the future — verify no duplicate export occurs
        await vi.advanceTimersByTimeAsync(30000);
        expect(exportCallCount).toBe(1);
      } finally {
        coordinator.destroy();
      }
    });

    it('re-queues and handles new mutations arriving during an in-flight export without dropping records', async () => {
      let exportCallCount = 0;
      let inFlightResolve: (() => void) | null = null;

      const coordinator = new AutoBackupCoordinator(
        db,
        async (_payload) => {
          exportCallCount++;
          // Simulate slow I/O (e.g. 500ms network latency or large file write)
          if (exportCallCount === 1) {
            await new Promise<void>((res) => {
              inFlightResolve = res;
            });
          }
        },
        500 // 500ms debounce for rapid test
      );

      try {
        // Trigger initial mutation
        await db.questionBanks.put({
          id: 'bank_init',
          code: 'MATH-1',
          title: 'Initial Bank',
          subject: 'Math',
          description: 'Desc',
          outputLanguage: 'en',
          sourceSummary: 'Summary',
          questionCount: 0,
          parametricCount: 0,
          createdAt: Date.now(),
          updatedAt: Date.now()
        });

        // Trigger the initial export
        await vi.advanceTimersByTimeAsync(500);
        await vi.waitFor(() => {
          expect(exportCallCount).toBe(1);
        });
        expect(inFlightResolve).not.toBeNull();

        // While export 1 is in-flight, student performs 5 rapid answer mutations
        for (let j = 0; j < 5; j++) {
          coordinator.markDirty();
        }

        // Resolving the in-flight export
        inFlightResolve!();
        await vi.advanceTimersByTimeAsync(0);

        // Coordinator should know state is dirty again from the concurrent writes
        expect(coordinator.isDirty).toBe(true);

        // Advance remaining debounce time for the second batch
        await vi.advanceTimersByTimeAsync(500);

        await vi.waitFor(() => {
          expect(exportCallCount).toBe(2);
        });
        expect(coordinator.isDirty).toBe(false);
      } finally {
        coordinator.destroy();
      }
    });
  });

  // ==========================================================================
  // Challenge 2: Page visibilitychange Flush
  // ==========================================================================
  describe('Challenge 2: Page visibilitychange Flush (immediate write on hidden)', () => {
    it('immediately flushes dirty state on visibilitychange to hidden without dropping uncommitted mutations', async () => {
      let exportedPayload: PracticeExamBackupPayload | null = null;
      let exportCallCount = 0;

      const coordinator = new AutoBackupCoordinator(
        db,
        async (payload) => {
          exportCallCount++;
          exportedPayload = payload;
        },
        DEFAULT_DEBOUNCE_MS // 10s debounce
      );

      try {
        // Insert question bank and questions 2 seconds before tab close/hide
        await db.questionBanks.put({
          id: 'bank_vis',
          code: 'VIS-99',
          title: 'Visibility Change Subject',
          subject: 'Biology',
          description: 'Cellular biology',
          outputLanguage: 'en',
          sourceSummary: 'Notes',
          questionCount: 2,
          parametricCount: 0,
          createdAt: Date.now(),
          updatedAt: Date.now()
        });

        await db.questions.put({
          id: 'q_vis_1',
          bankId: 'bank_vis',
          serialCode: 'Q-VIS-01',
          type: 'mcq_single',
          topic: 'Mitochondria',
          difficulty: 'foundation',
          questionText: 'What is the powerhouse of the cell?',
          options: ['Mitochondria', 'Ribosome', 'Nucleus', 'Golgi'],
          correctAnswer: 'Mitochondria',
          steps: [],
          stats: { ...defaultQuestionStats },
          createdAt: Date.now()
        });

        expect(coordinator.isDirty).toBe(true);
        expect(exportCallCount).toBe(0);

        // Advance 2 seconds (well before the 10s debounce timer finishes)
        await vi.advanceTimersByTimeAsync(2000);
        expect(exportCallCount).toBe(0);
        expect(coordinator.isDirty).toBe(true);

        // Student switches tabs or minimizes browser: visibilityState becomes 'hidden'
        mockDoc.visibilityState = 'hidden';
        mockDoc.dispatchEvent(new Event('visibilitychange'));

        // Flush must occur immediately without waiting for the remaining 8 seconds
        await vi.waitFor(() => {
          expect(exportCallCount).toBe(1);
        });

        expect(coordinator.isDirty).toBe(false);
        expect(coordinator.exportCount).toBe(1);

        // Verify uncommitted mutations were not dropped
        expect(exportedPayload).not.toBeNull();
        expect((exportedPayload as any).data.questionBanks[0].code).toBe('VIS-99');
        expect((exportedPayload as any).data.questions[0].serialCode).toBe('Q-VIS-01');

        // Advance time past the original 10s debounce timer
        await vi.advanceTimersByTimeAsync(15000);

        // Timer must have been cancelled — NO redundant second export
        expect(exportCallCount).toBe(1);
      } finally {
        coordinator.destroy();
      }
    });

    it('does not trigger an export if visibility changes to hidden while not dirty', async () => {
      let exportCallCount = 0;

      const coordinator = new AutoBackupCoordinator(
        db,
        async () => {
          exportCallCount++;
        },
        DEFAULT_DEBOUNCE_MS
      );

      try {
        expect(coordinator.isDirty).toBe(false);

        // Switch to hidden while clean
        mockDoc.visibilityState = 'hidden';
        mockDoc.dispatchEvent(new Event('visibilitychange'));

        await vi.advanceTimersByTimeAsync(1000);
        expect(exportCallCount).toBe(0);
        expect(coordinator.exportCount).toBe(0);
      } finally {
        coordinator.destroy();
      }
    });

    it('handles flapping visibility transitions (visible -> hidden -> visible -> hidden) gracefully', async () => {
      let exportCallCount = 0;

      const coordinator = new AutoBackupCoordinator(
        db,
        async () => {
          exportCallCount++;
        },
        DEFAULT_DEBOUNCE_MS
      );

      try {
        // First dirty mutation
        coordinator.markDirty();

        // Hide tab -> flushes
        mockDoc.visibilityState = 'hidden';
        mockDoc.dispatchEvent(new Event('visibilitychange'));

        await vi.waitFor(() => {
          expect(exportCallCount).toBe(1);
        });

        // Tab comes back to visible (still clean)
        mockDoc.visibilityState = 'visible';
        mockDoc.dispatchEvent(new Event('visibilitychange'));
        expect(exportCallCount).toBe(1);

        // Hide again while still clean -> no redundant export
        mockDoc.visibilityState = 'hidden';
        mockDoc.dispatchEvent(new Event('visibilitychange'));
        expect(exportCallCount).toBe(1);

        // New mutation happens while hidden
        coordinator.markDirty();

        // Switch to visible and back to hidden
        mockDoc.visibilityState = 'visible';
        mockDoc.dispatchEvent(new Event('visibilitychange'));

        mockDoc.visibilityState = 'hidden';
        mockDoc.dispatchEvent(new Event('visibilitychange'));

        await vi.waitFor(() => {
          expect(exportCallCount).toBe(2);
        });
      } finally {
        coordinator.destroy();
      }
    });
  });

  // ==========================================================================
  // Challenge 3: Google Drive Token Lifecycle & Resilience
  // ==========================================================================
  describe('Challenge 3: Google Drive Token Lifecycle (401 expiration, renewal, offline queueing)', () => {
    it('detects 401 token expiration and rejects API operations with descriptive 401 error', async () => {
      // Seed initial backup in Drive server
      driveServer.files.set('existing_file_id', {
        id: 'existing_file_id',
        name: 'practice-exam-backup-latest.json',
        parents: ['appDataFolder'],
        modifiedTime: new Date().toISOString(),
        size: 1024,
        content: '{}'
      });

      // Set token to expired in the server mock
      driveServer.tokenExpiresAt = Date.now() - 10000;

      await expect(findBackupFileId(driveServer.currentValidToken, driveServer)).rejects.toThrow(
        /Drive (?:upload|search) failed \(401\)/
      );

      await expect(listDriveBackups(driveServer, driveServer.currentValidToken)).rejects.toThrow(
        /Failed to list Drive backups \(401\)/
      );

      await expect(
        downloadBackupFromDrive(driveServer, driveServer.currentValidToken, 'existing_file_id')
      ).rejects.toThrow(/Drive download failed \(401\)/);
    });

    it('proactively performs silent iframe renewal within 5-minute expiration window', async () => {
      initGoogleDriveClient('test_client_id');

      // Test Case 1: Token expires in 6 minutes (> 5 min threshold)
      const validAuth: StoredGoogleAuth = {
        id: 'google_drive_auth',
        accessToken: 'token_valid_for_6m',
        expiresAt: Date.now() + 6 * 60 * 1000,
        userEmail: 'student@campus.edu',
        connected: true
      };
      await saveStoredAuth(validAuth);

      let requestedOptions: any = null;
      const googleObj = (globalThis as any).google;
      googleObj.accounts.oauth2.initTokenClient = (config: any) => ({
        requestAccessToken: (options?: any) => {
          requestedOptions = options;
          config.callback({
            access_token: 'new_token_789',
            expires_in: 3600
          });
        }
      });
      initGoogleDriveClient('test_client_id');

      const tokenNoRefresh = await checkAndRefreshToken();
      expect(tokenNoRefresh).toBe('token_valid_for_6m');
      expect(requestedOptions).toBeNull(); // No request made

      // Test Case 2: Token expires in 4 minutes (< 5 min threshold)
      const expiringAuth: StoredGoogleAuth = {
        id: 'google_drive_auth',
        accessToken: 'token_expiring_in_4m',
        expiresAt: Date.now() + 4 * 60 * 1000,
        userEmail: 'student@campus.edu',
        connected: true
      };
      await saveStoredAuth(expiringAuth);

      const refreshedToken = await checkAndRefreshToken();
      expect(requestedOptions).toEqual({ prompt: '' }); // Silent iframe renewal prompt
      expect(refreshedToken).toBe('new_token_789');

      const finalAuth = getGoogleDriveSyncStatus();
      expect(finalAuth.connected).toBe(true);
      expect(finalAuth.status).toBe('synced');
    });

    it('retains dirty state in coordinator during network disconnection and successfully syncs when restored', async () => {
      let exportAttempts = 0;
      let networkOnline = false;

      const coordinator = new AutoBackupCoordinator(
        db,
        async (_payload) => {
          exportAttempts++;
          if (!networkOnline) {
            throw new TypeError('Failed to fetch: Network unreachable');
          }
        },
        200
      );

      try {
        // Student mutates state while offline
        await db.questionBanks.put({
          id: 'bank_offline',
          code: 'OFFLINE-1',
          title: 'Offline Question Bank',
          subject: 'Offline Test',
          description: 'Network partition test',
          outputLanguage: 'en',
          sourceSummary: 'Offline',
          questionCount: 0,
          parametricCount: 0,
          createdAt: Date.now(),
          updatedAt: Date.now()
        });

        // Trigger export attempt while offline
        await vi.advanceTimersByTimeAsync(200);

        await vi.waitFor(() => {
          expect(exportAttempts).toBe(1);
        });

        // CRITICAL INVARIANT: isDirty MUST remain true so uncommitted data is NOT dropped!
        expect(coordinator.isDirty).toBe(true);
        expect(coordinator.getTelemetry().lastExportStatus).toBe('error');
        expect(coordinator.getTelemetry().lastError).toContain('Network unreachable');

        // Network recovers
        networkOnline = true;

        // Next trigger occurs (e.g. user completes an answer or clicks export now)
        await coordinator.flush();

        expect(exportAttempts).toBe(2);
        expect(coordinator.isDirty).toBe(false);
        expect(coordinator.getTelemetry().lastExportStatus).toBe('success');
      } finally {
        coordinator.destroy();
      }
    });

    it('updates status to reauth_needed when silent token refresh fails with consent_required', async () => {
      const expiredAuth: StoredGoogleAuth = {
        id: 'google_drive_auth',
        accessToken: 'expired_token',
        expiresAt: Date.now() - 5000,
        userEmail: 'student@campus.edu',
        connected: true
      };
      await saveStoredAuth(expiredAuth);

      const googleObj = (globalThis as any).google;
      googleObj.accounts.oauth2.initTokenClient = (config: any) => ({
        requestAccessToken: () => {
          config.callback({ error: 'consent_required' });
        }
      });
      initGoogleDriveClient('test_client_id');

      await expect(checkAndRefreshToken()).rejects.toThrow(
        /Silent token renewal failed: consent_required/
      );

      const status = getGoogleDriveSyncStatus();
      expect(status.status).toBe('reauth_needed');
      expect(status.lastStatus).toBe('reconnect_needed');
    });
  });

  // ==========================================================================
  // Challenge 4: File System Access API Stream Abort Safety
  // ==========================================================================
  describe('Challenge 4: File System Access API Stream Abort Safety (Atomicity)', () => {
    it('verifies that an aborted write stream leaves the previous file untouched byte-for-byte', async () => {
      const dirHandle = fsaMock.defaultHandle;

      // 1. Establish initial valid golden snapshot
      const goldenPayload: PracticeExamBackupPayload = {
        meta: {
          formatVersion: 1,
          appVersion: '1.0.0',
          dexieSchemaVersion: 5,
          exportedAt: 1700000000000,
          exportedAtIso: new Date(1700000000000).toISOString(),
          appName: 'PracticeExam',
          checksum: 'golden_checksum_123',
          stats: {
            questionBanksCount: 1,
            questionsCount: 1,
            examSessionsCount: 0,
            reviewItemsCount: 0,
            learnerMemoryCount: 0,
            flashcardsCount: 0,
            chatThreadsCount: 0,
            artifactsCount: 0,
            settingsIncluded: true
          }
        },
        data: {
          questionBanks: [
            {
              id: 'bank_golden',
              code: 'GOLD-100',
              title: 'Golden Standard Bank',
              subject: 'Physics',
              description: 'Untouched reference',
              outputLanguage: 'en',
              sourceSummary: 'Gold syllabus',
              questionCount: 1,
              parametricCount: 0,
              createdAt: 1700000000000,
              updatedAt: 1700000000000
            }
          ],
          questions: [
            {
              id: 'q_gold_1',
              bankId: 'bank_golden',
              serialCode: 'Q-GOLD-01',
              type: 'mcq_single',
              topic: 'Constants',
              difficulty: 'foundation',
              questionText: 'What is the speed of light in vacuum?',
              options: ['$3 \\times 10^8$ m/s', '$3 \\times 10^6$ m/s'],
              correctAnswer: '$3 \\times 10^8$ m/s',
              steps: [],
              stats: { ...defaultQuestionStats },
              createdAt: 1700000000000
            }
          ],
          examSessions: [],
          reviewItems: [],
          learnerMemory: [],
          flashcards: []
        }
      };

      const goldenJson = JSON.stringify(goldenPayload, null, 2);
      await writeAtomicBackupFile(
        dirHandle as unknown as FileSystemDirectoryHandle,
        DEFAULT_BACKUP_FILENAME,
        goldenJson
      );

      // Verify file was written and matches goldenJson exactly
      const preCheck = await readLatestBackupFromDirectory(
        dirHandle as unknown as FileSystemDirectoryHandle
      );
      expect(preCheck.meta.checksum).toBe('golden_checksum_123');
      expect(preCheck.data.questionBanks[0].code).toBe('GOLD-100');

      // 2. Now simulate an interrupted / aborted write
      const targetFileHandle = await dirHandle.getFileHandle(DEFAULT_BACKUP_FILENAME);
      const writable = await targetFileHandle.createWritable({ keepExistingData: false });
      const abortSpy = vi.spyOn(writable, 'abort');

      // Intercept fileHandle.createWritable to return our tracked writable whose write throws
      vi.spyOn(targetFileHandle, 'createWritable').mockResolvedValueOnce(writable);
      vi.spyOn(writable, 'write').mockImplementationOnce(async () => {
        // Write partial corrupted data into the temporary buffer, then throw
        throw new Error('Simulated I/O disk disconnect during write');
      });

      // Attempt to write corrupted snapshot
      const corruptedData = '{"meta": {"corrupted": true, "data": null}';
      await expect(
        writeAtomicBackupFile(
          dirHandle as unknown as FileSystemDirectoryHandle,
          DEFAULT_BACKUP_FILENAME,
          corruptedData
        )
      ).rejects.toThrow('Simulated I/O disk disconnect during write');

      // Verify writable.abort() was invoked
      expect(abortSpy).toHaveBeenCalled();

      // 3. CRITICAL ATOMICITY CHECK: Verify previous file was left completely untouched!
      const postAbortFile = await dirHandle.getFileHandle(DEFAULT_BACKUP_FILENAME);
      const fileData = await postAbortFile.getFile();
      const contentAfterAbort = await fileData.text();

      expect(contentAfterAbort).toBe(goldenJson);

      const parsedAfterAbort = JSON.parse(contentAfterAbort) as PracticeExamBackupPayload;
      expect(parsedAfterAbort.meta.appName).toBe('PracticeExam');
      expect(parsedAfterAbort.meta.checksum).toBe('golden_checksum_123');
      expect(parsedAfterAbort.data.questionBanks[0].code).toBe('GOLD-100');
      expect(parsedAfterAbort.data.questions[0].serialCode).toBe('Q-GOLD-01');

      // 4. Verify subsequent valid write cleanly updates the file
      const v2Payload: PracticeExamBackupPayload = {
        ...goldenPayload,
        meta: {
          ...goldenPayload.meta,
          checksum: 'v2_clean_checksum'
        },
        data: {
          ...goldenPayload.data,
          questionBanks: [
            {
              ...goldenPayload.data.questionBanks[0],
              code: 'GOLD-200'
            }
          ]
        }
      };

      await exportBackupToDirectory(dirHandle as unknown as FileSystemDirectoryHandle, v2Payload, {
        writeDailySnapshot: false
      });

      const postRecovery = await readLatestBackupFromDirectory(
        dirHandle as unknown as FileSystemDirectoryHandle
      );
      expect(postRecovery.meta.checksum).toBe('v2_clean_checksum');
      expect(postRecovery.data.questionBanks[0].code).toBe('GOLD-200');
    });
  });
});
