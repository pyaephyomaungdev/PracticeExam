/**
 * Automated Local & Cloud Backup Coordinator
 *
 * Orchestrates multi-tiered auto-export triggers:
 * 1. 10-second debounced Dexie table mutation hook (questionBanks, questions, examSessions, reviewItems, learnerMemory, flashcards)
 * 2. Page visibility change flush (document.visibilityState === 'hidden')
 * 3. 30-minute periodic heartbeat sweep
 * 4. Manual on-demand flush ("Export Now")
 *
 * Maintains dirty state, last export timestamp, and sync status telemetry.
 * Dispatches 'practice-exam:sync-status' CustomEvents for real-time UI indicators.
 */

import { db as defaultDb } from '../../db/database';
import { createFullBackupPayload } from './backupEngine';
import {
  getSavedDirectoryConfig,
  queryDirectoryPermission,
  exportBackupToDirectory
} from './fileSystemSync';
import { backgroundSyncToDrive, type BackgroundDriveSyncResult } from './googleDriveSync';
import type { PracticeExamBackupPayload } from './types';

export const DEFAULT_DEBOUNCE_MS = 10000; // 10 seconds
export const DEFAULT_HEARTBEAT_MS = 30 * 60 * 1000; // 30 minutes
export const SYNC_STATUS_EVENT = 'practice-exam:sync-status';

export type SyncStatus = 'idle' | 'syncing' | 'success' | 'permission_required' | 'error';

export interface SyncStatusTelemetry {
  isDirty: boolean;
  lastExportTimestamp: number | null;
  lastExportStatus: SyncStatus;
  lastError?: string;
  exportCount: number;
}

export type AutoBackupExportHandler = (payload: PracticeExamBackupPayload) => Promise<any>;

export interface AutoBackupCoordinatorOptions {
  onExport?: AutoBackupExportHandler;
  debounceMs?: number;
  heartbeatMs?: number;
  enableVisibilityChange?: boolean;
  enableHeartbeat?: boolean;
  autoAttachHooks?: boolean;
}

export class AutoBackupCoordinator {
  public isDirty = false;
  public exportCount = 0;

  private db: any;
  private onExport?: AutoBackupExportHandler;
  private debounceMs: number;
  private heartbeatMs: number;
  private enableVisibilityChange: boolean;
  private enableHeartbeat: boolean;

  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private visibilityListener: (() => void) | null = null;
  private unsubscribers: Array<() => void> = [];

  private lastExportTimestamp: number | null = null;
  private lastExportStatus: SyncStatus = 'idle';
  private lastError?: string;
  private isExecuting = false;

  constructor(
    db?: any,
    onExportOrOptions?: AutoBackupExportHandler | AutoBackupCoordinatorOptions,
    debounceMs?: number,
    options?: AutoBackupCoordinatorOptions
  ) {
    this.db = db || defaultDb;

    if (typeof onExportOrOptions === 'function') {
      this.onExport = onExportOrOptions;
      this.debounceMs = debounceMs ?? options?.debounceMs ?? DEFAULT_DEBOUNCE_MS;
      this.heartbeatMs = options?.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
      this.enableVisibilityChange = options?.enableVisibilityChange ?? true;
      this.enableHeartbeat = options?.enableHeartbeat ?? true;
      if (options?.autoAttachHooks !== false) {
        this.attachHooks();
      }
    } else if (onExportOrOptions && typeof onExportOrOptions === 'object') {
      this.onExport = onExportOrOptions.onExport;
      this.debounceMs = onExportOrOptions.debounceMs ?? DEFAULT_DEBOUNCE_MS;
      this.heartbeatMs = onExportOrOptions.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
      this.enableVisibilityChange = onExportOrOptions.enableVisibilityChange ?? true;
      this.enableHeartbeat = onExportOrOptions.enableHeartbeat ?? true;
      if (onExportOrOptions.autoAttachHooks !== false) {
        this.attachHooks();
      }
    } else {
      this.debounceMs = debounceMs ?? DEFAULT_DEBOUNCE_MS;
      this.heartbeatMs = options?.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
      this.enableVisibilityChange = options?.enableVisibilityChange ?? true;
      this.enableHeartbeat = options?.enableHeartbeat ?? true;
      if (options?.autoAttachHooks !== false) {
        this.attachHooks();
      }
    }

    if (this.enableVisibilityChange) {
      this.setupVisibilityListener();
    }

    if (this.enableHeartbeat) {
      this.setupHeartbeat();
    }
  }

