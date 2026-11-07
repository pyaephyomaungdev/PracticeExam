import React, { useEffect, useRef, useState } from 'react';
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
import { RestoreModal } from './backup/RestoreModal';
import {
  Button,
  ConfirmModal,
  CustomSelect,
  LogoLoader,
  MIN_LOGO_LOAD_MS,
  ModelPicker,
  Spinner,
  useMinLoadingDuration
} from './ui';

/**
 * Custom Neo-Brutalist rectangular toggle switch adhering strictly to DESIGN.md:
 * - 0px sharp corners (rounded-none)
 * - 1px solid Graphite Ink border (#18181B)
 * - Scantron Optical Magenta fill when active (#BE185D)
 * - Pure sheet white rectangular thumb with ink border
 */
export const NeoSwitch: React.FC<{
  checked: boolean;
  onChange: (val: boolean) => void;
  label: string;
  disabled?: boolean;
}> = ({ checked, onChange, label, disabled = false }) => (
  <label
    className={cn(
      'flex items-center justify-between gap-3 cursor-pointer py-1 select-none',
      disabled && 'opacity-60 cursor-not-allowed'
    )}
  >
    <span className="text-xs font-sans text-ink">{label}</span>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={cn(
        'w-10 h-5 border border-ink transition-colors relative shrink-0 p-0.5 focus:outline-none focus:ring-1 focus:ring-magenta cursor-pointer',
        checked ? 'bg-magenta' : 'bg-panel'
      )}
    >
      <div
        className={cn(
          'w-3.5 h-3.5 bg-sheet border border-ink transition-transform duration-150',
          checked ? 'translate-x-5' : 'translate-x-0'
        )}
      />
    </button>
  </label>
);

