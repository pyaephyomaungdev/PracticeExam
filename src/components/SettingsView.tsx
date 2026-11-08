import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Cloud,
  Download,
  Folder,
  HardDrive,
  Info,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  WifiOff
} from 'lucide-react';
import {
  db,
  getOpenRouterKeyStatus,
  getOrCreateSettings,
  type AppSettings,
  type OutputLanguage
} from '../db/database';
import { describeKeyCheck, verifyOpenRouterKey } from '../lib/apiKeyCheck';
import {
  createFullBackupPayload,
  exportBackupToJsonFile,
  importBackupFromJsonFile
} from '../lib/backup/backupEngine';
import {
  getAutoBackupTelemetry,
  SYNC_STATUS_EVENT,
  triggerManualBackup,
  type SyncStatusTelemetry
} from '../lib/backup/autoBackupCoordinator';
import {
  exportBackupToDirectory,
  getSavedDirectoryConfig,
  isFileSystemAccessSupported,
  queryDirectoryPermission,
  requestDirectoryPermission,
  saveDirectoryConfig,
  selectBackupDirectory
} from '../lib/backup/fileSystemSync';
import {
  CLOUD_AUTOSYNC_STORAGE_KEY,
  connectGoogleDrive,
  disconnectGoogleDrive,
  getGoogleDriveSyncStatus,
  getStoredAuth,
  triggerOneClickSync
} from '../lib/backup/googleDriveSync';
import type {
  PracticeExamBackupPayload,
  StoredDirectoryConfig,
  StoredGoogleAuth
} from '../lib/backup/types';
import { cn } from '../lib/utils';
import { scriptAttrs } from '../lib/lang';
import {
  Button,
  ConfirmModal,
  CustomSelect,
  LogoLoader,
  MIN_LOGO_LOAD_MS,
  ModalDialog,
  ModelPicker,
  NeoSwitch,
  Spinner,
  useMinLoadingDuration
} from './ui';
import { ErrorCard } from './ErrorBoundary';
import { OfflineReadyStatus } from './OfflineReadyStatus';

// Opened on request only, so its code stays out of the first download (precached for offline).
const RestoreModal = lazy(() =>
  import('./backup/RestoreModal').then((m) => ({ default: m.RestoreModal }))
);

/** Settings status badges: 12 px sentence case (they were 10 px uppercase mono). */
const badge = 'text-xs px-2 py-0.5 border font-bold shrink-0';
const neutralBadge = cn(badge, 'border-hairline text-pencil bg-panel');
const inkBadge = cn(badge, 'border-ink text-ink bg-sheet');
/** Amber only when the student has something to do. */
const actionBadge = cn(badge, 'border-amber text-amber-deep bg-amber-tint');
const errorBadge = cn(badge, 'border-crimson text-crimson bg-crimson-tint');

/** Plain words for the automatic-backup status the coordinator reports. */
function backupStatusLabel(status: SyncStatusTelemetry['lastExportStatus']): string {
  switch (status) {
    case 'success':
      return 'Backed up';
    case 'error':
      return 'Failed';
    case 'permission_required':
      return 'Permission needed';
    case 'syncing':
      return 'Backing up…';
    default:
      return 'Waiting';
  }
}

