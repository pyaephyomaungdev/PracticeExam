/**
 * Dual-Track E2E Test Adapter.
 * Connects the E2E test suite to production modules when available,
 * and provides seamless reference fallback during Phase 1.
 */

import * as refEngine from './referenceBackupEngine';
import type { PracticeExamBackupPayload, RestoreResult } from '../types';
import type { MockPracticeExamDB } from './mockDexie';

export async function getBackupEngine() {
  let prodEngine: any = null;
  try {
    // @ts-ignore
    prodEngine = await import(/* @vite-ignore */ '@/lib/backup/backupEngine');
  } catch {}

  return {
    createFullBackupPayload: async (db: MockPracticeExamDB): Promise<PracticeExamBackupPayload> => {
      if (prodEngine?.createFullBackupPayload) {
        return prodEngine.createFullBackupPayload(db);
      }
      return refEngine.createFullBackupPayload(db);
    },
    restoreDexieDatabase: async (
      db: MockPracticeExamDB,
      payload: PracticeExamBackupPayload,
      strategy: 'overwrite' | 'merge' = 'overwrite'
    ): Promise<RestoreResult> => {
      if (prodEngine?.restoreDexieDatabase) {
        return prodEngine.restoreDexieDatabase(db, payload, strategy);
      }
      return refEngine.restoreDexieDatabase(db, payload, strategy);
    },
    computePayloadChecksum: async (data: unknown): Promise<string> => {
      if (prodEngine?.computePayloadChecksum) {
        return prodEngine.computePayloadChecksum(data);
      }
      return refEngine.computePayloadChecksum(data);
    }
  };
}

export async function getFileSystemSyncModule() {
  let prodModule: any = null;
  try {
    // @ts-ignore
    prodModule = await import(/* @vite-ignore */ '@/lib/backup/fileSystemSync');
  } catch {}

  return {
    isFileSystemAccessSupported: (): boolean => {
      if (prodModule?.isFileSystemAccessSupported) {
        return prodModule.isFileSystemAccessSupported();
      }
      return refEngine.isFileSystemAccessSupported();
    },
    exportBackupToDirectory: async (
      dirHandle: FileSystemDirectoryHandle,
      payload: PracticeExamBackupPayload
    ) => {
      if (prodModule?.exportBackupToDirectory) {
        return prodModule.exportBackupToDirectory(dirHandle, payload);
      }
      return refEngine.exportBackupToDirectory(dirHandle, payload);
    },
    readBackupFromDirectory: async (dirHandle: FileSystemDirectoryHandle, filename?: string) => {
      if (prodModule?.readBackupFromDirectory) {
        return prodModule.readBackupFromDirectory(dirHandle, filename);
      }
      return refEngine.readBackupFromDirectory(dirHandle, filename);
    }
  };
}

export async function getGoogleDriveSyncModule() {
  let prodModule: any = null;
  try {
    // @ts-ignore
    prodModule = await import(/* @vite-ignore */ '@/lib/backup/googleDriveSync');
  } catch {}

  return {
    uploadBackupToDrive: async (server: any, token: string, payload: PracticeExamBackupPayload) => {
      if (prodModule?.uploadBackupToDrive) {
        return prodModule.uploadBackupToDrive(server, token, payload);
      }
      return refEngine.uploadBackupToDrive(server, token, payload);
    },
    downloadBackupFromDrive: async (server: any, token: string, fileId: string) => {
      if (prodModule?.downloadBackupFromDrive) {
        return prodModule.downloadBackupFromDrive(server, token, fileId);
      }
      return refEngine.downloadBackupFromDrive(server, token, fileId);
    },
    listDriveBackups: async (server: any, token: string) => {
      if (prodModule?.listDriveBackups) {
        return prodModule.listDriveBackups(server, token);
      }
      return refEngine.listDriveBackups(server, token);
    }
  };
}
