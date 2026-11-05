/**
 * W3C File System Access API Adapter for Automated Local Backups
 *
 * Implements persistent directory handle storage in IndexedDB ('PracticeExamSyncMeta'),
 * non-intrusive permission querying, user-gesture permission requesting,
 * Chromium atomic .crswap writing stream, and rolling + daily backup rotation.
 */

import type { PracticeExamBackupPayload, StoredDirectoryConfig } from './types';

declare global {
  interface FileSystemHandle {
    queryPermission(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
    requestPermission(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
  }
  interface Window {
    showDirectoryPicker(options?: DirectoryPickerOptions): Promise<FileSystemDirectoryHandle>;
  }
}

export const SYNC_DB_NAME = 'PracticeExamSyncMeta';

export const SYNC_DB_VERSION = 1;
export const SYNC_META_STORE = 'sync_meta';
export const DIRECTORY_CONFIG_KEY = 'local_directory_handle';
export const DEFAULT_BACKUP_FILENAME = 'practice-exam-backup-latest.json';

export interface DirectoryPickerOptions {
  id?: string;
  mode?: 'read' | 'readwrite';
  startIn?: 'documents' | 'desktop' | 'downloads';
}

export interface ExportBackupOptions {
  writeDailySnapshot?: boolean;
}

export interface ExportResult {
  filename: string;
  timestamp: number;
  dailySnapshotFilename?: string;
}

// In-memory fallback cache for environments without IndexedDB (e.g. Node tests)
let inMemoryConfig: StoredDirectoryConfig | null = null;

/**
 * Checks whether the W3C File System Access API is supported in the current environment.
 */
export function isFileSystemAccessSupported(): boolean {
  if (typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function') {
    return true;
  }
  if (
    typeof globalThis !== 'undefined' &&
    typeof (globalThis as any).showDirectoryPicker === 'function'
  ) {
    return true;
  }
  return false;
}

/**
 * Safely opens or creates the PracticeExamSyncMeta IndexedDB database.
 */
function openSyncMetaDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB is not supported in this runtime environment.'));
    }
    const req = indexedDB.open(SYNC_DB_NAME, SYNC_DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SYNC_META_STORE)) {
        db.createObjectStore(SYNC_META_STORE, { keyPath: 'id' });
      }
    };

    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error || new Error('Failed to open PracticeExamSyncMeta IndexedDB'));
  });
}

/**
 * Retrieves the stored directory configuration from IndexedDB (or in-memory fallback).
 */
export async function getSavedDirectoryConfig(): Promise<StoredDirectoryConfig | null> {
  if (typeof indexedDB === 'undefined') {
    return inMemoryConfig;
  }

  try {
    const db = await openSyncMetaDB();
    return await new Promise((resolve) => {
      const tx = db.transaction(SYNC_META_STORE, 'readonly');
      const store = tx.objectStore(SYNC_META_STORE);
      const req = store.get(DIRECTORY_CONFIG_KEY);

      req.onsuccess = () => {
        db.close();
        const result = (req.result as StoredDirectoryConfig) || inMemoryConfig;
        if (result) {
          inMemoryConfig = result;
        }
        resolve(result || null);
      };

      req.onerror = () => {
        db.close();
        resolve(inMemoryConfig);
      };
    });
  } catch {
    return inMemoryConfig;
  }
}

/**
 * Persists the directory handle and metadata into IndexedDB.
 */
