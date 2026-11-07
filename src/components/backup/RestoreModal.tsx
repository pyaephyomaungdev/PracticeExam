import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Download,
  FolderArchive,
  RefreshCw,
  ShieldAlert
} from 'lucide-react';
import { db as defaultDb } from '../../db/database';
import {
  createFullBackupPayload,
  exportBackupToJsonFile,
  restoreDexieDatabase
} from '../../lib/backup/backupEngine';
import { downloadBackupFromDrive, listDriveBackups } from '../../lib/backup/googleDriveSync';
import type {
  DriveBackupSnapshot,
  PracticeExamBackupPayload,
  RestoreResult,
  RestoreStrategy
} from '../../lib/backup/types';
import { cn } from '../../lib/utils';
import { Button, ModalDialog, Spinner } from '../ui';

export interface RestoreModalProps {
  open: boolean;
  onClose: () => void;
  onSuccess?: (result: RestoreResult) => void;
  db?: any;
  token?: string;
  server?: any;
  snapshots?: DriveBackupSnapshot[];
  preloadedPayload?: PracticeExamBackupPayload | null;
  source?: 'drive' | 'local_folder' | 'file';
}

export const RestoreModal: React.FC<RestoreModalProps> = ({
  open,
  onClose,
  onSuccess,
  db = defaultDb,
  token,
  server,
  snapshots: externalSnapshots,
  preloadedPayload = null,
  source = 'drive'
}) => {
  const [snapshots, setSnapshots] = useState<DriveBackupSnapshot[]>(externalSnapshots || []);
  // Roving-tabindex refs so arrow keys can move both selection and focus (WCAG 2.1.1).
  const snapshotCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const [selectedSnapshotId, setSelectedSnapshotId] = useState<string>('');
  const [strategy, setStrategy] = useState<RestoreStrategy>('merge');
  const [isLoadingSnapshots, setIsLoadingSnapshots] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreSuccess, setRestoreSuccess] = useState<RestoreResult | null>(null);

  // Fetch snapshots from Google Drive when modal opens
  const fetchSnapshots = useCallback(async () => {
    if (source !== 'drive' || preloadedPayload) return;
    setIsLoadingSnapshots(true);
    setLoadError(null);
    try {
      const list = await listDriveBackups(token ? { token } : server);
      setSnapshots(list);
      // Select the newest snapshot only when nothing is selected yet
      setSelectedSnapshotId((cur) => cur || list[0]?.fileId || list[0]?.id || '');
    } catch (err: any) {
      setLoadError(err?.message || 'Failed to query backup snapshots from Google Drive.');
    } finally {
      setIsLoadingSnapshots(false);
    }
  }, [source, preloadedPayload, token, server]);

  useEffect(() => {
    if (externalSnapshots) {
      setSnapshots(externalSnapshots);
      if (externalSnapshots.length > 0 && !selectedSnapshotId) {
        setSelectedSnapshotId(externalSnapshots[0].fileId || externalSnapshots[0].id || '');
      }
    }
  }, [externalSnapshots, selectedSnapshotId]);

  useEffect(() => {
    if (open && source === 'drive' && !externalSnapshots && !preloadedPayload) {
      void fetchSnapshots();
    }
    if (!open) {
      setRestoreError(null);
      setRestoreSuccess(null);
      setIsRestoring(false);
    }
  }, [open, source, externalSnapshots, preloadedPayload, fetchSnapshots]);

  const handleProceed = async () => {
    setIsRestoring(true);
    setRestoreError(null);

    try {
      // 1. Mandatory Pre-Restore Safety Export of current database state
      try {
        const timestamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        const safetyPayload = await createFullBackupPayload(db);
        await exportBackupToJsonFile(
          safetyPayload,
          `practice-exam-safety-prerestore-${timestamp}.json`
        );
      } catch (safetyErr) {
        console.warn('Pre-restore safety backup export notice:', safetyErr);
        // Overwrite clears every table, so it must never run without the promised safety
        // copy. Merge keeps local records, so it may continue.
        if (strategy === 'overwrite') {
          throw new Error(
            "Couldn't save a safety copy of your current data, so nothing was changed. Download a manual backup from Settings first, or choose Merge."
          );
        }
      }

      // 2. Obtain payload (either from preloaded payload or download from Drive)
      let payloadToRestore: PracticeExamBackupPayload;
      if (preloadedPayload) {
        payloadToRestore = preloadedPayload;
      } else {
        const targetId =
          selectedSnapshotId ||
          (snapshots.length > 0 ? snapshots[0].fileId || snapshots[0].id : '');
        if (!targetId) {
          throw new Error('Please select a cloud snapshot to restore.');
        }
        // (server, token, fileId) order — parseDriveArgs maps string-first args to
        // (token, payload), so the previous (targetId, {token, server}) call made fileId
        // the options object and always threw (quality-round-7 P1).
        payloadToRestore = await downloadBackupFromDrive(server, token, targetId);
      }

      // 3. Execute atomic Dexie restore
      const result = await restoreDexieDatabase(payloadToRestore, { strategy }, db);
      setRestoreSuccess(result);

      if (onSuccess) {
        onSuccess(result);
      }
    } catch (err: any) {
      setRestoreError(err?.message || 'Restore failed due to an unexpected error.');
    } finally {
      setIsRestoring(false);
    }
  };

  const formatSnapshotTime = (isoOrEpoch: string | number) => {
    try {
      const d = new Date(isoOrEpoch);
      if (isNaN(d.getTime())) return String(isoOrEpoch);
      return d.toISOString().replace('T', ' ').slice(0, 19);
    } catch {
      return String(isoOrEpoch);
    }
  };

  const formatFileSize = (bytes: number) => {
    if (!bytes || isNaN(bytes)) return '0 KB';
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  };

  return (
    <ModalDialog
      open={open}
      onClose={isRestoring ? () => {} : onClose}
      title={
        source === 'drive'
          ? 'Restore from Google Drive'
          : source === 'local_folder'
            ? 'Restore from Local Folder'
            : 'Restore Study Booklet'
      }
      icon={
        source === 'drive' ? (
          <Cloud className="w-3.5 h-3.5" />
        ) : (
          <FolderArchive className="w-3.5 h-3.5" />
        )
      }
      maxWidth="lg"
      footer={
        restoreSuccess ? (
          <Button variant="primary" onClick={onClose} className="w-full sm:w-auto px-6">
            Done
          </Button>
        ) : (
          <>
            <Button
              variant="secondary"
              onClick={onClose}
              disabled={isRestoring}
              className="w-full sm:w-auto hover:bg-booklet"
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={handleProceed}
              disabled={isRestoring || (!preloadedPayload && snapshots.length === 0)}
              loading={isRestoring}
              loadingText="Restoring database…"
              leftIcon={<Download className="w-3.5 h-3.5" />}
              className="w-full sm:w-auto px-5"
            >
              Proceed with Restore
            </Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        {/* Success State */}
        {restoreSuccess && (
          <div className="p-4 bg-emerald-tint border border-emerald text-emerald space-y-2">
            <div className="flex items-center gap-2 font-bold text-sm">
              <CheckCircle2 className="w-4 h-4 text-emerald shrink-0" />
              <span>Database Restored Successfully</span>
            </div>
            <p className="text-xs text-ink leading-relaxed">
              Your study materials have been restored. Record summary:
            </p>
            <div className="p-2.5 bg-sheet border border-hairline font-mono-code text-xs text-ink grid grid-cols-2 gap-2">
              <div>Banks: {restoreSuccess.restoredCounts.questionBanks}</div>
              <div>Questions: {restoreSuccess.restoredCounts.questions}</div>
              <div>Sessions: {restoreSuccess.restoredCounts.examSessions}</div>
              <div>Flashcards: {restoreSuccess.restoredCounts.flashcards}</div>
            </div>
          </div>
        )}

        {/* Restore Error Notice */}
        {restoreError && (
          <div className="p-3.5 bg-crimson-tint border border-crimson text-crimson-deep flex items-start gap-2.5 text-xs">
            <AlertTriangle className="w-4 h-4 text-crimson shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span className="font-bold block">Restore Failed</span>
              <p className="leading-relaxed">{restoreError}</p>
            </div>
          </div>
        )}

        {!restoreSuccess && (
          <>
            {/* Section 1: Snapshot Selection */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                {/* "Cloud" was wrong for folder and file restores; say what is being picked. */}
                <h3 className="font-sans text-xs font-bold uppercase tracking-wider text-muted">
                  {preloadedPayload ? '1. Backup to restore' : '1. Choose a Drive backup'}
                </h3>
                {source === 'drive' && !preloadedPayload && (
                  <button
                    type="button"
                    onClick={fetchSnapshots}
                    disabled={isLoadingSnapshots}
                    className="inline-flex items-center gap-1 text-xs font-mono-code text-pencil hover:text-ink cursor-pointer"
                  >
                    <RefreshCw className={cn('w-3 h-3', isLoadingSnapshots && 'animate-spin')} />
                    <span>Refresh</span>
                  </button>
                )}
              </div>

              {isLoadingSnapshots ? (
                <div className="p-6 border border-hairline bg-booklet flex flex-col items-center justify-center gap-2 text-xs font-mono-code text-muted">
                  <Spinner className="w-4 h-4 text-magenta" />
                  <span>Looking for backups in your Google Drive…</span>
                </div>
              ) : loadError ? (
                <div className="p-3 bg-amber-tint border border-amber text-amber-deep flex items-start justify-between gap-2 text-xs">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber shrink-0 mt-0.5" />
                    <span>{loadError}</span>
                  </div>
                  <Button variant="secondary" size="xs" onClick={fetchSnapshots}>
                    Retry
                  </Button>
                </div>
              ) : preloadedPayload ? (
                /* Preloaded payload summary (local file or direct object) */
                <div className="p-3.5 border-2 border-magenta bg-magenta-tint/30 flex items-start gap-3">
                  <div className="w-4 h-4 mt-0.5 border-2 border-magenta bg-magenta flex items-center justify-center text-sheet text-micro shrink-0 font-bold">
                    ✓
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-code text-xs font-bold text-ink truncate">
                        {formatSnapshotTime(
                          preloadedPayload.meta.exportedAtIso || preloadedPayload.meta.exportedAt
                        )}
                      </span>
                      <span className="font-mono-code text-micro px-1.5 py-0.5 border border-emerald text-emerald bg-emerald-tint font-bold">
                        LOCAL READY
                      </span>
                    </div>
                    <div className="font-mono-code text-caption text-muted">
                      {preloadedPayload.meta.stats.questionBanksCount} Banks •{' '}
                      {preloadedPayload.meta.stats.questionsCount} Questions •{' '}
                      {preloadedPayload.meta.stats.examSessionsCount} Sessions
                    </div>
                  </div>
                </div>
              ) : snapshots.length === 0 ? (
                <div className="p-6 border border-hairline bg-booklet text-center space-y-2">
                  <Cloud className="w-6 h-6 text-muted mx-auto" />
                  <p className="text-xs font-mono-code text-muted">
                    No backups found in your Google Drive yet.
                  </p>
                </div>
              ) : (
                <div
                  className="space-y-2 max-h-56 overflow-y-auto pr-1"
                  role="radiogroup"
                  aria-label="Backup snapshots"
                >
                  {snapshots.map((snap, idx) => {
                    const snapId = snap.fileId || snap.id || String(idx);
                    const isSelected = selectedSnapshotId === snapId;
                    const isLatest = idx === 0;

                    return (
                      <div
                        key={snapId}
                        ref={(el) => {
                          if (el) snapshotCardRefs.current.set(snapId, el);
                          else snapshotCardRefs.current.delete(snapId);
                        }}
                        role="radio"
                        aria-checked={isSelected}
                        tabIndex={isSelected ? 0 : -1}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                            e.preventDefault();
                            const nextIdx = Math.min(
                              Math.max(idx + (e.key === 'ArrowDown' ? 1 : -1), 0),
                              snapshots.length - 1
                            );
                            const next = snapshots[nextIdx];
                            const nextId = next.fileId || next.id || String(nextIdx);
                            setSelectedSnapshotId(nextId);
                            snapshotCardRefs.current.get(nextId)?.focus();
                          } else if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedSnapshotId(snapId);
                          }
                        }}
                        onClick={() => setSelectedSnapshotId(snapId)}
                        className={cn(
                          'p-3 border cursor-pointer transition-colors flex items-start gap-3',
                          isSelected
                            ? 'border-2 border-magenta bg-magenta-tint/30 shadow-tack'
                            : 'border-hairline bg-sheet hover:bg-booklet'
                        )}
                      >
                        <div
                          className={cn(
                            'w-4 h-4 mt-0.5 border flex items-center justify-center shrink-0 transition-colors',
                            isSelected
                              ? 'border-magenta bg-magenta text-sheet'
                              : 'border-ink bg-sheet'
                          )}
                        >
                          {isSelected && <div className="w-1.5 h-1.5 bg-sheet" />}
                        </div>

                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono-code text-xs font-bold text-ink truncate">
                              {formatSnapshotTime(snap.modifiedTime)}
                              {isLatest && ' (Latest)'}
                            </span>
                            {/* Plain words, neutral ink: emerald is reserved for grading truth. */}
                            <span
                              className={cn(
                                'font-mono-code text-micro px-1.5 py-0.5 border font-bold',
                                isLatest
                                  ? 'border-ink text-ink bg-sheet'
                                  : 'border-hairline text-muted bg-panel'
                              )}
                            >
                              {isLatest ? 'LATEST' : 'OLDER'}
                            </span>
                          </div>
                          <div className="font-mono-code text-caption text-muted">
                            {formatFileSize(snap.size)} • Snapshot ID:{' '}
                            <span className="text-ink">{snapId.slice(0, 12)}…</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Section 2: Restoration Strategy */}
            <div className="space-y-2.5">
              <h3 className="font-sans text-xs font-bold uppercase tracking-wider text-muted">
                2. Restoration Strategy
              </h3>

              <div className="grid grid-cols-1 gap-2.5">
                {/* Option 1: Merge */}
                <label
                  onClick={() => setStrategy('merge')}
                  className={cn(
                    'p-3 border cursor-pointer flex items-start gap-3 transition-all',
                    strategy === 'merge'
                      ? 'border-2 border-magenta bg-magenta-tint/20'
                      : 'border-hairline bg-sheet hover:bg-booklet'
                  )}
                >
                  <input
                    type="radio"
                    name="restore-strategy"
                    checked={strategy === 'merge'}
                    onChange={() => setStrategy('merge')}
                    className="sr-only"
                  />
                  <div
                    className={cn(
                      'w-4 h-4 mt-0.5 border flex items-center justify-center shrink-0',
                      strategy === 'merge'
                        ? 'border-magenta bg-magenta text-sheet'
                        : 'border-ink bg-sheet'
                    )}
                  >
                    {strategy === 'merge' && <div className="w-1.5 h-1.5 bg-sheet" />}
                  </div>
                  <div className="space-y-0.5">
                    <span className="text-xs font-bold text-ink block">
                      Merge with Local Database (Recommended)
                    </span>
                    <p className="text-xs text-muted leading-relaxed">
                      Preserves newer local records and non-conflicting study data. Imports missing
                      question banks from the cloud.
                    </p>
                  </div>
                </label>

                {/* Option 2: Overwrite */}
                <label
                  onClick={() => setStrategy('overwrite')}
                  className={cn(
                    'p-3 border cursor-pointer flex items-start gap-3 transition-all',
                    strategy === 'overwrite'
                      ? 'border-2 border-magenta bg-magenta-tint/20'
                      : 'border-hairline bg-sheet hover:bg-booklet'
                  )}
                >
                  <input
                    type="radio"
                    name="restore-strategy"
                    checked={strategy === 'overwrite'}
                    onChange={() => setStrategy('overwrite')}
                    className="sr-only"
                  />
                  <div
                    className={cn(
                      'w-4 h-4 mt-0.5 border flex items-center justify-center shrink-0',
                      strategy === 'overwrite'
                        ? 'border-magenta bg-magenta text-sheet'
                        : 'border-ink bg-sheet'
                    )}
                  >
                    {strategy === 'overwrite' && <div className="w-1.5 h-1.5 bg-sheet" />}
                  </div>
                  <div className="space-y-0.5">
                    <span className="text-xs font-bold text-ink block">
                      Full Overwrite (Clean Replace)
                    </span>
                    <p className="text-xs text-muted leading-relaxed">
                      Wipes current local IndexedDB tables and restores the exact state from this
                      snapshot.
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* Section 3: Amber Safety Notice */}
            <div className="p-3.5 bg-amber-tint border border-amber text-amber-deep flex items-start gap-2.5 text-xs">
              <ShieldAlert className="w-4 h-4 text-amber shrink-0 mt-0.5" />
              <div className="space-y-1">
                <span className="font-bold block font-sans">Pre-Restore Safety Guard</span>
                <p className="leading-relaxed">
                  An automatic JSON snapshot of your current local database will be downloaded to
                  your device before any restore begins.
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </ModalDialog>
  );
};