  /**
   * Attaches mutation hooks (creating, updating, deleting) to core Dexie tables.
   */
  private attachHooks() {
    if (!this.db) return;

    const monitoredTables = [
      'questionBanks',
      'questions',
      'examSessions',
      'reviewItems',
      'learnerMemory',
      'flashcards'
    ];

    for (const tableName of monitoredTables) {
      const table = this.db[tableName];
      if (table && typeof table.hook === 'function') {
        const handler = () => this.markDirty();
        try {
          table.hook('creating', handler);
          table.hook('updating', handler);
          table.hook('deleting', handler);

          this.unsubscribers.push(() => {
            this.detachTableHook(table, 'creating', handler);
            this.detachTableHook(table, 'updating', handler);
            this.detachTableHook(table, 'deleting', handler);
          });
        } catch {
          // Non-fatal if table hooking is not supported by mock/custom harness
        }
      }
    }
  }

  /**
   * Safely detaches a table hook across Dexie and MockTable implementations.
   */
  private detachTableHook(
    table: any,
    event: 'creating' | 'updating' | 'deleting',
    fn: (...args: any[]) => any
  ) {
    try {
      if (typeof table.hook === 'function') {
        const hookObj = table.hook(event);
        if (hookObj && typeof hookObj.unsubscribe === 'function') {
          hookObj.unsubscribe(fn);
          return;
        }
      }
      if (table.hooks && Array.isArray(table.hooks[event])) {
        const idx = table.hooks[event].indexOf(fn);
        if (idx !== -1) {
          table.hooks[event].splice(idx, 1);
        }
      }
    } catch {
      // Ignore unsubscribe error
    }
  }

  /**
   * Listens for visibilitychange events to flush pending backups when tab is hidden.
   */
  private setupVisibilityListener() {
    if (typeof document === 'undefined') return;

    this.visibilityListener = () => {
      if (document.visibilityState === 'hidden') {
        // flush() rethrows on failure; an unhandled rejection here would surface as console
        // noise on every failed hidden-tab flush. flush retains the dirty flag, so the next
        // mutation/heartbeat retries — same recovery as the debounce/heartbeat paths.
        Promise.resolve(this.onVisibilityHidden()).catch((err: unknown) => {
          console.warn('Auto-backup flush on hide failed:', err);
        });
      }
    };

    document.addEventListener('visibilitychange', this.visibilityListener);
  }

  /**
   * Initializes periodic heartbeat timer.
   */
  private setupHeartbeat() {
    if (this.heartbeatMs <= 0) return;

    this.heartbeatTimer = setInterval(() => {
      if (this.isDirty) {
        this.flush().catch((err) => {
          console.warn('PracticeExam: Heartbeat auto-backup failed:', err);
        });
      }
    }, this.heartbeatMs);
  }