export async function saveDirectoryConfig(
  config: Partial<StoredDirectoryConfig> & { handle: FileSystemDirectoryHandle }
): Promise<StoredDirectoryConfig> {
  const existing = await getSavedDirectoryConfig();
  const folderName = config.folderName || config.handle.name || 'PracticeExam_Backups';

  const fullConfig: StoredDirectoryConfig = {
    id: DIRECTORY_CONFIG_KEY,
    handle: config.handle,
    folderName,
    configuredAt: config.configuredAt || existing?.configuredAt || Date.now(),
    lastExportTimestamp:
      config.lastExportTimestamp !== undefined
        ? config.lastExportTimestamp
        : (existing?.lastExportTimestamp ?? null),
    lastExportStatus: config.lastExportStatus || existing?.lastExportStatus || 'success',
    lastError: config.lastError !== undefined ? config.lastError : existing?.lastError,
    autoExportOnExamComplete:
      config.autoExportOnExamComplete !== undefined
        ? config.autoExportOnExamComplete
        : (existing?.autoExportOnExamComplete ?? true),
    autoExportOnBankChange:
      config.autoExportOnBankChange !== undefined
        ? config.autoExportOnBankChange
        : (existing?.autoExportOnBankChange ?? true)
  };

  inMemoryConfig = fullConfig;

  if (typeof indexedDB !== 'undefined') {
    try {
      const db = await openSyncMetaDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SYNC_META_STORE, 'readwrite');
        const store = tx.objectStore(SYNC_META_STORE);
        const req = store.put(fullConfig);
        req.onsuccess = () => {
          db.close();
          resolve();
        };
        req.onerror = () => {
          db.close();
          reject(req.error);
        };
      });
    } catch {
      // In-memory fallback already set
    }
  }

  return fullConfig;
}

/**
 * Retrieves the saved FileSystemDirectoryHandle from storage.
 */
export async function getSavedDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  const config = await getSavedDirectoryConfig();
  return config?.handle ?? null;
}

/**
 * Clears the saved directory handle from storage.
 */
export async function clearSavedDirectoryHandle(): Promise<void> {
  inMemoryConfig = null;

  if (typeof indexedDB !== 'undefined') {
    try {
      const db = await openSyncMetaDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SYNC_META_STORE, 'readwrite');
        const store = tx.objectStore(SYNC_META_STORE);
        const req = store.delete(DIRECTORY_CONFIG_KEY);
        req.onsuccess = () => {
          db.close();
          resolve();
        };
        req.onerror = () => {
          db.close();
          reject(req.error);
        };
      });
    } catch {
      // Fallback
    }
  }
}

/**
 * Updates the stored export status and timestamp without wiping handle.
 */
export async function updateStoredExportStatus(
  status: 'success' | 'permission_required' | 'error',
  timestamp: number = Date.now(),
  error?: string
): Promise<void> {
  const existing = await getSavedDirectoryConfig();
  if (!existing || !existing.handle) return;

  await saveDirectoryConfig({
    ...existing,
    lastExportStatus: status,
    lastExportTimestamp: status === 'success' ? timestamp : existing.lastExportTimestamp,
    lastError: error
  });
}

/**
 * Prompts the user to select a backup directory via window.showDirectoryPicker,
 * stores the handle in IndexedDB, and returns the handle.
 */
export async function selectBackupDirectory(
  options?: DirectoryPickerOptions
): Promise<FileSystemDirectoryHandle & { folderName: string; handle: FileSystemDirectoryHandle }> {
  if (!isFileSystemAccessSupported()) {
    throw new Error('File System Access API is not supported in this runtime environment.');
  }

  const picker =
    (typeof window !== 'undefined' && (window as any).showDirectoryPicker) ||
    (typeof globalThis !== 'undefined' && (globalThis as any).showDirectoryPicker);

  if (typeof picker !== 'function') {
    throw new Error('Directory picker function is not available.');
  }

  const handle: FileSystemDirectoryHandle = await picker({
    mode: 'readwrite',
    id: 'practice-exam-backups',
    startIn: 'documents',
    ...options
  });

  const folderName = handle.name || 'PracticeExam_Backups';
  await saveDirectoryConfig({
    handle,
    folderName,
    configuredAt: Date.now(),
    lastExportStatus: 'success',
    lastExportTimestamp: null
  });

  // Attach convenience fields for destructured or direct access
  (handle as any).folderName = folderName;
  (handle as any).handle = handle;

  return handle as FileSystemDirectoryHandle & {
    folderName: string;
    handle: FileSystemDirectoryHandle;
  };
}

/**
 * Non-intrusively queries the directory handle's current permission state.
 */
