import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  isFileSystemAccessSupported,
  selectBackupDirectory,
  getSavedDirectoryConfig,
  saveDirectoryConfig,
  getSavedDirectoryHandle,
  clearSavedDirectoryHandle,
  updateStoredExportStatus,
  queryDirectoryPermission,
  requestDirectoryPermission,
  writeAtomicBackupFile,
  exportBackupToDirectory,
  readBackupFromDirectory,
  readLatestBackupFromDirectory,
  DEFAULT_BACKUP_FILENAME
} from './fileSystemSync';
import { MockDirectoryHandle, installMockFSA } from '../../test/e2e/harness/mockFSA';
import type { PracticeExamBackupPayload } from './types';

function createMockPayload(
  overrides?: Partial<PracticeExamBackupPayload>
): PracticeExamBackupPayload {
  const exportedAt = Date.now();
  return {
    meta: {
      formatVersion: 1,
      appVersion: '1.0.0',
      dexieSchemaVersion: 5,
      exportedAt,
      exportedAtIso: new Date(exportedAt).toISOString(),
      appName: 'PracticeExam',
      checksum: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      stats: {
        questionBanksCount: 1,
        questionsCount: 2,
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
          id: 'bank-1',
          code: 'PHYS-101',
          title: 'Physics Mechanics',
          subject: 'Physics',
          description: 'Mechanics',
          outputLanguage: 'en',
          sourceSummary: 'Intro Physics',
          questionCount: 2,
          parametricCount: 0,
          createdAt: exportedAt,
          updatedAt: exportedAt
        }
      ],
      questions: [
        {
          id: 'q-1',
          bankId: 'bank-1',
          serialCode: 'Q-PHYS-01',
          type: 'mcq_single',
          topic: 'Kinematics',
          difficulty: 'foundation',
          questionText: 'What is acceleration due to gravity?',
          options: ['9.8 m/s^2', '3.0 m/s^2', '1.0 m/s^2', '0 m/s^2'],
          correctAnswer: '9.8 m/s^2',
          steps: [],
          stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
          createdAt: exportedAt
        },
        {
          id: 'q-2',
          bankId: 'bank-1',
          serialCode: 'Q-PHYS-02',
          type: 'mcq_single',
          topic: 'Forces',
          difficulty: 'foundation',
          questionText: 'Newton second law relates force to:',
          options: ['Mass and acceleration', 'Velocity', 'Energy', 'Power'],
          correctAnswer: 'Mass and acceleration',
          steps: [],
          stats: { timesSeen: 0, timesCorrect: 0, timesWrong: 0, bookmarked: false },
          createdAt: exportedAt
        }
      ],
      examSessions: [],
      reviewItems: [],
      learnerMemory: [],
      flashcards: []
    },
    ...overrides
  };
}