export const SettingsView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  // A failed settings read used to leave the loader up forever.
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const showLoading = useMinLoadingDuration(
    settings === null && loadError === null,
    MIN_LOGO_LOAD_MS,
    'settings'
  );
  const [newApiKeyInput, setNewApiKeyInput] = useState('');
  const [saved, setSaved] = useState(false);
  /** Model and language save as soon as they change; this drives their brief "Saved" line. */
  const [prefStatus, setPrefStatus] = useState<{
    field: 'model' | 'language';
    state: 'saved' | 'error';
  } | null>(null);
  const prefStatusTimer = useRef<number | undefined>(undefined);
  const [keyStatus, setKeyStatus] = useState<'none' | 'ok' | 'unreadable'>('none');
  const [isPersisted, setIsPersisted] = useState<boolean | null>(null);
  const [isRequestingPersistence, setIsRequestingPersistence] = useState(false);
  const [persistenceFeedback, setPersistenceFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
  } | null>(null);
  const [storageEstimate, setStorageEstimate] = useState<{
    usageMb: number;
    quotaGb: number;
  } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [clearKeyOpen, setClearKeyOpen] = useState(false);
  const [keyCheck, setKeyCheck] = useState<{
    tone: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);
  const [isCheckingKey, setIsCheckingKey] = useState(false);

  // Backup & Synchronization state
  const [dirConfig, setDirConfig] = useState<StoredDirectoryConfig | null>(null);
  const [dirPermission, setDirPermission] = useState<
    'granted' | 'prompt' | 'denied' | 'unsupported'
  >('prompt');
  const [isSelectingFolder, setIsSelectingFolder] = useState(false);
  const [isExportingToFolder, setIsExportingToFolder] = useState(false);
  const [localFeedback, setLocalFeedback] = useState<string | null>(null);

  const [driveAuth, setDriveAuth] = useState<StoredGoogleAuth | null>(null);
  const [isConnectingDrive, setIsConnectingDrive] = useState(false);
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const [driveSyncError, setDriveSyncError] = useState<string | null>(null);
  const [driveFeedback, setDriveFeedback] = useState<string | null>(null);
  const [cloudAutoSync, setCloudAutoSync] = useState(true);

  const [telemetry, setTelemetry] = useState<SyncStatusTelemetry | null>(() =>
    getAutoBackupTelemetry()
  );
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const [preloadedPayload, setPreloadedPayload] = useState<PracticeExamBackupPayload | null>(null);
  const [restoreSource, setRestoreSource] = useState<'drive' | 'local_folder' | 'file'>('drive');
  const [dismissedWarnings, setDismissedWarnings] = useState(false);
  // Export/restore failures show in a design-system dialog (window.alert is banned by DESIGN.md).
  const [archiveError, setArchiveError] = useState<{ title: string; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const fsaSupported = isFileSystemAccessSupported();

  // Load initial settings, directory config, drive auth, and storage state — once.
  // This effect used to depend on `settings` while also calling setSettings with a fresh Dexie
  // object, so it re-ran forever (~2,000 settings reads per second measured in the browser)
  // and every pass overwrote unsaved model/language choices with the stored copy. The key
  // status now refreshes explicitly after a save or clear (refreshKeyStatus below).
  useEffect(() => {
    let cancelled = false;
    getOrCreateSettings()
      .then((loaded) => {
        if (cancelled) return;
        setSettings(loaded);
        setLoadError(null);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [loadAttempt]);

  useEffect(() => () => window.clearTimeout(prefStatusTimer.current), []);

  useEffect(() => {
    let cancelled = false;
    getOpenRouterKeyStatus()
      .then((res) => {
        if (!cancelled) setKeyStatus(res.status);
      })
      .catch(() => {});

    if (typeof navigator !== 'undefined' && navigator.storage) {
      if (navigator.storage.persisted) {
        navigator.storage
          .persisted()
          .then((val) => {
            if (!cancelled) setIsPersisted(val);
          })
          .catch(() => {});
      }
      if (navigator.storage.estimate) {
        navigator.storage
          .estimate()
          .then((est) => {
            if (!cancelled && est.usage !== undefined && est.quota !== undefined) {
              setStorageEstimate({
                usageMb: Number((est.usage / (1024 * 1024)).toFixed(1)),
                quotaGb: Number((est.quota / (1024 * 1024 * 1024)).toFixed(1))
              });
            }
          })
          .catch(() => {});
      }
    }

    // Load Local Folder Config
    getSavedDirectoryConfig().then(async (config) => {
      if (cancelled) return;
      setDirConfig(config);
      if (config && fsaSupported && config.handle) {
        try {
          const perm = await queryDirectoryPermission(config.handle);
          if (!cancelled) setDirPermission(perm);
        } catch {
          if (!cancelled) setDirPermission('prompt');
        }
      } else if (!fsaSupported) {
        setDirPermission('unsupported');
      }
    });

    // Load Google Drive Auth
    getStoredAuth().then((auth) => {
      if (!cancelled) setDriveAuth(auth);
    });

    // Load cloud auto-sync setting from localStorage (guarded: accessing storage itself can
    // throw in restricted-privacy modes — round-7 gap G2)
    if (typeof window !== 'undefined') {
      try {
        const storedCloudSetting = window.localStorage.getItem(CLOUD_AUTOSYNC_STORAGE_KEY);
        if (storedCloudSetting !== null) {
          setCloudAutoSync(storedCloudSetting === 'true');
        }
      } catch {
        /* storage unavailable — default stands */
      }
    }

    // Listen for live sync status events
    const handleSyncEvent = (e: any) => {
      if (e.detail) {
        setTelemetry(e.detail);
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener(SYNC_STATUS_EVENT, handleSyncEvent);
    }

    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener(SYNC_STATUS_EVENT, handleSyncEvent);
      }
    };
  }, [fsaSupported]);

  const refreshKeyStatus = () => {
    getOpenRouterKeyStatus()
      .then((res) => setKeyStatus(res.status))
      .catch(() => {});
  };

  // Request storage persistence
  const handleRequestPersistence = async () => {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
      setPersistenceFeedback({
        type: 'info',
        text: "This browser can't promise to keep your data. Your banks are still saved here."
      });
      return;
    }
    setIsRequestingPersistence(true);
    setPersistenceFeedback(null);
    try {
      const granted = await navigator.storage.persist();
      setIsPersisted(granted);
      setPersistenceFeedback(
        granted
          ? {
              type: 'success',
              text: 'The browser will keep your banks even when the device runs low on space.'
            }
          : {
              type: 'info',
              text: "The browser didn't agree yet. Bookmarking this page or installing the app helps it say yes."
            }
      );
      if (navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        if (est.usage !== undefined && est.quota !== undefined) {
          setStorageEstimate({
            usageMb: Number((est.usage / (1024 * 1024)).toFixed(1)),
            quotaGb: Number((est.quota / (1024 * 1024 * 1024)).toFixed(1))
          });
        }
      }
    } catch (err: any) {
      setPersistenceFeedback({
        type: 'error',
        text: err?.message || "The browser couldn't be asked to keep your data."
      });
    } finally {
      setIsRequestingPersistence(false);
    }
  };

  // Select or Change Local Backup Folder
  const handleSelectFolder = async () => {
    if (!fsaSupported) return;
    setIsSelectingFolder(true);
    setLocalFeedback(null);
    try {
      await selectBackupDirectory();
      const config = await getSavedDirectoryConfig();
      setDirConfig(config);
      setDirPermission('granted');
      setLocalFeedback(`Backup folder set to "${config?.folderName || 'selected folder'}".`);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        setLocalFeedback(`Could not set folder: ${err?.message || 'Permission denied'}`);
      }
    } finally {
      setIsSelectingFolder(false);
    }
  };

  // Re-authorize folder access via user gesture
  const handleReauthorizeFolder = async () => {
    if (!dirConfig?.handle) return;
    try {
      const perm = await requestDirectoryPermission(dirConfig.handle);
      setDirPermission(perm);
      if (perm === 'granted') {
        setLocalFeedback('Access allowed. Backing up to the folder now.');
        // Trigger background export now that permission is active
        try {
          await triggerManualBackup();
        } catch {
          // Coordinator handles logging
        }
      }
    } catch (err: any) {
      setLocalFeedback(`Access wasn't allowed: ${err?.message || String(err)}`);
    }
  };

  // One switch for the folder: the coordinator backs up after any change, so separate
  // "on exam" / "on bank edit" switches promised a choice it never made. Both flags move
  // together; turning it off stops automatic folder backups.
  const handleToggleFolderAutoExport = async (enabled: boolean) => {
    if (!dirConfig) return;
    const updated = await saveDirectoryConfig({
      ...dirConfig,
      autoExportOnExamComplete: enabled,
      autoExportOnBankChange: enabled
    });
    setDirConfig(updated);
  };

  // Manual Local Folder Export Now
  const handleManualLocalExport = async () => {
    if (!dirConfig?.handle) return;
    setIsExportingToFolder(true);
    setLocalFeedback(null);
    try {
      const perm = await queryDirectoryPermission(dirConfig.handle);
      if (perm !== 'granted') {
        const req = await requestDirectoryPermission(dirConfig.handle);
        setDirPermission(req);
        if (req !== 'granted') {
          throw new Error('Folder write permission is required.');
        }
      }
      const payload = await createFullBackupPayload(db);
      await exportBackupToDirectory(dirConfig.handle, payload);
      const updated = await getSavedDirectoryConfig();
      setDirConfig(updated);
      setLocalFeedback('Backed up to the folder.');
      setTimeout(() => setLocalFeedback(null), 3000);
    } catch (err: any) {
      setLocalFeedback(`The backup didn't save: ${err?.message || String(err)}`);
    } finally {
      setIsExportingToFolder(false);
    }
  };

  // Connect Google Drive
  const handleConnectDrive = async () => {
    setIsConnectingDrive(true);
    setDriveSyncError(null);
    setDriveFeedback(null);
    try {
      const res = await connectGoogleDrive();
      const auth = await getStoredAuth();
      setDriveAuth(
        auth || {
          id: 'google_drive_auth',
          accessToken: res.token,
          expiresAt: Date.now() + 3600 * 1000,
          userEmail: res.email,
          connected: true
        }
      );
      setDriveFeedback(`Signed in to Google Drive as ${res.email}.`);
    } catch (err: any) {
      setDriveSyncError(`Google Drive sign-in didn't finish: ${err?.message || String(err)}`);
    } finally {
      setIsConnectingDrive(false);
    }
  };

  // Disconnect Google Drive
  const handleDisconnectDrive = async () => {
    await disconnectGoogleDrive();
    setDriveAuth(null);
    setDriveFeedback('Disconnected from Google Drive.');
    setTimeout(() => setDriveFeedback(null), 3000);
  };

  // "Back up now" to Google Drive
  const handleDriveSyncNow = async () => {
    setIsSyncingDrive(true);
    setDriveSyncError(null);
    setDriveFeedback(null);
    try {
      await triggerOneClickSync({ db });
      setDriveFeedback('Backed up to Google Drive.');
      setTimeout(() => setDriveFeedback(null), 4000);
    } catch (err: any) {
      setDriveSyncError(`The backup to Google Drive failed: ${err?.message || String(err)}`);
    } finally {
      setIsSyncingDrive(false);
    }
  };

  // Toggle Cloud Auto-Sync
  const handleToggleCloudAutoSync = (enabled: boolean) => {
    setCloudAutoSync(enabled);
    try {
      window.localStorage.setItem(CLOUD_AUTOSYNC_STORAGE_KEY, String(enabled));
    } catch {
      /* storage unavailable — the switch still reflects this session */
    }
  };

  // Manual JSON file download (all banks)
  const handleBackupAllBanks = async () => {
    setIsExporting(true);
    try {
      const timestamp = new Date().toISOString().slice(0, 10);
      const payload = await createFullBackupPayload(db);
      await exportBackupToJsonFile(payload, `practice-exam-all-banks-backup-${timestamp}.json`);
    } catch (err: any) {
      setArchiveError({
        title: 'Backup download failed',
        text: `The backup file couldn't be created: ${err?.message || String(err)}`
      });
    } finally {
      setIsExporting(false);
    }
  };

  // Manual JSON file restore handler
  const handleManualFileRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const payload = await importBackupFromJsonFile(file);
      setPreloadedPayload(payload);
      setRestoreSource('file');
      setRestoreModalOpen(true);
    } catch (err: any) {
      setArchiveError({
        title: 'This backup file cannot be restored',
        text: `Invalid backup file: ${err?.message || 'Could not parse JSON payload'}`
      });
    } finally {
      e.target.value = '';
    }
  };

  const closeRestoreModal = () => {
    setRestoreModalOpen(false);
    setPreloadedPayload(null);
  };

  if (loadError !== null && !settings) {
    return (
      <ErrorCard
        title="Settings could not be loaded"
        description="Nothing has been changed or deleted. Try again, or go back to your banks."
        detail={loadError}
        retryLabel="Try again"
        onRetry={() => {
          setLoadError(null);
          setLoadAttempt((n) => n + 1);
        }}
        backLabel="All banks"
        onBack={onBack}
      />
    );
  }
  if (!settings) return <LogoLoader label="Loading settings" />;
  const field = 'w-full px-3.5 py-2.5 bg-sheet border border-ink text-base sm:text-sm';

  /**
   * Model and language save the moment they change, like the backup switches. They used to wait
   * for Save at the bottom, so a student who went back with "All banks" lost them.
   */
  const savePreference = async (
    fieldName: 'model' | 'language',
    patch: Pick<Partial<AppSettings>, 'preferredModel' | 'defaultOutputLanguage'>
  ) => {
    const next: AppSettings = { ...settings, ...patch };
    setSettings(next);
    window.clearTimeout(prefStatusTimer.current);
    try {
      // A field patch, so it can never undo a key that was saved a moment ago.
      const updated = await db.settings.update(settings.id, patch);
      if (updated === 0) await db.settings.put(next);
      setPrefStatus({ field: fieldName, state: 'saved' });
      prefStatusTimer.current = window.setTimeout(() => setPrefStatus(null), 2500);
    } catch {
      setPrefStatus({ field: fieldName, state: 'error' });
    }
  };

  const prefStatusLine = (fieldName: 'model' | 'language') =>
    prefStatus?.field === fieldName ? (
      <span
        role="status"
        className={cn(
          'inline-flex items-center gap-1 text-xs font-bold',
          prefStatus.state === 'saved' ? 'text-ink' : 'text-crimson'
        )}
      >
        {prefStatus.state === 'saved' ? (
          <>
            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden /> Saved
          </>
        ) : (
          <>
            <AlertCircle className="w-3.5 h-3.5" aria-hidden /> Not saved. Try again.
          </>
        )}
      </span>
    ) : null;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const typedKey = newApiKeyInput.trim();
    // Model and language already saved themselves; Save is only for a typed key.
    if (!typedKey) return;

    setIsCheckingKey(true);
    setKeyCheck(null);
    const verdict = await verifyOpenRouterKey(typedKey);
    setIsCheckingKey(false);

    if (verdict.status === 'invalid') {
      setKeyCheck({ tone: 'error', text: verdict.message });
      return;
    }
    setKeyCheck(
      verdict.status === 'valid'
        ? { tone: 'success', text: `Key works. ${describeKeyCheck(verdict)}`.trim() }
        : { tone: 'warning', text: `${verdict.message} Saved anyway.` }
    );

    const nextEncryptedKey = await (
      await import('../lib/secretVault')
    ).encryptOpenRouterKey(typedKey);
    await persistSettings(nextEncryptedKey);
  };

  const persistSettings = async (nextEncryptedKey: AppSettings['encryptedOpenRouterKey']) => {
    const updated: AppSettings = {
      ...settings,
      encryptedOpenRouterKey: nextEncryptedKey
    };
    // Patch the key only, so it never writes back an older model or language choice.
    const patched = await db.settings.update(settings.id, {
      encryptedOpenRouterKey: nextEncryptedKey
    });
    if (patched === 0) await db.settings.put(updated);
    setSettings(updated);
    refreshKeyStatus();
    setNewApiKeyInput('');
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleClearKey = async () => {
    setClearKeyOpen(false);
    const updated: AppSettings = {
      ...settings,
      encryptedOpenRouterKey: null
    };
    await db.settings.put(updated);
    setSettings(updated);
    refreshKeyStatus();
    setNewApiKeyInput('');
    setKeyCheck(null);
  };

  if (showLoading || !settings) {
    return <LogoLoader label="Loading settings" />;
  }

  // Count active warnings for Screen 2 parity
  const driveStatus = getGoogleDriveSyncStatus();
  const isDriveSessionExpired =
    driveAuth?.connected && driveStatus.lastStatus === 'reconnect_needed';
  const isFolderPermissionNeeded = dirConfig && dirPermission === 'prompt';
  const isOfflineError = Boolean(driveSyncError);
  const pendingWarningsCount =
    (isFolderPermissionNeeded ? 1 : 0) + (isDriveSessionExpired ? 1 : 0) + (isOfflineError ? 1 : 0);

  // True once any backup destination is configured — gates the recommended-first-step CTA.
  const hasAnyBackupConfigured = Boolean(dirConfig) || Boolean(driveAuth?.connected);

  return (
    <form onSubmit={save} className="max-w-2xl mx-auto space-y-5">
      {/* Same name as the header's back link: "All banks". */}
      <Button
        variant="secondary"
        size="sm"
        leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
        onClick={onBack}
        className="min-h-11 sm:min-h-0 font-sans text-sm"
      >
        All banks
      </Button>

      <div className="bg-sheet border-2 border-ink shadow-lift">
        {/* Main Header Bar */}
        <div className="px-5 py-3.5 bg-ink text-booklet flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Lock className="w-3.5 h-3.5" />
            </span>
            <h1 className="font-serif-exam text-base sm:text-lg font-bold">Settings</h1>
          </div>
          <div>
            {pendingWarningsCount > 0 && !dismissedWarnings ? (
              <span className={actionBadge}>
                {pendingWarningsCount === 1
                  ? '1 backup problem to fix'
                  : `${pendingWarningsCount} backup problems to fix`}
              </span>
            ) : isPersisted ? (
              <span className={cn(badge, 'border-booklet text-booklet')}>Storage protected</span>
            ) : null}
          </div>
        </div>

        <div className="p-5 space-y-6">
          {/* Section: AI & Exam Settings */}
          <div className="space-y-4">
            <h2 className="text-base font-bold text-ink border-b border-hairline pb-1">
              AI and questions
            </h2>

            <div className="space-y-3">
              <label htmlFor="key" className="block text-sm font-bold">
                OpenRouter API key (optional)
              </label>

              {settings.encryptedOpenRouterKey && (
                <>
                  <div className="p-3.5 bg-sheet border border-ink flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ShieldCheck className="w-4 h-4 text-ink shrink-0" aria-hidden />
                      <div className="min-w-0">
                        <div className="font-mono-code text-xs font-bold text-ink break-all">
                          Saved key: {settings.encryptedOpenRouterKey.maskedPreview}
                        </div>
                        <div className="text-xs text-muted">Encrypted and kept in this browser</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setClearKeyOpen(true)}
                      className="min-h-11 sm:min-h-0 px-2.5 py-1 bg-crimson-tint border border-crimson shadow-tack press-tack text-crimson text-sm font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>
                  {keyStatus === 'unreadable' && (
                    <div className="p-3 bg-amber-tint border border-amber text-amber-deep text-sm font-bold leading-relaxed flex items-start gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber" />
                      <span>
                        This saved key could not be decrypted on this device — re-enter it below to
                        restore AI features.
                      </span>
                    </div>
                  )}
                </>
              )}

              <input
                id="key"
                type="password"
                autoComplete="off"
                value={newApiKeyInput}
                onChange={(e) => {
                  setNewApiKeyInput(e.target.value);
                  if (keyCheck) setKeyCheck(null);
                }}
                placeholder={
                  settings.encryptedOpenRouterKey
                    ? 'Paste a new key to replace the saved one'
                    : 'sk-or-v1-...'
                }
                className={field}
                aria-invalid={keyCheck?.tone === 'error'}
                aria-describedby={keyCheck ? 'key-check key-help' : 'key-help'}
              />
              <p
                id="key-help"
                className="text-sm text-muted leading-relaxed flex items-start gap-1"
              >
                <Lock className="w-3.5 h-3.5 shrink-0 mt-1" aria-hidden />
                Optional — leave empty to use the shared proxy. The key is checked against
                OpenRouter before it is saved, then encrypted in this browser.
              </p>

              {/* Save is only for the key now (model and language save on their own), and it
                  only shows once there is something typed to save. */}
              {newApiKeyInput.trim() && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3">
                  <Button
                    type="submit"
                    variant="primary"
                    size="lg"
                    loading={isCheckingKey}
                    loadingText="Checking key…"
                    className="w-full sm:w-auto min-h-11 font-sans"
                  >
                    Save key
                  </Button>
                  {!isCheckingKey && (
                    <span className="text-sm font-bold text-amber-deep">Not saved yet</span>
                  )}
                </div>
              )}
              {saved && !newApiKeyInput.trim() && (
                <p
                  role="status"
                  className="text-sm font-bold text-ink inline-flex items-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" aria-hidden />
                  Key saved
                </p>
              )}

              {isCheckingKey && (
                <p className="text-sm text-pencil flex items-center gap-1.5" role="status">
                  <Spinner className="w-3.5 h-3.5" />
                  Checking this key with OpenRouter…
                </p>
              )}

              {keyCheck && !isCheckingKey && (
                // Neutral ink for a working key: emerald is reserved for graded answers.
                <div
                  id="key-check"
                  role={keyCheck.tone === 'error' ? 'alert' : 'status'}
                  className={`p-3 border text-sm font-bold leading-relaxed flex items-start gap-1.5 ${
                    keyCheck.tone === 'success'
                      ? 'bg-sheet border-ink text-ink'
                      : keyCheck.tone === 'warning'
                        ? 'bg-amber-tint border-amber text-amber-deep'
                        : 'bg-crimson-tint border-crimson text-crimson-deep'
                  }`}
                >
                  {keyCheck.tone === 'success' ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  )}
                  <span>{keyCheck.text}</span>
                </div>
              )}
            </div>

            <div>
              <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-sm font-bold">AI model</span>
                {prefStatusLine('model')}
              </div>
              <ModelPicker
                value={settings.preferredModel}
                onChange={(val) => void savePreference('model', { preferredModel: val })}
              />
            </div>

            <div>
              <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                <label htmlFor="lang" className="text-sm font-bold">
                  Question language
                </label>
                {prefStatusLine('language')}
              </div>
              {/* wrapLabels: the long bilingual label (and the Myanmar one) wrap instead of
                  being cut off; the badge that repeated the label is gone. */}
              <CustomSelect
                id="lang"
                wrapLabels
                value={settings.defaultOutputLanguage}
                onChange={(val) =>
                  void savePreference('language', {
                    defaultOutputLanguage: val as OutputLanguage
                  })
                }
                options={[
                  { value: 'bilingual', label: 'English questions, Myanmar explanations' },
                  { value: 'en', label: 'English' },
                  { value: 'my', label: 'Myanmar (မြန်မာဘာသာ)' }
                ]}
              />
              <p className="mt-2 text-sm text-muted">
                Used for new banks. Model and language save as soon as you change them.
              </p>
            </div>
          </div>

          {/* Section: Backup & Synchronization Hub */}
          <div className="pt-4 border-t-2 border-ink space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-ink">Backups</h2>
            </div>

            {/* Recommended first step — one clear answer to "how do I protect my data?",
                instead of three equal-weight systems a first-timer must evaluate. */}
            <div className="p-4 bg-sheet border-2 border-magenta shadow-lift flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <span
                  className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0"
                  aria-hidden="true"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0">
                  <span className="text-xs font-bold text-magenta block">
                    {hasAnyBackupConfigured ? 'Backup is set up' : 'Recommended first step'}
                  </span>
                  <p className="text-sm text-ink leading-relaxed">
                    {hasAnyBackupConfigured
                      ? 'Your banks are being backed up. You can change where, or restore from a backup, below.'
                      : fsaSupported
                        ? 'One action protects your banks: pick a backup folder. Everything else on this page is optional.'
                        : 'One action protects your banks: connect Google Drive. Everything else on this page is optional.'}
                  </p>
                </div>
              </div>
              {!hasAnyBackupConfigured &&
                (fsaSupported ? (
                  <Button
                    variant="primary"
                    size="lg"
                    onClick={handleSelectFolder}
                    loading={isSelectingFolder}
                    leftIcon={<Folder className="w-4 h-4" />}
                    className="w-full sm:w-auto min-h-11 shrink-0 font-sans"
                  >
                    Pick a backup folder
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="lg"
                    onClick={handleConnectDrive}
                    loading={isConnectingDrive}
                    leftIcon={<Cloud className="w-4 h-4" />}
                    className="w-full sm:w-auto min-h-11 shrink-0 font-sans"
                  >
                    Connect Google Drive
                  </Button>
                ))}
            </div>

            {/* Auto-Backup Engine Status (live coordinator telemetry) */}
            <div className="px-3 py-2.5 bg-booklet border border-hairline flex flex-wrap items-center justify-between gap-2">
              {telemetry && telemetry.exportCount > 0 ? (
                <>
                  <div className="flex items-start gap-2 min-w-0">
                    <RefreshCw
                      className="w-3.5 h-3.5 text-muted shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span className="text-sm text-pencil min-w-0">
                      {telemetry.lastExportTimestamp
                        ? `Last automatic backup: ${new Date(telemetry.lastExportTimestamp).toLocaleString()}`
                        : 'No automatic backup yet'}
                      {telemetry.exportCount > 0 ? ` · ${telemetry.exportCount} so far` : ''}
                      {telemetry.isDirty ? ' · new changes waiting' : ''}
                    </span>
                  </div>
                  {/* Ink for success: emerald is reserved for graded answers. */}
                  <span
                    className={
                      telemetry.lastExportStatus === 'success'
                        ? inkBadge
                        : telemetry.lastExportStatus === 'error'
                          ? errorBadge
                          : telemetry.lastExportStatus === 'permission_required'
                            ? actionBadge
                            : neutralBadge
                    }
                  >
                    {backupStatusLabel(telemetry.lastExportStatus)}
                  </span>
                </>
              ) : (
                <>
                  {/* Explicit empty state: the strip previously rendered nothing before the
                      first export, so a new user never saw it reassure them. */}
                  <div className="flex items-start gap-2 min-w-0">
                    <RefreshCw
                      className="w-3.5 h-3.5 text-muted shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span className="text-sm text-pencil min-w-0">
                      No automatic backups yet. Pick a backup folder or connect Google Drive to
                      start them.
                    </span>
                  </div>
                  <span className={neutralBadge}>Not set up</span>
                </>
              )}
            </div>
            {telemetry?.lastExportStatus === 'error' && telemetry.lastError && (
              <p className="text-sm text-crimson px-1 break-words">
                Last error: {telemetry.lastError}
              </p>
            )}

            {/* Amber attention band: only while there is something to do (no backup set up).
                It used to stay after a backup was configured, which made amber mean nothing. */}
            {!hasAnyBackupConfigured && (
              <div className="p-3.5 bg-amber-tint border border-amber text-amber-deep flex items-start gap-2.5 text-sm">
                <AlertTriangle className="w-4 h-4 text-amber shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <span className="font-bold block">Your banks are only in this browser</span>
                  <p className="leading-relaxed">
                    Practice Exam keeps your banks and past papers in this browser. Clearing the
                    browser&apos;s data or cache erases them. Set up a backup folder or Google Drive
                    below so you can get them back.
                  </p>
                </div>
              </div>
            )}

            {/* Error / Warning Notice Banners (Screen 2 Parity) */}
            {!dismissedWarnings && (
              <>
                {isFolderPermissionNeeded && (
                  <div className="p-3.5 bg-amber-tint border border-amber text-amber-deep flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-sm">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold block">Allow the backup folder again</span>
                        <span>
                          Your browser asks again after it restarts. Tap Allow access so backups can
                          keep saving to{' '}
                          <code className="font-mono-code font-bold break-all">
                            {dirConfig?.folderName || 'your backup folder'}
                          </code>
                          .
                        </span>
                      </div>
                    </div>
                    <Button
                      variant="warning"
                      size="sm"
                      onClick={handleReauthorizeFolder}
                      className="w-full sm:w-auto min-h-11 sm:min-h-0 shrink-0 font-sans text-sm"
                    >
                      Allow access
                    </Button>
                  </div>
                )}

                {isDriveSessionExpired && (
                  <div className="p-3.5 bg-amber-tint border border-amber text-amber-deep flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-sm">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold block">Google Drive sign-in expired</span>
                        <span>Sign in again so backups keep saving to your Google Drive.</span>
                      </div>
                    </div>
                    <Button
                      variant="warning"
                      size="sm"
                      onClick={handleConnectDrive}
                      loading={isConnectingDrive}
                      className="w-full sm:w-auto min-h-11 sm:min-h-0 shrink-0 font-sans text-sm"
                    >
                      Connect Google Drive
                    </Button>
                  </div>
                )}

                {isOfflineError && (
                  <div className="p-3.5 bg-crimson-tint border border-crimson text-crimson-deep flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-sm">
                    <div className="flex items-start gap-2 min-w-0">
                      <WifiOff className="w-4 h-4 text-crimson shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <span className="font-bold block">Couldn&apos;t reach Google Drive</span>
                        <span className="break-words">{driveSyncError}</span>
                      </div>
                    </div>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={handleDriveSyncNow}
                      loading={isSyncingDrive}
                      className="w-full sm:w-auto min-h-11 sm:min-h-0 shrink-0 font-sans text-sm"
                    >
                      Try again
                    </Button>
                  </div>
                )}
              </>
            )}

            {/* Allow the student to hide handled warnings for this session */}
            {pendingWarningsCount > 0 && !dismissedWarnings && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setDismissedWarnings(true)}
                  className="min-h-11 sm:min-h-6 px-1 text-sm text-pencil underline underline-offset-2 hover:text-ink cursor-pointer"
                >
                  Dismiss{' '}
                  {pendingWarningsCount > 1 ? `${pendingWarningsCount} warnings` : 'warning'}
                </button>
              </div>
            )}

            {/* Module 1: Local Folder Auto-Export */}
            <div className="p-4 bg-sheet border border-ink space-y-3 shadow-press">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Folder className="w-4 h-4 text-ink" />
                  <h3 className="font-serif-exam text-sm font-bold text-ink">Backup folder</h3>
                </div>
                <div>
                  {!fsaSupported ? (
                    <span className={neutralBadge}>Not available in this browser</span>
                  ) : !dirConfig ? (
                    <span className={neutralBadge}>Not set up</span>
                  ) : dirPermission === 'granted' ? (
                    <span className={inkBadge}>On</span>
                  ) : (
                    <span className={actionBadge}>Permission needed</span>
                  )}
                </div>
              </div>

              <p className="text-sm text-muted leading-relaxed">
                Saves a backup file into a folder you choose, after every change.
              </p>

              {/* Directory Path Box */}
              {fsaSupported ? (
                <div className="p-2.5 bg-booklet border border-hairline flex flex-wrap items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2 min-w-0">
                    <Folder className="w-3.5 h-3.5 text-muted shrink-0" />
                    <span
                      {...scriptAttrs(dirConfig?.folderName)}
                      className="min-w-0 break-words text-ink font-bold"
                    >
                      {dirConfig ? dirConfig.folderName : 'No folder chosen yet'}
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleSelectFolder}
                    loading={isSelectingFolder}
                    className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                  >
                    {dirConfig ? 'Change folder' : 'Pick a backup folder'}
                  </Button>
                </div>
              ) : (
                <div className="p-2.5 bg-panel border border-hairline text-sm text-pencil">
                  This browser can&apos;t save to a folder (Chrome and Edge on a computer can). Use
                  Google Drive or a backup file below instead.
                </div>
              )}

              {/* Permission re-authorization prompt inside card */}
              {dirConfig && dirPermission === 'prompt' && (
                <div className="p-2.5 bg-amber-tint border border-amber flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm">
                  <span className="text-amber-deep">
                    Saving to this folder is paused until you allow access again.
                  </span>
                  <Button
                    variant="warning"
                    size="sm"
                    onClick={handleReauthorizeFolder}
                    className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                  >
                    Allow access
                  </Button>
                </div>
              )}

              {/* Toggles */}
              {dirConfig && (
                <div className="space-y-1.5 pt-2 border-t border-hairline">
                  <NeoSwitch
                    checked={
                      !(
                        dirConfig.autoExportOnExamComplete === false &&
                        dirConfig.autoExportOnBankChange === false
                      )
                    }
                    onChange={(enabled) => void handleToggleFolderAutoExport(enabled)}
                    label="Back up to this folder automatically after changes"
                  />
                </div>
              )}

              {/* Telemetry line & manual export */}
              <div className="pt-2 border-t border-hairline flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm text-pencil">
                  {dirConfig?.lastExportTimestamp
                    ? `Last saved to the folder: ${new Date(
                        dirConfig.lastExportTimestamp
                      ).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`
                    : 'Not saved to the folder yet'}
                </span>
                {dirConfig && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleManualLocalExport}
                    loading={isExportingToFolder}
                    leftIcon={<Download className="w-3.5 h-3.5" />}
                    className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                  >
                    Back up now
                  </Button>
                )}
              </div>

              {localFeedback && (
                <p role="status" className="text-sm text-ink break-words">
                  {localFeedback}
                </p>
              )}
            </div>

            {/* Module 2: Google Drive 1-Click Cloud Sync */}
            <div className="p-4 bg-sheet border border-ink space-y-3 shadow-press">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Cloud className="w-4 h-4 text-ink" />
                  <h3 className="font-serif-exam text-sm font-bold text-ink">Google Drive</h3>
                </div>
                <div>
                  {!driveAuth?.connected ? (
                    <span className={neutralBadge}>Not connected</span>
                  ) : isDriveSessionExpired ? (
                    <span className={actionBadge}>Sign-in expired</span>
                  ) : driveSyncError ? (
                    <span className={errorBadge}>Sync problem</span>
                  ) : (
                    <span className={inkBadge}>Connected</span>
                  )}
                </div>
              </div>

              <p className="text-sm text-muted leading-relaxed">
                Saves a backup to a private folder in your own Google Drive that only Practice Exam
                can see. The file is not encrypted.
              </p>

              {/* Account Connection Box */}
              {driveAuth?.connected ? (
                <div className="p-2.5 bg-booklet border border-hairline flex flex-wrap items-center justify-between gap-3 text-sm">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-6 h-6 border border-ink bg-white flex items-center justify-center font-bold text-xs font-mono-code shrink-0">
                      G
                    </div>
                    <span className="min-w-0 text-ink break-all">
                      Signed in as{' '}
                      <strong className="font-bold">
                        {driveAuth.userEmail || 'your Google account'}
                      </strong>
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleDisconnectDrive}
                    className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                  >
                    Disconnect
                  </Button>
                </div>
              ) : (
                // Secondary: the recommended step above holds this page's one magenta action.
                <div className="flex justify-start">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleConnectDrive}
                    loading={isConnectingDrive}
                    leftIcon={<Cloud className="w-3.5 h-3.5" />}
                    className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                  >
                    Connect Google Drive
                  </Button>
                </div>
              )}

              {/* Action Buttons & Cloud Auto-Sync Toggle */}
              {driveAuth?.connected && (
                <>
                  <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 pt-1">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={handleDriveSyncNow}
                      loading={isSyncingDrive}
                      leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                      className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                    >
                      Back up now
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setRestoreSource('drive');
                        setPreloadedPayload(null);
                        setRestoreModalOpen(true);
                      }}
                      leftIcon={<Download className="w-3.5 h-3.5" />}
                      className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                    >
                      Restore from Google Drive
                    </Button>
                  </div>

                  <div className="pt-2 border-t border-hairline">
                    <NeoSwitch
                      checked={cloudAutoSync}
                      onChange={handleToggleCloudAutoSync}
                      label="Back up to Google Drive automatically after changes"
                    />
                    <p className="mt-2 text-sm text-muted leading-relaxed">
                      Works while your Google sign-in is fresh (about an hour after you connect or
                      press Back up now), at most every 10 minutes. After that, press Back up now
                      once.
                    </p>
                  </div>
                </>
              )}

              {!driveAuth?.connected && (
                <p className="pt-2 border-t border-hairline text-sm text-muted">
                  Connect Google Drive to back up there automatically.
                </p>
              )}

              {driveFeedback && (
                <p role="status" className="text-sm text-ink break-words">
                  {driveFeedback}
                </p>
              )}
            </div>

            {/* Module 3: Storage Persistence & Manual Archive */}
            <div className="p-4 bg-sheet border border-ink space-y-3 shadow-press">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-ink" />
                  <h3 className="font-serif-exam text-sm font-bold text-ink">
                    Storage on this device
                  </h3>
                </div>
                <div>
                  {/* Neutral either way: "not protected" is the normal state in many browsers,
                      not an alarm (amber is for things to do). */}
                  {isPersisted ? (
                    <span className={inkBadge}>Protected</span>
                  ) : (
                    <span className={neutralBadge}>Not protected</span>
                  )}
                </div>
              </div>

              <OfflineReadyStatus />

              {storageEstimate && (
                <p className="text-sm text-pencil">
                  Using <strong>{storageEstimate.usageMb} MB</strong> of about{' '}
                  {storageEstimate.quotaGb} GB available in this browser.
                </p>
              )}

              {!isPersisted && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleRequestPersistence}
                  loading={isRequestingPersistence}
                  className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                >
                  Ask the browser to keep my data
                </Button>
              )}

              {persistenceFeedback && (
                <div
                  role="status"
                  className={`p-2.5 border text-sm flex items-start gap-2 ${
                    persistenceFeedback.type === 'success'
                      ? 'bg-sheet border-ink text-ink'
                      : persistenceFeedback.type === 'error'
                        ? 'bg-crimson-tint border-crimson text-crimson-deep'
                        : 'bg-booklet border-muted text-ink-raised'
                  }`}
                >
                  {persistenceFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-ink" />
                  ) : persistenceFeedback.type === 'error' ? (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-crimson" />
                  ) : (
                    <Info className="w-4 h-4 shrink-0 mt-0.5 text-muted" />
                  )}
                  <span className="leading-relaxed">{persistenceFeedback.text}</span>
                </div>
              )}

              {/* Manual JSON Export and File Restore */}
              <div className="pt-3 border-t border-hairline space-y-2.5">
                <h4 className="text-sm font-bold text-ink">Backup file</h4>
                <p className="text-sm text-muted">
                  Save everything as one file you can keep, or bring a saved file back.
                </p>
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={isExporting}
                    loadingText="Preparing the file…"
                    leftIcon={<Download className="w-3.5 h-3.5" />}
                    onClick={handleBackupAllBanks}
                    className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                  >
                    Download a backup file
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<Upload className="w-3.5 h-3.5" />}
                    onClick={() => fileInputRef.current?.click()}
                    className="w-full sm:w-auto min-h-11 sm:min-h-0 font-sans text-sm"
                  >
                    Restore from a backup file
                  </Button>
                </div>
              </div>

              {/* Hidden file input for manual JSON restoration */}
              <input
                type="file"
                ref={fileInputRef}
                accept=".json"
                onChange={handleManualFileRestore}
                className="hidden"
              />
            </div>
          </div>
        </div>

        {/* Settings Footer Strip — honest save semantics: everything on this page saves when it
            changes; only a typed API key waits for its own "Save key" button above. The old
            footer Save (and Cancel) made model and language look saved when they were not. */}
        <div className="px-5 py-3.5 bg-panel border-t border-hairline">
          <p className="text-sm text-pencil">
            Changes on this page save as you make them. A new API key saves when you press Save key.
          </p>
        </div>
      </div>

      {/* The app had no visible route to the public pages (only a logo double-click). */}
      <nav
        aria-label="About Practice Exam"
        className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted"
      >
        <Link to="/" className="min-h-11 sm:min-h-6 inline-flex items-center hover:text-ink">
          About Practice Exam
        </Link>
        <Link
          to="/features"
          className="min-h-11 sm:min-h-6 inline-flex items-center hover:text-ink"
        >
          Features
        </Link>
        <Link to="/privacy" className="min-h-11 sm:min-h-6 inline-flex items-center hover:text-ink">
          Privacy Policy
        </Link>
        <Link to="/terms" className="min-h-11 sm:min-h-6 inline-flex items-center hover:text-ink">
          Terms
        </Link>
      </nav>

      <ConfirmModal
        open={Boolean(archiveError)}
        title={archiveError?.title ?? 'Backup problem'}
        description={archiveError?.text}
        confirmLabel="OK"
        variant="danger"
        hideCancel
        onConfirm={() => setArchiveError(null)}
        onCancel={() => setArchiveError(null)}
      />

      <ConfirmModal
        open={clearKeyOpen}
        title="Remove your OpenRouter key?"
        description="AI features will stop working on this device until you add a key again. Your question banks are not affected."
        confirmLabel="Remove key"
        cancelLabel="Keep key"
        variant="danger"
        onConfirm={() => void handleClearKey()}
        onCancel={() => setClearKeyOpen(false)}
      />

      {/* Restore Modal Dialog — mounted only while open, so its code loads on first use. */}
      {restoreModalOpen && (
        <Suspense
          fallback={
            <ModalDialog
              open
              onClose={closeRestoreModal}
              title="Restore a backup"
              bodyClassName="p-0"
            >
              <p role="status" className="p-5 flex items-center gap-2 text-sm text-pencil">
                <Spinner className="w-4 h-4 text-magenta" />
                Loading…
              </p>
            </ModalDialog>
          }
        >
          <RestoreModal
            open={restoreModalOpen}
            onClose={closeRestoreModal}
            source={restoreSource}
            preloadedPayload={preloadedPayload}
            onSuccess={() => {
              // Re-load settings and storage estimates
              getOrCreateSettings()
                .then(setSettings)
                .catch(() => {});
            }}
          />
        </Suspense>
      )}
    </form>
  );
};
