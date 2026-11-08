import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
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
import {
  connectGoogleDrive,
  downloadBackupFromDrive,
  listDriveBackups
} from '../../lib/backup/googleDriveSync';
import type {
  DriveBackupSnapshot,
  PracticeExamBackupPayload,
  RestoreResult,
  RestoreStrategy
} from '../../lib/backup/types';
import { cn } from '../../lib/utils';
import { Button, ModalDialog, Spinner } from '../ui';

/** "2 hours ago", "yesterday", "3 days ago" in the student's own language settings. */
export function relativeTime(at: number, now: number = Date.now()): string {
  const seconds = Math.round((at - now) / 1000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  const abs = Math.abs(seconds);
  if (abs < 60) return rtf.format(0, 'second');
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
  if (abs < 86_400) return rtf.format(Math.round(seconds / 3600), 'hour');
  if (abs < 30 * 86_400) return rtf.format(Math.round(seconds / 86_400), 'day');
  if (abs < 365 * 86_400) return rtf.format(Math.round(seconds / (30 * 86_400)), 'month');
  return rtf.format(Math.round(seconds / (365 * 86_400)), 'year');
}

/**
 * Backup times in the student's local time plus how long ago ("5 Nov 2026, 14:32 · 2 hours
 * ago"). They were shown in UTC, which put an evening backup in Myanmar on the wrong day.
 */
export function formatBackupTime(isoOrEpoch: string | number, now: number = Date.now()): string {
  const d = new Date(isoOrEpoch);
  if (isNaN(d.getTime())) return String(isoOrEpoch);
  const local = d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return `${local} · ${relativeTime(d.getTime(), now)}`;
}

/** Plain words for the Drive errors a student actually meets (signed out, sign-in expired). */
function describeDriveError(message: string): string {
  if (/not connected/i.test(message)) {
    return 'Sign in to Google Drive to see the backups saved there.';
  }
  if (/token|renewal|identity services|gis client|401|403|authoriz/i.test(message)) {
    return 'Your Google sign-in has expired. Connect Google Drive again to see your backups.';
  }
  return "Couldn't reach your Google Drive. Check your internet connection, then try again or connect Google Drive again.";
}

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
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);
  const strategyHeadingId = useId();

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
      setLoadError(err?.message || 'The list of backups could not be loaded from Google Drive.');
    } finally {
      setIsLoadingSnapshots(false);
    }
  }, [source, preloadedPayload, token, server]);

  /**
   * After a data loss the Google sign-in is gone too, so the list failed with nothing but
   * "Retry". Signing in again here, then reloading the list, gets the student to their backup.
   */
  const handleConnectDrive = async () => {
    setIsConnectingDrive(true);
    try {
      await connectGoogleDrive();
      await fetchSnapshots();
    } catch (err: any) {
      setLoadError(err?.message || 'Google Drive sign-in did not finish.');
    } finally {
      setIsConnectingDrive(false);
    }
  };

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
          throw new Error('Choose a backup to restore.');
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
            ? 'Restore from a backup folder'
            : 'Restore a backup'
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
              loadingText="Restoring…"
              leftIcon={<Download className="w-3.5 h-3.5" />}
              className="w-full sm:w-auto px-5"
            >
              Restore this backup
            </Button>
          </>
        )
      }
    >
      <div className="space-y-5">
        {/* Success State — neutral ink: emerald is reserved for graded answers. */}
        {restoreSuccess && (
          <div role="status" className="p-4 bg-sheet border-2 border-ink text-ink space-y-2">
            <div className="flex items-center gap-2 font-bold text-sm">
              <CheckCircle2 className="w-4 h-4 text-ink shrink-0" />
              <span>Your backup is restored</span>
            </div>
            <p className="text-sm text-ink leading-relaxed">This device now has:</p>
            <div className="p-2.5 bg-booklet border border-hairline text-sm text-ink grid grid-cols-2 gap-2 tabular-nums">
              <div>Banks: {restoreSuccess.restoredCounts.questionBanks}</div>
              <div>Questions: {restoreSuccess.restoredCounts.questions}</div>
              <div>Past papers: {restoreSuccess.restoredCounts.examSessions}</div>
              <div>Flashcards: {restoreSuccess.restoredCounts.flashcards}</div>
            </div>
          </div>
        )}

        {/* Restore Error Notice */}
        {restoreError && (
          <div
            role="alert"
            className="p-3.5 bg-crimson-tint border border-crimson text-crimson-deep flex items-start gap-2.5 text-sm"
          >
            <AlertTriangle className="w-4 h-4 text-crimson shrink-0 mt-0.5" />
            <div className="space-y-1">
              <span className="font-bold block">The restore didn't finish</span>
              <p className="leading-relaxed">{restoreError}</p>
            </div>
          </div>
        )}

        {!restoreSuccess && (
          <>
            {/* Section 1: Snapshot Selection */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                {/* "Cloud" was wrong for folder and file restores; say what is being picked. */}
                <h3 className="text-sm font-bold text-ink">
                  {preloadedPayload ? '1. Backup to restore' : '1. Choose a Drive backup'}
                </h3>
                {source === 'drive' && !preloadedPayload && !loadError && (
                  <button
                    type="button"
                    onClick={fetchSnapshots}
                    disabled={isLoadingSnapshots}
                    className="min-h-11 sm:min-h-6 inline-flex items-center gap-1 text-sm text-pencil hover:text-ink cursor-pointer"
                  >
                    <RefreshCw
                      className={cn('w-3.5 h-3.5', isLoadingSnapshots && 'animate-spin')}
                    />
                    <span>Refresh</span>
                  </button>
                )}
              </div>

              {isLoadingSnapshots ? (
                <div
                  role="status"
                  className="p-6 border border-hairline bg-booklet flex flex-col items-center justify-center gap-2 text-sm text-pencil"
                >
                  <Spinner className="w-4 h-4 text-magenta" />
                  <span>Looking for backups in your Google Drive…</span>
                </div>
              ) : loadError ? (
                // Amber: this needs the student to act (sign in, or try again).
                <div className="p-3 bg-amber-tint border border-amber text-amber-deep space-y-3 text-sm">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-1">
                      <p className="font-bold">{describeDriveError(loadError)}</p>
                      <p className="text-xs break-words">{loadError}</p>
                    </div>
                  </div>
                  {source === 'drive' && (
                    <div className="flex flex-col sm:flex-row gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        loading={isConnectingDrive}
                        loadingText="Connecting…"
                        leftIcon={<Cloud className="w-3.5 h-3.5" />}
                        onClick={() => void handleConnectDrive()}
                        className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                      >
                        Connect Google Drive
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={fetchSnapshots}
                        disabled={isConnectingDrive}
                        className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm text-amber-deep"
                      >
                        Try again
                      </Button>
                    </div>
                  )}
                </div>
              ) : preloadedPayload ? (
                /* Preloaded payload summary (local file or direct object) */
                <div className="p-3.5 border-2 border-magenta bg-magenta-tint/30 flex items-start gap-3">
                  <div className="w-4 h-4 mt-0.5 border-2 border-magenta bg-magenta flex items-center justify-center text-sheet text-micro shrink-0 font-bold">
                    ✓
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-bold text-ink break-words">
                        Saved{' '}
                        {formatBackupTime(
                          preloadedPayload.meta.exportedAtIso || preloadedPayload.meta.exportedAt
                        )}
                      </span>
                      <span className="text-xs px-1.5 py-0.5 border border-ink text-ink bg-sheet font-bold">
                        Ready to restore
                      </span>
                    </div>
                    <div className="text-sm text-pencil tabular-nums">
                      {preloadedPayload.meta.stats.questionBanksCount} banks ·{' '}
                      {preloadedPayload.meta.stats.questionsCount} questions ·{' '}
                      {preloadedPayload.meta.stats.examSessionsCount} past papers
                    </div>
                  </div>
                </div>
              ) : snapshots.length === 0 ? (
                <div className="p-6 border border-hairline bg-booklet text-center space-y-2">
                  <Cloud className="w-6 h-6 text-muted mx-auto" />
                  <p className="text-sm text-muted">No backups found in your Google Drive yet.</p>
                </div>
              ) : (
                <div
                  className="space-y-2 max-h-56 overflow-y-auto pr-1"
                  role="radiogroup"
                  aria-label="Backups in your Google Drive"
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
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            {/* Local time and "how long ago", not UTC; no internal file id. */}
                            <span className="text-sm font-bold text-ink break-words">
                              {formatBackupTime(snap.modifiedTime)}
                            </span>
                            {/* Plain words, neutral ink: emerald is reserved for grading truth. */}
                            <span
                              className={cn(
                                'text-xs px-1.5 py-0.5 border font-bold shrink-0',
                                isLatest
                                  ? 'border-ink text-ink bg-sheet'
                                  : 'border-hairline text-muted bg-panel'
                              )}
                            >
                              {isLatest ? 'Latest' : 'Older'}
                            </span>
                          </div>
                          <div className="text-xs text-muted tabular-nums">
                            {formatFileSize(snap.size)}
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
              <h3 id={strategyHeadingId} className="text-sm font-bold text-ink">
                2. How to restore
              </h3>

              {/* The radios are visually hidden, so the card shows the keyboard focus ring. */}
              <div
                role="radiogroup"
                aria-labelledby={strategyHeadingId}
                className="grid grid-cols-1 gap-2.5"
              >
                {/* Option 1: Merge */}
                <label
                  onClick={() => setStrategy('merge')}
                  className={cn(
                    'p-3 border cursor-pointer flex items-start gap-3 transition-all has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-magenta has-[:focus-visible]:outline-offset-2',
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
                    <span className="text-sm font-bold text-ink block">
                      Merge with what is on this device (recommended)
                    </span>
                    <p className="text-sm text-muted leading-relaxed">
                      Keeps your newer work on this device and adds the banks, papers and flashcards
                      from the backup that are missing here.
                    </p>
                  </div>
                </label>

                {/* Option 2: Overwrite */}
                <label
                  onClick={() => setStrategy('overwrite')}
                  className={cn(
                    'p-3 border cursor-pointer flex items-start gap-3 transition-all has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-magenta has-[:focus-visible]:outline-offset-2',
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
                    <span className="text-sm font-bold text-ink block">
                      Replace everything on this device with this backup
                    </span>
                    <p className="text-sm text-muted leading-relaxed">
                      Deletes the banks, papers and flashcards on this device first, then restores
                      the backup exactly as it was saved.
                    </p>
                  </div>
                </label>
              </div>
            </div>

            {/* Section 3: Safety notice. Neutral ink, not amber: there is nothing to do here. */}
            <div className="p-3.5 bg-booklet border border-hairline text-ink flex items-start gap-2.5 text-sm">
              <ShieldAlert className="w-4 h-4 text-ink shrink-0 mt-0.5" />
              <div className="space-y-1">
                <span className="font-bold block">A safety copy is saved first</span>
                <p className="leading-relaxed">
                  Before anything changes, a backup file of everything on this device is downloaded,
                  so you can go back if the restore is not what you wanted.
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </ModalDialog>
  );
};