describe('fileSystemSync Unit Tests', () => {
  let fsaMock: ReturnType<typeof installMockFSA>;

  beforeEach(async () => {
    fsaMock = installMockFSA(true);
    await clearSavedDirectoryHandle();
  });

  afterEach(() => {
    fsaMock.uninstall();
  });

  // ==========================================
  // 1. Browser Detection
  // ==========================================
  describe('isFileSystemAccessSupported', () => {
    it('returns true when showDirectoryPicker is defined on globalThis or window', () => {
      expect(isFileSystemAccessSupported()).toBe(true);
    });

    it('returns false when showDirectoryPicker is absent', () => {
      fsaMock.uninstall();
      installMockFSA(false);
      expect(isFileSystemAccessSupported()).toBe(false);
    });
  });

  // ==========================================
  // 2. Directory Selection & Storage
  // ==========================================
  describe('selectBackupDirectory & config storage', () => {
    it('throws when File System Access API is not supported', async () => {
      fsaMock.uninstall();
      installMockFSA(false);
      await expect(selectBackupDirectory()).rejects.toThrow(/not supported/i);
    });

    it('invokes picker, saves directory handle, and returns handle with folderName', async () => {
      const handle = await selectBackupDirectory();
      expect(handle).toBeDefined();
      expect(handle.name).toBe('TestBackups');
      expect((handle as any).folderName).toBe('TestBackups');

      // Verify persistence
      const savedHandle = await getSavedDirectoryHandle();
      expect(savedHandle).toBe(handle);

      const config = await getSavedDirectoryConfig();
      expect(config).not.toBeNull();
      expect(config?.folderName).toBe('TestBackups');
      expect(config?.lastExportStatus).toBe('success');
      expect(config?.lastExportTimestamp).toBeNull();
    });

    it('clearSavedDirectoryHandle removes stored configuration', async () => {
      await selectBackupDirectory();
      expect(await getSavedDirectoryHandle()).not.toBeNull();

      await clearSavedDirectoryHandle();
      expect(await getSavedDirectoryHandle()).toBeNull();
      expect(await getSavedDirectoryConfig()).toBeNull();
    });

    it('updateStoredExportStatus modifies export timestamp and status without losing handle', async () => {
      const handle = await selectBackupDirectory();
      const exportTime = Date.now() + 1000;

      await updateStoredExportStatus('success', exportTime);
      let config = await getSavedDirectoryConfig();
      expect(config?.lastExportStatus).toBe('success');
      expect(config?.lastExportTimestamp).toBe(exportTime);
      expect(config?.handle).toBe(handle);

      await updateStoredExportStatus('permission_required', exportTime, 'User prompt needed');
      config = await getSavedDirectoryConfig();
      expect(config?.lastExportStatus).toBe('permission_required');
      expect(config?.lastError).toBe('User prompt needed');
      expect(config?.handle).toBe(handle);
    });

    it('saveDirectoryConfig preserves existing properties on partial updates', async () => {
      const dirHandle = new MockDirectoryHandle('CustomFolder');
      const saved = await saveDirectoryConfig({
        handle: dirHandle as unknown as FileSystemDirectoryHandle,
        folderName: 'CustomFolder',
        autoExportOnExamComplete: false
      });

      expect(saved.folderName).toBe('CustomFolder');
      expect(saved.autoExportOnExamComplete).toBe(false);
      expect(saved.autoExportOnBankChange).toBe(true);
    });
  });

  // ==========================================
  // 3. Permissions Management
  // ==========================================
  describe('Permissions: queryDirectoryPermission & requestDirectoryPermission', () => {
    it('queryDirectoryPermission queries readwrite permission non-intrusively', async () => {
      const handle = fsaMock.defaultHandle;

      handle.permissionState = 'granted';
      expect(await queryDirectoryPermission(handle as unknown as FileSystemDirectoryHandle)).toBe(
        'granted'
      );

      handle.permissionState = 'prompt';
      expect(await queryDirectoryPermission(handle as unknown as FileSystemDirectoryHandle)).toBe(
        'prompt'
      );

      handle.permissionState = 'denied';
      expect(await queryDirectoryPermission(handle as unknown as FileSystemDirectoryHandle)).toBe(
        'denied'
      );
    });

    it('queryDirectoryPermission returns granted when handle does not implement method', async () => {
      const bareHandle = { name: 'bare' } as FileSystemDirectoryHandle;
      expect(await queryDirectoryPermission(bareHandle)).toBe('granted');
    });

    it('requestDirectoryPermission succeeds with active user gesture', async () => {
      const handle = fsaMock.defaultHandle;
      handle.permissionState = 'prompt';
      handle.userGestureActive = true;

      const result = await requestDirectoryPermission(
        handle as unknown as FileSystemDirectoryHandle
      );
      expect(result).toBe('granted');
      expect(handle.permissionState).toBe('granted');
    });

    it('requestDirectoryPermission throws SecurityError without user gesture', async () => {
      const handle = fsaMock.defaultHandle;
      handle.permissionState = 'prompt';
      handle.userGestureActive = false;

      await expect(
        requestDirectoryPermission(handle as unknown as FileSystemDirectoryHandle)
      ).rejects.toThrow(/Must be handling a user gesture/i);
    });
  });

  // ==========================================
  // 4. Atomic File Writing & Export
  // ==========================================
  describe('writeAtomicBackupFile & exportBackupToDirectory', () => {
    it('writeAtomicBackupFile writes full string content using stream close', async () => {
      const handle = fsaMock.defaultHandle;
      const testContent = JSON.stringify({ hello: 'world' });

      await writeAtomicBackupFile(
        handle as unknown as FileSystemDirectoryHandle,
        'test.json',
        testContent
      );

      const fileHandle = await handle.getFileHandle('test.json');
      const file = await fileHandle.getFile();
      expect(await file.text()).toBe(testContent);
    });

    it('writeAtomicBackupFile aborts stream and throws on write failure', async () => {
      const handle = fsaMock.defaultHandle;
      const fileHandle = await handle.getFileHandle('crash.json', { create: true });
      const writable = await fileHandle.createWritable();
      const abortSpy = vi.spyOn(writable, 'abort');

      // Force createWritable to return writable whose write throws
      vi.spyOn(fileHandle, 'createWritable').mockResolvedValueOnce(writable);
      vi.spyOn(writable, 'write').mockRejectedValueOnce(new Error('Disk full simulated'));

      await expect(
        writeAtomicBackupFile(handle as unknown as FileSystemDirectoryHandle, 'crash.json', 'data')
      ).rejects.toThrow('Disk full simulated');

      expect(abortSpy).toHaveBeenCalled();
    });

    it('exportBackupToDirectory rejects with NotAllowedError if permission is denied', async () => {
      const handle = fsaMock.defaultHandle;
      handle.permissionState = 'denied';

      const payload = createMockPayload();
      await expect(
        exportBackupToDirectory(handle as unknown as FileSystemDirectoryHandle, payload)
      ).rejects.toThrow(/Permission denied/);
    });

    it('exportBackupToDirectory writes rolling latest and daily snapshot by default', async () => {
      const handle = fsaMock.defaultHandle;
      const payload = createMockPayload();

      const result = await exportBackupToDirectory(
        handle as unknown as FileSystemDirectoryHandle,
        payload
      );

      expect(result.filename).toBe(DEFAULT_BACKUP_FILENAME);
      expect(result.timestamp).toBe(payload.meta.exportedAt);
      expect(result.dailySnapshotFilename).toBeDefined();

      // Verify rolling file exists and is valid
      const latestFile = await handle.getFileHandle(DEFAULT_BACKUP_FILENAME);
      expect(latestFile).toBeDefined();
      const latestContent = JSON.parse(await (await latestFile.getFile()).text());
      expect(latestContent.meta.appName).toBe('PracticeExam');
      expect(latestContent.data.questionBanks[0].code).toBe('PHYS-101');

      // Verify daily snapshot exists
      const dailyFile = await handle.getFileHandle(result.dailySnapshotFilename!);
      expect(dailyFile).toBeDefined();
      const dailyContent = JSON.parse(await (await dailyFile.getFile()).text());
      expect(dailyContent.meta.exportedAt).toBe(payload.meta.exportedAt);
    });

    it('exportBackupToDirectory skips daily snapshot when writeDailySnapshot is false', async () => {
      const handle = fsaMock.defaultHandle;
      const payload = createMockPayload();

      const result = await exportBackupToDirectory(
        handle as unknown as FileSystemDirectoryHandle,
        payload,
        { writeDailySnapshot: false }
      );

      expect(result.filename).toBe(DEFAULT_BACKUP_FILENAME);
      expect(result.dailySnapshotFilename).toBeUndefined();

      // Only latest file should exist
      const latestFile = await handle.getFileHandle(DEFAULT_BACKUP_FILENAME);
      expect(latestFile).toBeDefined();
    });
  });

  // ==========================================
  // 5. Reading Backups
  // ==========================================
  describe('readBackupFromDirectory & readLatestBackupFromDirectory', () => {
    it('reads and parses rolling latest backup', async () => {
      const handle = fsaMock.defaultHandle;
      const originalPayload = createMockPayload();

      await exportBackupToDirectory(
        handle as unknown as FileSystemDirectoryHandle,
        originalPayload
      );

      const readPayload = await readLatestBackupFromDirectory(
        handle as unknown as FileSystemDirectoryHandle
      );
      expect(readPayload.meta.appName).toBe('PracticeExam');
      expect(readPayload.meta.checksum).toBe(originalPayload.meta.checksum);
      expect(readPayload.data.questions).toHaveLength(2);
      expect(readPayload.data.questions[0].topic).toBe('Kinematics');
    });

    it('reads custom named backup file', async () => {
      const handle = fsaMock.defaultHandle;
      const payload = createMockPayload();
      const customFilename = 'custom-exam-snapshot.json';

      await writeAtomicBackupFile(
        handle as unknown as FileSystemDirectoryHandle,
        customFilename,
        JSON.stringify(payload)
      );

      const readPayload = await readBackupFromDirectory(
        handle as unknown as FileSystemDirectoryHandle,
        customFilename
      );
      expect(readPayload.meta.stats.questionsCount).toBe(2);
    });

    it('throws NotFoundError when reading a non-existent backup file', async () => {
      const handle = fsaMock.defaultHandle;
      await expect(
        readBackupFromDirectory(
          handle as unknown as FileSystemDirectoryHandle,
          'non-existent-file.json'
        )
      ).rejects.toThrow(/not found/i);
    });
  });
});
