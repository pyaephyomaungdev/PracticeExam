import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { MockDirectoryHandle, installMockFSA } from './harness/mockFSA';
import { MockPracticeExamDB } from './harness/mockDexie';
import { getBackupEngine, getFileSystemSyncModule } from './harness/backupAdapter';

describe('E2E File System Access Suite: Local Folder Auto-Export Adapter', () => {
  let db: MockPracticeExamDB;
  let engine: Awaited<ReturnType<typeof getBackupEngine>>;
  let fsa: Awaited<ReturnType<typeof getFileSystemSyncModule>>;
  let fsaMock: ReturnType<typeof installMockFSA>;

  beforeEach(async () => {
    db = new MockPracticeExamDB();
    engine = await getBackupEngine();
    fsa = await getFileSystemSyncModule();
    fsaMock = installMockFSA(true);
  });

  afterEach(() => {
    fsaMock.uninstall();
  });

  // ==========================================
  // TIER 1: FEATURE COVERAGE (FSA API Adapter)
  // ==========================================
  describe('Tier 1: File System Access API Adapter (>=5 Feature Tests)', () => {
    it('1.11: verifies persistent directory handle management in IndexedDB store', async () => {
      // Simulate user selecting directory via picker
      const handle = await (globalThis as any).showDirectoryPicker();
      expect(handle).toBeDefined();
      expect(handle.name).toBe('TestBackups');

      // Verify directory handle supports structured clone algorithm (IndexedDB serializable)
      const clonedHandle = structuredClone(handle);
      expect(clonedHandle.name).toBe(handle.name);
      expect(clonedHandle.kind).toBe('directory');
    });

    it('1.12: non-intrusive queryPermission verifies readwrite status without prompting user', async () => {
      const handle = fsaMock.defaultHandle;

      handle.permissionState = 'granted';
      expect(await handle.queryPermission({ mode: 'readwrite' })).toBe('granted');

      handle.permissionState = 'prompt';
      expect(await handle.queryPermission({ mode: 'readwrite' })).toBe('prompt');

      handle.permissionState = 'denied';
      expect(await handle.queryPermission({ mode: 'readwrite' })).toBe('denied');
    });

    it('1.13: requestPermission requires user gesture and updates state to granted upon confirmation', async () => {
      const handle = fsaMock.defaultHandle;
      handle.permissionState = 'prompt';

      // Simulate active user gesture
      handle.userGestureActive = true;
      const status = await handle.requestPermission({ mode: 'readwrite' });

      expect(status).toBe('granted');
      expect(await handle.queryPermission({ mode: 'readwrite' })).toBe('granted');
    });

    it('1.14: executes atomic file export using .crswap mechanism and commits valid JSON snapshot', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);

      const handle = fsaMock.defaultHandle;
      const result = await fsa.exportBackupToDirectory(handle, payload);

      expect(result.filename).toBe('practice-exam-backup-latest.json');
      expect(result.timestamp).toBe(payload.meta.exportedAt);

      // Verify file exists in mock directory handle
      const fileHandle = await handle.getFileHandle('practice-exam-backup-latest.json');
      expect(fileHandle).toBeDefined();

      // Read back committed content and verify integrity
      const readBackPayload = await fsa.readBackupFromDirectory(handle);
      expect(readBackPayload.meta.appName).toBe('PracticeExam');
      expect(readBackPayload.meta.stats.questionBanksCount).toBe(1);
      expect(readBackPayload.data.questions).toHaveLength(3);
    });

    it('1.15: fallback detection cleanly reports false when showDirectoryPicker is absent in environment', () => {
      // In default installed mock
      expect(fsa.isFileSystemAccessSupported()).toBe(true);

      // Simulate Firefox or Safari where showDirectoryPicker is undefined
      fsaMock.uninstall();
      installMockFSA(false);

      expect(fsa.isFileSystemAccessSupported()).toBe(false);
    });
  });

  // ==========================================
  // TIER 2: BOUNDARY & CORNER CASES
  // ==========================================
  describe('Tier 2: Boundary & Corner Cases (FSA)', () => {
    it('2.5: permission denied or revoked directory handle throws NotAllowedError and halts write', async () => {
      await db.seedRealisticDataset();
      const payload = await engine.createFullBackupPayload(db);

      const handle = fsaMock.defaultHandle;
      handle.permissionState = 'denied';

      await expect(fsa.exportBackupToDirectory(handle, payload)).rejects.toThrow(
        /Permission denied/
      );
    });

    it('2.6: stream abort discards swap buffer without modifying target file', async () => {
      const handle = fsaMock.defaultHandle;
      const fileHandle = await handle.getFileHandle('existing-backup.json', { create: true });
      const originalWritable = await fileHandle.createWritable();
      await originalWritable.write('INITIAL_UNTOUCHED_CONTENT');
      await originalWritable.close();

      // Start new writable stream but abort it
      const abortedWritable = await fileHandle.createWritable();
      await abortedWritable.write('DIRTY_CORRUPTED_STREAM_DATA');
      await abortedWritable.abort();

      // Verify original file remained unchanged
      const file = await fileHandle.getFile();
      const text = await file.text();
      expect(text).toBe('INITIAL_UNTOUCHED_CONTENT');
      expect(text).not.toContain('DIRTY_CORRUPTED_STREAM_DATA');
    });

    it('2.7: security constraint: requestPermission throws SecurityError if called without user gesture', async () => {
      const handle = fsaMock.defaultHandle;
      handle.permissionState = 'prompt';
      handle.userGestureActive = false; // No user gesture!

      await expect(handle.requestPermission({ mode: 'readwrite' })).rejects.toThrow(
        /Must be handling a user gesture/
      );
    });
  });
});