export async function queryDirectoryPermission(
  handle: FileSystemDirectoryHandle
): Promise<PermissionState> {
  if (typeof handle.queryPermission === 'function') {
    try {
      return await handle.queryPermission({ mode: 'readwrite' });
    } catch {
      return 'prompt';
    }
  }
  return 'granted';
}

/**
 * Requests readwrite permission on the directory handle.
 * MUST be called within an active user gesture context.
 */
export async function requestDirectoryPermission(
  handle: FileSystemDirectoryHandle
): Promise<PermissionState> {
  if (typeof handle.requestPermission === 'function') {
    return await handle.requestPermission({ mode: 'readwrite' });
  }
  return 'granted';
}

/**
 * Writes dataString to a file in the directory using Chromium's atomic .crswap mechanism.
 * If writing is interrupted or aborts, the swap file is discarded without touching the target.
 */
export async function writeAtomicBackupFile(
  dirHandle: FileSystemDirectoryHandle,
  filename: string,
  dataString: string
): Promise<void> {
  const fileHandle = await dirHandle.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable({ keepExistingData: false });

  try {
    await writable.write(dataString);
    await writable.close();
  } catch (err) {
    try {
      await writable.abort();
    } catch {
      // Ignore abort errors
    }
    throw err;
  }
}

/**
 * Exports a full PracticeExamBackupPayload to the directory handle.
 * Writes to 'practice-exam-backup-latest.json' (rolling) and optionally
 * 'practice-exam-backup-YYYY-MM-DD.json' (daily snapshot).
 */
export async function exportBackupToDirectory(
  handle: FileSystemDirectoryHandle,
  payload: PracticeExamBackupPayload,
  options?: ExportBackupOptions
): Promise<ExportResult> {
  // Check permission before proceeding
  if (typeof handle.queryPermission === 'function') {
    const perm = await handle.queryPermission({ mode: 'readwrite' });
    if (perm === 'denied') {
      throw new DOMException('Permission denied for backup directory', 'NotAllowedError');
    }
  }

  const jsonString = JSON.stringify(payload, null, 2);
  const latestFilename = DEFAULT_BACKUP_FILENAME;

  // 1. Atomically write the latest rolling snapshot
  await writeAtomicBackupFile(handle, latestFilename, jsonString);

  // 2. Optionally write daily snapshot (defaults to true)
  let dailySnapshotFilename: string | undefined;
  if (options?.writeDailySnapshot !== false) {
    const timestamp = payload.meta?.exportedAt || Date.now();
    const d = new Date(timestamp);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    dailySnapshotFilename = `practice-exam-backup-${year}-${month}-${day}.json`;

    try {
      await writeAtomicBackupFile(handle, dailySnapshotFilename, jsonString);
    } catch {
      // Non-fatal if daily snapshot write encounters an error after latest succeeded
    }
  }

  // Update persisted metadata status
  try {
    await updateStoredExportStatus('success', payload.meta?.exportedAt || Date.now());
  } catch {
    // Non-fatal
  }

  return {
    filename: latestFilename,
    timestamp: payload.meta?.exportedAt || Date.now(),
    dailySnapshotFilename
  };
}

/**
 * Reads and parses a backup JSON file from the given directory handle.
 */
export async function readBackupFromDirectory(
  dirHandle: FileSystemDirectoryHandle,
  filename: string = DEFAULT_BACKUP_FILENAME
): Promise<PracticeExamBackupPayload> {
  const fileHandle = await dirHandle.getFileHandle(filename, { create: false });
  const file = await fileHandle.getFile();
  const text = await file.text();
  return JSON.parse(text) as PracticeExamBackupPayload;
}

/**
 * Reads the latest backup snapshot ('practice-exam-backup-latest.json') from the directory.
 */
export async function readLatestBackupFromDirectory(
  dirHandle: FileSystemDirectoryHandle
): Promise<PracticeExamBackupPayload> {
  return readBackupFromDirectory(dirHandle, DEFAULT_BACKUP_FILENAME);
}