export const SettingsView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const showLoading = useMinLoadingDuration(settings === null, MIN_LOGO_LOAD_MS, 'settings');
  const [newApiKeyInput, setNewApiKeyInput] = useState('');
  const [saved, setSaved] = useState(false);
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
    getOrCreateSettings().then((loaded) => {
      if (!cancelled) setSettings(loaded);
    });

    getOpenRouterKeyStatus().then((res) => {
      if (!cancelled) setKeyStatus(res.status);
    });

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
        text: 'This browser does not support storage persistence. Data is still saved in this browser.'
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
              text: 'Your banks are protected from browser eviction.'
            }
          : {
              type: 'info',
              text: 'Best-effort storage. Bookmarking this page helps the browser grant full persistence.'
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
        text: err?.message || 'Unable to request storage persistence.'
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
        setLocalFeedback('Folder write permission successfully re-authorized.');
        // Trigger background export now that permission is active
        try {
          await triggerManualBackup();
        } catch {
          // Coordinator handles logging
        }
      }
    } catch (err: any) {
      setLocalFeedback(`Re-authorization failed: ${err?.message || String(err)}`);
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
      setLocalFeedback('Backup successfully written to local folder!');
      setTimeout(() => setLocalFeedback(null), 3000);
    } catch (err: any) {
      setLocalFeedback(`Export failed: ${err?.message || String(err)}`);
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
      setDriveFeedback(`Connected to Google Drive as ${res.email}`);
    } catch (err: any) {
      setDriveSyncError(`Failed to connect Google Drive: ${err?.message || String(err)}`);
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

  // 1-Click Sync to Google Drive
  const handleDriveSyncNow = async () => {
    setIsSyncingDrive(true);
    setDriveSyncError(null);
    setDriveFeedback(null);
    try {
      const result = await triggerOneClickSync({ db });
      setDriveFeedback(`Cloud snapshot synced successfully (${result.fileId.slice(0, 10)}…)`);
      setTimeout(() => setDriveFeedback(null), 4000);
    } catch (err: any) {
      setDriveSyncError(`Cloud sync error: ${err?.message || String(err)}`);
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
        text: `Manual export failed: ${err?.message || String(err)}`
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

  if (!settings) return null;
  const field = 'w-full px-3 py-2.5 bg-sheet border border-ink text-sm';

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const typedKey = newApiKeyInput.trim();
    if (!typedKey) {
      await persistSettings(settings.encryptedOpenRouterKey);
      return;
    }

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
    await db.settings.put(updated);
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
      <Button
        variant="secondary"
        size="sm"
        leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
        onClick={onBack}
      >
        All banks
      </Button>

      <div className="bg-sheet border-2 border-ink shadow-lift">
        {/* Main Header Bar */}
        <div className="px-5 py-3.5 bg-ink text-booklet flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Lock className="w-3.5 h-3.5" />
            </span>
            <h1 className="font-serif-exam text-base sm:text-lg font-bold">
              Settings & Data Management
            </h1>
          </div>
          <div>
            {pendingWarningsCount > 0 && !dismissedWarnings ? (
              <span className="font-mono-code text-micro sm:text-xs px-2 py-0.5 border border-amber text-amber-deep bg-amber-tint font-bold">
                {pendingWarningsCount} WARNING{pendingWarningsCount > 1 ? 'S' : ''} PENDING
              </span>
            ) : isPersisted ? (
              <span className="font-mono-code text-micro sm:text-xs px-2 py-0.5 border border-emerald text-emerald bg-emerald-tint font-bold">
                SYSTEM PERSISTENT
              </span>
            ) : null}
          </div>
        </div>

        <div className="p-5 space-y-6">
          {/* Section: AI & Exam Settings */}
          <div className="space-y-4">
            <h2 className="text-sm font-bold text-ink uppercase tracking-wider font-sans border-b border-hairline pb-1">
              AI & Examination Engine
            </h2>

            <div className="space-y-3">
              <label htmlFor="key" className="block text-sm font-bold">
                OpenRouter API key (optional)
              </label>

              {settings.encryptedOpenRouterKey && (
                <>
                  <div className="p-3.5 bg-sheet border border-ink flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ShieldCheck className="w-4 h-4 text-emerald shrink-0" />
                      <div className="min-w-0">
                        <div className="font-mono-code text-xs font-bold text-ink truncate">
                          Stored Key: {settings.encryptedOpenRouterKey.maskedPreview}
                        </div>
                        <div className="font-mono-code text-caption text-muted">
                          Encrypted in IndexedDB
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setClearKeyOpen(true)}
                      className="px-2.5 py-1 bg-crimson-tint border border-crimson shadow-tack press-tack text-crimson font-mono-code text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove
                    </button>
                  </div>
                  {keyStatus === 'unreadable' && (
                    <div className="p-3 bg-amber-tint border border-amber text-amber-deep text-xs font-bold leading-relaxed flex items-start gap-1.5">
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
                    ? 'Enter a new key to replace the stored encrypted key...'
                    : 'sk-or-v1-...'
                }
                className={field}
                aria-invalid={keyCheck?.tone === 'error'}
                aria-describedby={keyCheck ? 'key-check' : undefined}
              />
              <p className="text-xs text-muted leading-relaxed flex items-start gap-1">
                <Lock className="w-3 h-3 shrink-0 my-1" />
                Optional — leave empty to use the shared proxy. The key is checked against
                OpenRouter before it is saved, then encrypted in this browser.
              </p>

              {isCheckingKey && (
                <p className="text-xs text-pencil flex items-center gap-1.5" role="status">
                  <Spinner className="w-3 h-3" />
                  Checking this key with OpenRouter…
                </p>
              )}

              {keyCheck && !isCheckingKey && (
                <div
                  id="key-check"
                  role={keyCheck.tone === 'error' ? 'alert' : 'status'}
                  className={`p-3 border text-xs font-bold leading-relaxed flex items-start gap-1.5 ${
                    keyCheck.tone === 'success'
                      ? 'bg-emerald-tint border-emerald text-emerald'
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
              <label className="block text-sm font-bold mb-2">AI model</label>
              <ModelPicker
                value={settings.preferredModel}
                onChange={(val) => setSettings({ ...settings, preferredModel: val })}
              />
            </div>

            <div>
              <label htmlFor="lang" className="block text-sm font-bold mb-2">
                Question language
              </label>
              <CustomSelect
                id="lang"
                value={settings.defaultOutputLanguage}
                onChange={(val) =>
                  setSettings({
                    ...settings,
                    defaultOutputLanguage: val as OutputLanguage
                  })
                }
                options={[
                  {
                    value: 'bilingual',
                    label: 'English questions, Myanmar explanations',
                    badge: 'BILINGUAL'
                  },
                  { value: 'en', label: 'English' },
                  { value: 'my', label: 'Myanmar (မြန်မာဘာသာ)' }
                ]}
              />
            </div>
          </div>

          {/* Section: Backup & Synchronization Hub */}
          <div className="pt-4 border-t-2 border-ink space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-ink uppercase tracking-wider font-sans">
                Automatic Backup & Disaster Recovery Hub
              </h2>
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
                  <span className="font-mono-code text-micro font-bold text-magenta block">
                    RECOMMENDED FIRST STEP
                  </span>
                  <p className="text-xs text-ink leading-relaxed">
                    {hasAnyBackupConfigured
                      ? 'A backup destination is configured — everything below is your recovery toolkit.'
                      : 'One action protects your banks: pick a backup folder. Everything else on this page is optional.'}
                  </p>
                </div>
              </div>
              {!hasAnyBackupConfigured &&
                (fsaSupported ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleSelectFolder}
                    loading={isSelectingFolder}
                    className="shrink-0"
                  >
                    Pick a Backup Folder
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleConnectDrive}
                    loading={isConnectingDrive}
                    className="shrink-0"
                  >
                    Connect Google Drive
                  </Button>
                ))}
            </div>

            {/* Auto-Backup Engine Status (live coordinator telemetry) */}
            <div className="px-3 py-2.5 bg-booklet border border-hairline flex flex-wrap items-center justify-between gap-2">
              {telemetry && telemetry.exportCount > 0 ? (
                <>
                  <div className="flex items-center gap-2 min-w-0">
                    <RefreshCw className="w-3.5 h-3.5 text-muted shrink-0" aria-hidden="true" />
                    <span className="font-mono-code text-caption text-muted truncate">
                      Auto-backup engine:{' '}
                      {telemetry.lastExportTimestamp
                        ? `last export ${new Date(telemetry.lastExportTimestamp).toLocaleString()}`
                        : 'no export yet'}
                      {telemetry.exportCount > 0 ? ` • ${telemetry.exportCount} total` : ''}
                      {telemetry.isDirty ? ' • changes pending' : ''}
                    </span>
                  </div>
                  <span
                    className={cn(
                      'font-mono-code text-micro px-2 py-0.5 border font-bold shrink-0',
                      telemetry.lastExportStatus === 'success'
                        ? 'border-emerald text-emerald bg-emerald-tint'
                        : telemetry.lastExportStatus === 'error'
                          ? 'border-crimson text-crimson bg-crimson-tint'
                          : telemetry.lastExportStatus === 'permission_required'
                            ? 'border-amber text-amber-deep bg-amber-tint'
                            : 'border-hairline text-muted bg-panel'
                    )}
                  >
                    {telemetry.lastExportStatus === 'permission_required'
                      ? 'PERMISSION REQUIRED'
                      : telemetry.lastExportStatus.toUpperCase()}
                  </span>
                </>
              ) : (
                <>
                  {/* Explicit empty state: the strip previously rendered nothing before the
                      first export, so a new user never saw it reassure them. */}
                  <div className="flex items-center gap-2 min-w-0">
                    <RefreshCw className="w-3.5 h-3.5 text-muted shrink-0" aria-hidden="true" />
                    <span className="font-mono-code text-caption text-muted truncate">
                      No backups yet — configure a destination above to arm the auto-backup engine.
                    </span>
                  </div>
                  <span className="font-mono-code text-micro px-2 py-0.5 border border-hairline text-muted bg-panel font-bold shrink-0">
                    STANDBY
                  </span>
                </>
              )}
            </div>
            {telemetry?.lastExportStatus === 'error' && telemetry.lastError && (
              <p className="font-mono-code text-caption text-crimson px-1">
                Last error: {telemetry.lastError}
              </p>
            )}

            {/* Amber Attention Band (Cache Loss Prevention) */}
            <div className="p-3.5 bg-amber-tint border border-amber text-amber-deep flex items-start gap-2.5 text-xs">
              <AlertTriangle className="w-4 h-4 text-amber shrink-0 mt-0.5" />
              <div className="space-y-1">
                <span className="font-bold font-sans block">Browser Storage Warning</span>
                <p className="leading-relaxed">
                  PracticeExam stores question banks and exam sessions inside browser IndexedDB.
                  Clearing browser cookies or cache will erase all study data. Configure automated
                  local folder exports or Google Drive sync below to ensure zero data loss.
                </p>
              </div>
            </div>

            {/* Error / Warning Notice Banners (Screen 2 Parity) */}
            {!dismissedWarnings && (
              <>
                {isFolderPermissionNeeded && (
                  <div className="p-3.5 bg-amber-tint border border-amber text-amber-deep flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold block">Folder Permission Required</span>
                        <span>
                          The browser session was reopened. Operating system security requires user
                          gesture re-authorization to write backups to{' '}
                          <code className="font-mono-code font-bold">
                            {dirConfig?.folderName || 'configured folder'}
                          </code>
                          .
                        </span>
                      </div>
                    </div>
                    <Button
                      variant="warning"
                      size="xs"
                      onClick={handleReauthorizeFolder}
                      className="shrink-0"
                    >
                      Re-authorize Folder Access
                    </Button>
                  </div>
                )}

                {isDriveSessionExpired && (
                  <div className="p-3.5 bg-amber-tint border border-amber text-amber-deep flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold block">Google Drive Session Expired</span>
                        <span>
                          The OAuth access token has expired and refresh failed. Please reconnect
                          your Google Drive account to re-enable cloud backup.
                        </span>
                      </div>
                    </div>
                    <Button
                      variant="warning"
                      size="xs"
                      onClick={handleConnectDrive}
                      loading={isConnectingDrive}
                      className="shrink-0"
                    >
                      Reconnect Google Drive
                    </Button>
                  </div>
                )}

                {isOfflineError && (
                  <div className="p-3.5 bg-crimson-tint border border-crimson text-crimson-deep flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                    <div className="flex items-start gap-2">
                      <WifiOff className="w-4 h-4 text-crimson shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold block">Network Sync Error</span>
                        <span>{driveSyncError}</span>
                      </div>
                    </div>
                    <Button
                      variant="danger"
                      size="xs"
                      onClick={handleDriveSyncNow}
                      loading={isSyncingDrive}
                      className="shrink-0"
                    >
                      Retry Connection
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
                  className="font-mono-code text-caption text-muted underline underline-offset-2 hover:text-ink cursor-pointer"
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
                  <h3 className="font-serif-exam text-sm font-bold text-ink">
                    Local Folder Auto-Export
                  </h3>
                </div>
                <div>
                  {!fsaSupported ? (
                    <span className="font-mono-code text-micro px-2 py-0.5 border border-hairline text-muted bg-panel font-bold">
                      UNSUPPORTED
                    </span>
                  ) : !dirConfig ? (
                    <span className="font-mono-code text-micro px-2 py-0.5 border border-hairline text-muted bg-panel font-bold">
                      NOT CONFIGURED
                    </span>
                  ) : dirPermission === 'granted' ? (
                    <span className="font-mono-code text-micro px-2 py-0.5 border border-emerald text-emerald bg-emerald-tint font-bold">
                      ✓ ACTIVE
                    </span>
                  ) : (
                    <span className="font-mono-code text-micro px-2 py-0.5 border border-amber text-amber-deep bg-amber-tint font-bold">
                      PERMISSION REQUIRED
                    </span>
                  )}
                </div>
              </div>

              <p className="text-xs text-muted leading-relaxed">
                Automatically saves atomic timestamped JSON backups directly to your operating
                system via File System Access API.
              </p>

              {/* Directory Path Box */}
              {fsaSupported ? (
                <div className="p-2.5 bg-booklet border border-hairline flex flex-wrap items-center justify-between gap-3 text-xs font-mono-code">
                  <div className="flex items-center gap-2 min-w-0">
                    <Folder className="w-3.5 h-3.5 text-muted shrink-0" />
                    <span className="truncate text-ink font-bold">
                      {dirConfig ? dirConfig.folderName : 'No folder selected'}
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    size="xs"
                    onClick={handleSelectFolder}
                    loading={isSelectingFolder}
                  >
                    {dirConfig ? 'Change Folder' : 'Select Backup Folder'}
                  </Button>
                </div>
              ) : (
                <div className="p-2.5 bg-panel border border-hairline text-xs font-mono-code text-muted">
                  The File System Access API requires Chromium (Chrome, Edge, Brave). Use Google
                  Drive Cloud Sync or manual archives below.
                </div>
              )}

              {/* Permission re-authorization prompt inside card */}
              {dirConfig && dirPermission === 'prompt' && (
                <div className="p-2.5 bg-amber-tint border border-amber flex items-center justify-between gap-2 text-xs">
                  <span className="text-amber-deep">
                    Write permission paused: click to re-authorize for this session.
                  </span>
                  <Button variant="warning" size="xs" onClick={handleReauthorizeFolder}>
                    Re-authorize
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
                <span className="font-mono-code text-caption text-muted">
                  {dirConfig?.lastExportTimestamp
                    ? `Last exported: ${new Date(dirConfig.lastExportTimestamp).toLocaleTimeString(
                        [],
                        {
                          hour: '2-digit',
                          minute: '2-digit'
                        }
                      )} • practice-exam-backup-latest.json`
                    : 'Last exported: Never'}
                </span>
                {dirConfig && (
                  <Button
                    variant="dark"
                    size="xs"
                    onClick={handleManualLocalExport}
                    loading={isExportingToFolder}
                    leftIcon={<Download className="w-3 h-3" />}
                  >
                    Export to Folder Now
                  </Button>
                )}
              </div>

              {localFeedback && (
                <p className="text-xs font-mono-code text-emerald">{localFeedback}</p>
              )}
            </div>

            {/* Module 2: Google Drive 1-Click Cloud Sync */}
            <div className="p-4 bg-sheet border border-ink space-y-3 shadow-press">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Cloud className="w-4 h-4 text-ink" />
                  <h3 className="font-serif-exam text-sm font-bold text-ink">
                    Google Drive 1-Click Cloud Backup
                  </h3>
                </div>
                <div>
                  {!driveAuth?.connected ? (
                    <span className="font-mono-code text-micro px-2 py-0.5 border border-hairline text-muted bg-panel font-bold">
                      DISCONNECTED
                    </span>
                  ) : isDriveSessionExpired ? (
                    <span className="font-mono-code text-micro px-2 py-0.5 border border-amber text-amber-deep bg-amber-tint font-bold">
                      SESSION EXPIRED
                    </span>
                  ) : driveSyncError ? (
                    <span className="font-mono-code text-micro px-2 py-0.5 border border-crimson text-crimson bg-crimson-tint font-bold">
                      SYNC ERROR / OFFLINE
                    </span>
                  ) : (
                    <span className="font-mono-code text-micro px-2 py-0.5 border border-emerald text-emerald bg-emerald-tint font-bold">
                      ✓ CONNECTED
                    </span>
                  )}
                </div>
              </div>

              <p className="text-xs text-muted leading-relaxed">
                Saves JSON backups to a private app folder in your own Google Drive, straight from
                this browser. The file is not encrypted by the app.
              </p>

              {/* Account Connection Box */}
              {driveAuth?.connected ? (
                <div className="p-2.5 bg-booklet border border-hairline flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-6 h-6 border border-ink bg-white flex items-center justify-center font-bold text-xs font-mono-code shrink-0">
                      G
                    </div>
                    <div className="min-w-0">
                      <span className="font-bold text-ink block truncate">
                        {driveAuth.userEmail || 'Connected Google Account'}
                      </span>
                      <span className="font-mono-code text-caption text-muted">
                        Scope: Google Drive AppData (Private)
                      </span>
                    </div>
                  </div>
                  <Button variant="secondary" size="xs" onClick={handleDisconnectDrive}>
                    Disconnect
                  </Button>
                </div>
              ) : (
                <div className="flex justify-start">
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={handleConnectDrive}
                    loading={isConnectingDrive}
                    leftIcon={<Cloud className="w-3.5 h-3.5" />}
                  >
                    Connect Google Drive
                  </Button>
                </div>
              )}

              {/* Action Buttons & Cloud Auto-Sync Toggle */}
              {driveAuth?.connected && (
                <>
                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <Button
                      variant="primary"
                      size="sm"
                      onClick={handleDriveSyncNow}
                      loading={isSyncingDrive}
                      leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                    >
                      1-Click Sync Now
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
                    >
                      Restore from Drive
                    </Button>
                  </div>

                  <div className="pt-2 border-t border-hairline">
                    <NeoSwitch
                      checked={cloudAutoSync}
                      onChange={handleToggleCloudAutoSync}
                      label="Sync to Google Drive automatically after changes"
                    />
                    <p className="mt-1 text-caption text-muted leading-snug">
                      Runs while your Google sign-in is fresh (about an hour after you connect or
                      press Sync now), at most every 10 minutes. After that, press Sync now once.
                    </p>
                  </div>
                </>
              )}

              {/* Telemetry line */}
              <div className="pt-2 border-t border-hairline font-mono-code text-caption text-muted">
                {driveAuth?.connected
                  ? 'Cloud snapshots stored securely in private appDataFolder.'
                  : 'Connect Google Drive to enable automated cloud disaster recovery.'}
              </div>

              {driveFeedback && (
                <p className="text-xs font-mono-code text-emerald">{driveFeedback}</p>
              )}
            </div>

            {/* Module 3: Storage Persistence & Manual Archive */}
            <div className="p-4 bg-sheet border border-ink space-y-3 shadow-press">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-ink" />
                  <h3 className="font-serif-exam text-sm font-bold text-ink">
                    IndexedDB Storage & Manual Archive
                  </h3>
                </div>
                <div>
                  {isPersisted ? (
                    <span className="font-mono-code text-micro px-2 py-0.5 border border-emerald text-emerald bg-emerald-tint font-bold">
                      PERSISTED
                    </span>
                  ) : (
                    <span className="font-mono-code text-micro px-2 py-0.5 border border-amber text-amber-deep bg-amber-tint font-bold">
                      BEST EFFORT
                    </span>
                  )}
                </div>
              </div>

              {storageEstimate && (
                <div className="text-xs font-mono-code text-muted">
                  Current browser storage estimate: <strong>{storageEstimate.usageMb} MB</strong>{' '}
                  used of ~{storageEstimate.quotaGb} GB available quota.
                </div>
              )}

              {!isPersisted && (
                <Button
                  variant="secondary"
                  size="xs"
                  onClick={handleRequestPersistence}
                  loading={isRequestingPersistence}
                >
                  Protect Storage from Eviction
                </Button>
              )}

              {persistenceFeedback && (
                <div
                  className={`p-2.5 border text-xs flex items-start gap-2 ${
                    persistenceFeedback.type === 'success'
                      ? 'bg-emerald-tint border-emerald text-emerald'
                      : persistenceFeedback.type === 'error'
                        ? 'bg-crimson-tint border-crimson text-crimson-deep'
                        : 'bg-booklet border-muted text-ink-raised'
                  }`}
                >
                  {persistenceFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald" />
                  ) : persistenceFeedback.type === 'error' ? (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-crimson" />
                  ) : (
                    <Info className="w-4 h-4 shrink-0 mt-0.5 text-muted" />
                  )}
                  <span className="leading-relaxed">{persistenceFeedback.text}</span>
                </div>
              )}

              {/* Manual JSON Export and File Restore */}
              <div className="pt-2 border-t border-hairline flex flex-wrap items-center justify-between gap-2.5">
                <span className="font-mono-code text-xs text-muted">Manual Archive</span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="dark"
                    size="sm"
                    loading={isExporting}
                    loadingText="Exporting..."
                    leftIcon={<Download className="w-3.5 h-3.5" />}
                    onClick={handleBackupAllBanks}
                  >
                    Download Manual JSON Backup File
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<Upload className="w-3.5 h-3.5" />}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Restore from Backup File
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

        {/* Settings Footer Strip */}
        <div className="px-5 py-3.5 bg-panel border-t border-hairline flex flex-wrap items-center justify-between gap-3">
          {/* Honest save semantics: the backup switches apply on tap, but the key, model and
              language only persist on Save ("Auto-save active" suggested otherwise). */}
          <div className="font-mono-code text-caption text-muted">
            Key, model and language changes apply when you press Save.
          </div>
          <div className="flex items-center gap-2.5 ml-auto">
            {saved && (
              <span className="font-mono-code text-xs text-emerald font-bold inline-flex items-center gap-1.5 mr-2">
                <CheckCircle2 className="w-4 h-4" />
                Saved
              </span>
            )}
            <Button variant="secondary" onClick={onBack} className="hover:bg-booklet">
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              className="px-5"
              loading={isCheckingKey}
              loadingText="Checking key…"
            >
              Save Settings
            </Button>
          </div>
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

      {/* Restore Modal Dialog */}
      <RestoreModal
        open={restoreModalOpen}
        onClose={() => {
          setRestoreModalOpen(false);
          setPreloadedPayload(null);
        }}
        source={restoreSource}
        preloadedPayload={preloadedPayload}
        onSuccess={() => {
          // Re-load settings and storage estimates
          getOrCreateSettings().then(setSettings);
        }}
      />
    </form>
  );
};
