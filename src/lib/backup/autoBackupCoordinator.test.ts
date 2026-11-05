import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  AutoBackupCoordinator,
  initAutoBackupCoordinator,
  getAutoBackupCoordinator,
  triggerManualBackup,
  getAutoBackupTelemetry,
  SYNC_STATUS_EVENT
} from './autoBackupCoordinator';
import { MockPracticeExamDB, defaultQuestionStats } from '../../test/e2e/harness/mockDexie';
import { installMockFSA } from '../../test/e2e/harness/mockFSA';
import {
  saveDirectoryConfig,
  clearSavedDirectoryHandle,
  readLatestBackupFromDirectory
} from './fileSystemSync';
import type { PracticeExamBackupPayload } from './types';

describe('AutoBackupCoordinator Unit Tests', () => {
  let db: MockPracticeExamDB;
  let fsaMock: ReturnType<typeof installMockFSA>;

  beforeEach(async () => {
    vi.useFakeTimers();
    db = new MockPracticeExamDB();
    fsaMock = installMockFSA(true);
    await clearSavedDirectoryHandle();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    fsaMock.uninstall();
    const existing = getAutoBackupCoordinator();
    if (existing) {
      existing.destroy();
    }
  });

  // ==========================================
  // 1. Debounced Table Mutation Trigger (Trigger 1)
  // ==========================================
  describe('Trigger 1: Debounced Mutation Hooks', () => {
    it('marks coordinator dirty when a question bank is added, and flushes after debounce', async () => {
      let exportCalledWith: PracticeExamBackupPayload | null = null;
      const coordinator = new AutoBackupCoordinator(
        db,
        async (payload) => {
          exportCalledWith = payload;
        },
        500 // 500ms debounce
      );

      try {
        expect(coordinator.isDirty).toBe(false);
        expect(coordinator.exportCount).toBe(0);

        // Mutate db: insert question bank
        await db.questionBanks.put({
          id: 'bank-auto-1',
          code: 'MATH-101',
          title: 'Calculus I',
          subject: 'Mathematics',
          description: 'Limits and derivatives',
          outputLanguage: 'en',
          sourceSummary: 'Calculus syllabus',
          questionCount: 1,
          parametricCount: 0,
          createdAt: Date.now(),
          updatedAt: Date.now()
        });

        expect(coordinator.isDirty).toBe(true);
        expect(exportCalledWith).toBeNull();

        // Advance timer by 400ms (before debounce finishes)
        await vi.advanceTimersByTimeAsync(400);
        expect(exportCalledWith).toBeNull();

        // Advance remaining debounce time
        await vi.advanceTimersByTimeAsync(150);

        await vi.waitFor(() => {
          expect(coordinator.exportCount).toBe(1);
        });

        expect(coordinator.isDirty).toBe(false);
        expect(exportCalledWith).not.toBeNull();
        expect(
          (exportCalledWith as PracticeExamBackupPayload | null)?.data.questionBanks[0].code
        ).toBe('MATH-101');
      } finally {
        coordinator.destroy();
      }
    });

    it('coalesces multiple rapid mutations into a single export after debounce resets', async () => {
      let exportCallCount = 0;
      const coordinator = new AutoBackupCoordinator(
        db,
        async () => {
          exportCallCount++;
        },
        1000 // 1s debounce
      );

      try {
        // Sequence of 5 mutations spaced 200ms apart
        for (let i = 0; i < 5; i++) {
          await db.questions.put({
            id: `q-rapid-${i}`,
            bankId: 'bank-1',
            serialCode: `Q-${i}`,
            type: 'mcq_single',
            topic: 'Algebra',
            difficulty: 'foundation',
            questionText: `Question ${i}`,
            options: ['A', 'B', 'C', 'D'],
            correctAnswer: 'A',
            steps: [],
            stats: { ...defaultQuestionStats },
            createdAt: Date.now()
          });

          await vi.advanceTimersByTimeAsync(200);
        }

        // At this point, 5 * 200ms = 1000ms has elapsed, but each write reset the 1s timer!
        expect(exportCallCount).toBe(0);
        expect(coordinator.isDirty).toBe(true);

        // Advance remaining 1000ms after the last write
        await vi.advanceTimersByTimeAsync(1000);

        // Only ONE single export should have fired
        await vi.waitFor(() => {
          expect(exportCallCount).toBe(1);
        });
        expect(coordinator.isDirty).toBe(false);
      } finally {
        coordinator.destroy();
      }
    });

    it('listens to examSessions, reviewItems, and flashcards mutations', async () => {
      let exportCallCount = 0;
      const coordinator = new AutoBackupCoordinator(
        db,
        async () => {
          exportCallCount++;
        },
        100
      );

      try {
        // Mutate examSessions
        await db.examSessions.put({
          id: 'sess-1',
          bankId: 'bank-1',
          bankTitle: 'Calculus I',
          mode: 'timed',
          selectionStrategy: 'random',
          timeLimitSec: 1800,
          elapsedSec: 1200,
          startedAt: Date.now(),
          completedAt: Date.now(),
          status: 'completed',
          score: 80,
          totalQuestions: 1,
          items: []
        });
        expect(coordinator.isDirty).toBe(true);
        await vi.advanceTimersByTimeAsync(150);
        await vi.waitFor(() => {
          expect(exportCallCount).toBe(1);
        });

        // Mutate reviewItems
        await db.reviewItems.put({
          id: 'bank-1:q-1',
          bankId: 'bank-1',
          questionId: 'q-1',
          ease: 2.5,
          intervalDays: 1,
          repetitions: 1,
          dueAt: Date.now() + 86400000,
          lastResult: 'correct',
          createdAt: Date.now()
        });
        expect(coordinator.isDirty).toBe(true);
        await vi.advanceTimersByTimeAsync(150);
        await vi.waitFor(() => {
          expect(exportCallCount).toBe(2);
        });

        // Mutate flashcards
        await db.flashcards.put({
          id: 'fc-1',
          bankId: 'bank-1',
          front: 'Velocity',
          back: 'Rate of change of displacement',
          dueAt: Date.now(),
          intervalDays: 1,
          ease: 2.5,
          repetitions: 0,
          source: 'manual',
          lastResult: null,
          createdAt: Date.now()
        });
        expect(coordinator.isDirty).toBe(true);
        await vi.advanceTimersByTimeAsync(150);
        await vi.waitFor(() => {
          expect(exportCallCount).toBe(3);
        });
      } finally {
        coordinator.destroy();
      }
    });
  });

  // ==========================================
  // 2. Visibility Change Flush (Trigger 2)
  // ==========================================
  describe('Trigger 2: Page Visibility Change Flush', () => {
    it('flushes immediately when onVisibilityHidden is triggered while dirty', async () => {
      let exported = false;
      const coordinator = new AutoBackupCoordinator(
        db,
        async () => {
          exported = true;
        },
        10000 // 10s debounce
      );

      try {
        coordinator.markDirty();
        expect(coordinator.isDirty).toBe(true);
        expect(exported).toBe(false);

        // Visibility becomes hidden before debounce timer expires
        await coordinator.onVisibilityHidden();

        expect(exported).toBe(true);
        expect(coordinator.isDirty).toBe(false);
        expect(coordinator.exportCount).toBe(1);
      } finally {
        coordinator.destroy();
      }
    });

    it('does not flush when onVisibilityHidden is called if not dirty', async () => {
      let exported = false;
      const coordinator = new AutoBackupCoordinator(
        db,
        async () => {
          exported = true;
        },
        10000
      );

      try {
        expect(coordinator.isDirty).toBe(false);
        await coordinator.onVisibilityHidden();
        expect(exported).toBe(false);
        expect(coordinator.exportCount).toBe(0);
      } finally {
        coordinator.destroy();
      }
    });
  });

  // ==========================================
  // 3. Heartbeat Sweep (Trigger 3)
  // ==========================================
  describe('Trigger 3: Periodic Heartbeat Sweep', () => {
    it('periodically flushes dirty data on heartbeat interval', async () => {
      let exportCallCount = 0;
      const heartbeatMs = 60000; // 1 min heartbeat for test

      const coordinator = new AutoBackupCoordinator(db, {
        onExport: async () => {
          exportCallCount++;
        },
        debounceMs: 10000,
        heartbeatMs,
        enableHeartbeat: true
      });

      try {
        // Manually mark dirty without running debounce (simulate slow background accumulation)
        coordinator.isDirty = true;
        expect(exportCallCount).toBe(0);

        // Advance by heartbeat interval
        await vi.advanceTimersByTimeAsync(heartbeatMs);

        await vi.waitFor(() => {
          expect(exportCallCount).toBe(1);
        });
        expect(coordinator.isDirty).toBe(false);
      } finally {
        coordinator.destroy();
      }
    });
  });

  // ==========================================
  // 4. Manual "Export Now" Flush (Trigger 4)
  // ==========================================
  describe('Trigger 4: Manual Export Now', () => {
    it('forces export immediately via exportNow even when isDirty is false', async () => {
      let exportCallCount = 0;
      const coordinator = new AutoBackupCoordinator(
        db,
        async () => {
          exportCallCount++;
        },
        10000
      );

      try {
        expect(coordinator.isDirty).toBe(false);
        await coordinator.exportNow();

        expect(exportCallCount).toBe(1);
        expect(coordinator.exportCount).toBe(1);
        expect(coordinator.getTelemetry().lastExportStatus).toBe('success');
      } finally {
        coordinator.destroy();
      }
    });
  });

  // ==========================================
  // 5. Default FSA Export & Permission Flow
  // ==========================================
  describe('Default Production FSA Export Workflow', () => {
    it('exports to saved directory handle when onExport is not provided', async () => {
      const handle = fsaMock.defaultHandle;
      await saveDirectoryConfig({
        handle: handle as unknown as FileSystemDirectoryHandle,
        folderName: 'AutoBackupDir'
      });

      await db.seedRealisticDataset();

      // Coordinator without onExport callback (uses fileSystemSync internally)
      const coordinator = new AutoBackupCoordinator(db, {
        debounceMs: 100
      });

      try {
        await coordinator.exportNow();

        expect(coordinator.exportCount).toBe(1);
        const telemetry = coordinator.getTelemetry();
        expect(telemetry.lastExportStatus).toBe('success');
        expect(telemetry.lastExportTimestamp).toBeGreaterThan(0);

        // Verify file was written to mock directory
        const readBack = await readLatestBackupFromDirectory(
          handle as unknown as FileSystemDirectoryHandle
        );
        expect(readBack.meta.appName).toBe('PracticeExam');
        expect(readBack.data.questions).toHaveLength(3);
      } finally {
        coordinator.destroy();
      }
    });

    it('sets status to idle and does not throw when no directory handle is configured', async () => {
      await clearSavedDirectoryHandle();

      const coordinator = new AutoBackupCoordinator(db, {
        debounceMs: 100
      });

      try {
        await coordinator.exportNow();

        expect(coordinator.exportCount).toBe(0);
        const telemetry = coordinator.getTelemetry();
        expect(telemetry.lastExportStatus).toBe('idle');
      } finally {
        coordinator.destroy();
      }
    });

    it('sets status to permission_required when directory handle permission is prompt', async () => {
      const handle = fsaMock.defaultHandle;
      handle.permissionState = 'prompt';

      await saveDirectoryConfig({
        handle: handle as unknown as FileSystemDirectoryHandle
      });

      const coordinator = new AutoBackupCoordinator(db, {
        debounceMs: 100
      });

      try {
        await coordinator.exportNow();

        expect(coordinator.exportCount).toBe(0);
        const telemetry = coordinator.getTelemetry();
        expect(telemetry.lastExportStatus).toBe('permission_required');
      } finally {
        coordinator.destroy();
      }
    });
  });

  // ==========================================
  // 6. Real-Time Telemetry & Event Dispatching
  // ==========================================
  describe('Telemetry & Event Dispatching', () => {
    it('dispatches practice-exam:sync-status custom event on window', async () => {
      const mockWindow = new EventTarget();
      vi.stubGlobal('window', mockWindow);

      const events: any[] = [];
      const listener = (e: any) => {
        events.push(e.detail);
      };

      mockWindow.addEventListener(SYNC_STATUS_EVENT, listener);

      const coordinator = new AutoBackupCoordinator(
        db,
        async () => {
          // simulation
        },
        100
      );

      try {
        coordinator.markDirty();

        // Verify markDirty dispatched dirty telemetry
        const dirtyEvent = events.find((ev) => ev.isDirty === true);
        expect(dirtyEvent).toBeDefined();

        await vi.advanceTimersByTimeAsync(150);

        // Verify success telemetry dispatched
        await vi.waitFor(() => {
          const successEvent = events.find((ev) => ev.lastExportStatus === 'success');
          expect(successEvent).toBeDefined();
          expect(successEvent.exportCount).toBe(1);
        });
      } finally {
        mockWindow.removeEventListener(SYNC_STATUS_EVENT, listener);
        coordinator.destroy();
        vi.unstubAllGlobals();
      }
    });

    it('retains isDirty=true and reports status=error when export handler throws', async () => {
      const coordinator = new AutoBackupCoordinator(
        db,
        async () => {
          throw new Error('Simulated network/disk crash');
        },
        100
      );

      try {
        coordinator.markDirty();
        await expect(coordinator.flush()).rejects.toThrow('Simulated network/disk crash');

        // Critical safety check: dirty flag must stay true so data is not lost!
        expect(coordinator.isDirty).toBe(true);
        const telemetry = coordinator.getTelemetry();
        expect(telemetry.lastExportStatus).toBe('error');
        expect(telemetry.lastError).toBe('Simulated network/disk crash');
      } finally {
        coordinator.destroy();
      }
    });
  });

  // ==========================================
  // 7. Singleton Management
  // ==========================================
  describe('Singleton helpers', () => {
    it('initializes and manages active global coordinator singleton', async () => {
      let exportFired = false;
      const coordinator = initAutoBackupCoordinator(db, {
        onExport: async () => {
          exportFired = true;
        }
      });

      expect(getAutoBackupCoordinator()).toBe(coordinator);

      await triggerManualBackup();
      expect(exportFired).toBe(true);

      const telemetry = getAutoBackupTelemetry();
      expect(telemetry?.exportCount).toBe(1);
      expect(telemetry?.lastExportStatus).toBe('success');

      coordinator.destroy();
    });
  });
});