  /**
   * Marks state as dirty and resets the debounce timer.
   */
  public markDirty() {
    this.isDirty = true;
    this.dispatchTelemetry();

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      this.flush().catch((err) => {
        console.warn('PracticeExam: Debounced auto-backup failed:', err);
      });
    }, this.debounceMs);
  }

  /**
   * Flushes any pending dirty state or forces an immediate backup export.
   */
  public async flush(options?: { force?: boolean }): Promise<void> {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (!this.isDirty && !options?.force) {
      return;
    }

    if (this.isExecuting) {
      return;
    }

    this.isExecuting = true;
    this.isDirty = false;
    this.lastExportStatus = 'syncing';
    this.dispatchTelemetry();

    try {
      const payload = await createFullBackupPayload(this.db);

      if (this.onExport) {
        await this.onExport(payload);
      } else {
        // Folder: honour the Settings switch (its flags used to be written but never read, so
        // turning auto-export off changed nothing).
        const config = await getSavedDirectoryConfig();
        const folderAutoExport =
          Boolean(config?.handle) &&
          !(config?.autoExportOnBankChange === false && config?.autoExportOnExamComplete === false);
        let folderStatus: SyncStatus = 'idle';
        if (folderAutoExport && config?.handle) {
          const perm = await queryDirectoryPermission(config.handle);
          if (perm !== 'granted') {
            folderStatus = 'permission_required';
            this.lastError = 'Directory write permission required';
          } else {
            await exportBackupToDirectory(config.handle, payload);
            folderStatus = 'success';
          }
        }

        // Google Drive: the "sync automatically" switch is now real. A Drive failure never
        // fails the folder backup; Settings shows the Drive status on its own.
        let driveResult: BackgroundDriveSyncResult | 'failed' = 'disabled';
        try {
          driveResult = await backgroundSyncToDrive(payload);
        } catch (driveErr) {
          driveResult = 'failed';
          console.warn('PracticeExam: automatic Drive backup failed:', driveErr);
        }

        if (folderStatus !== 'success' && driveResult !== 'synced') {
          this.lastExportStatus = folderStatus;
          this.dispatchTelemetry();
          return;
        }
      }

      this.exportCount++;
      this.lastExportTimestamp = Date.now();
      this.lastExportStatus = 'success';
      this.lastError = undefined;
      this.dispatchTelemetry();
    } catch (err: any) {
      this.isDirty = true; // Retain dirty flag so data is not lost on next opportunity
      this.lastExportStatus = 'error';
      this.lastError = err?.message || String(err);
      this.dispatchTelemetry();
      throw err;
    } finally {
      this.isExecuting = false;
    }
  }

  /**
   * Handles page visibility becoming hidden. Flushes immediately if dirty.
   */
  public onVisibilityHidden(): Promise<void> | void {
    if (this.isDirty) {
      return this.flush();
    }
  }

  /**
   * Manually triggers an immediate backup export regardless of dirty flag.
   */
  public async exportNow(): Promise<void> {
    return this.flush({ force: true });
  }

  /**
   * Returns current telemetry report.
   */
  public getTelemetry(): SyncStatusTelemetry {
    return {
      isDirty: this.isDirty,
      lastExportTimestamp: this.lastExportTimestamp,
      lastExportStatus: this.lastExportStatus,
      lastError: this.lastError,
      exportCount: this.exportCount
    };
  }

  /**
   * Dispatches custom event 'practice-exam:sync-status' on window / globalThis.
   */
  private dispatchTelemetry() {
    const telemetry = this.getTelemetry();
    const target =
      typeof window !== 'undefined'
        ? window
        : typeof globalThis !== 'undefined'
          ? (globalThis as any)
          : null;

    if (
      target &&
      typeof target.dispatchEvent === 'function' &&
      typeof CustomEvent !== 'undefined'
    ) {
      try {
        target.dispatchEvent(
          new CustomEvent(SYNC_STATUS_EVENT, {
            detail: telemetry
          })
        );
      } catch {
        // Safe ignore
      }
    }
  }

  /**
   * Disposes timers and event listeners cleanly.
   */
  public destroy() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }

    for (const unsub of this.unsubscribers) {
      try {
        unsub();
      } catch {}
    }
    this.unsubscribers = [];
  }
}

// Module-level coordinator singleton
let activeCoordinator: AutoBackupCoordinator | null = null;

/**
 * Initializes or re-initializes the global AutoBackupCoordinator singleton.
 */
export function initAutoBackupCoordinator(
  db?: any,
  options?: AutoBackupCoordinatorOptions
): AutoBackupCoordinator {
  if (activeCoordinator) {
    activeCoordinator.destroy();
  }
  activeCoordinator = new AutoBackupCoordinator(db, options);
  return activeCoordinator;
}

/**
 * Returns the currently active global AutoBackupCoordinator singleton, if any.
 */
export function getAutoBackupCoordinator(): AutoBackupCoordinator | null {
  return activeCoordinator;
}

/**
 * Convenience helper to trigger an immediate manual backup on the global coordinator.
 */
export async function triggerManualBackup(): Promise<void> {
  if (!activeCoordinator) {
    throw new Error('AutoBackupCoordinator is not initialized.');
  }
  await activeCoordinator.exportNow();
}

/**
 * Returns the latest sync telemetry from the active coordinator.
 */
export function getAutoBackupTelemetry(): SyncStatusTelemetry | null {
  return activeCoordinator ? activeCoordinator.getTelemetry() : null;
}
