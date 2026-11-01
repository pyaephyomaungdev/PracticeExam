import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  HardDrive,
  Info,
  Lock,
  ShieldCheck,
  Trash2
} from 'lucide-react';
import {
  db,
  getOpenRouterKeyStatus,
  getOrCreateSettings,
  type AppSettings,
  type OutputLanguage
} from '../db/database';
import {
  Button,
  CustomSelect,
  LogoLoader,
  MIN_LOGO_LOAD_MS,
  ModelPicker,
  useMinLoadingDuration
} from './ui';

export const SettingsView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const showLoading = useMinLoadingDuration(
    settings === null,
    MIN_LOGO_LOAD_MS,
    'settings'
  );
  const [newApiKeyInput, setNewApiKeyInput] = useState('');
  const [saved, setSaved] = useState(false);
  /**
   * Whether the stored key is actually decryptable on this device. The non-extractable master
   * CryptoKey can be lost while the settings record survives, leaving a saved key that no AI
   * feature can use — surface that instead of the misleading "Stored Key: sk-or-v1-…" preview.
   */
  const [keyStatus, setKeyStatus] = useState<'none' | 'ok' | 'unreadable'>('none');
  const [isPersisted, setIsPersisted] = useState<boolean | null>(null);
  const [isRequestingPersistence, setIsRequestingPersistence] = useState(false);
  const [persistenceFeedback, setPersistenceFeedback] = useState<{
    type: 'success' | 'info' | 'error';
    title: string;
    description: string;
  } | null>(null);
  const [storageEstimate, setStorageEstimate] = useState<{
    usageMb: number;
    quotaGb: number;
  } | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  useEffect(() => {
    getOrCreateSettings().then(setSettings);
    // Key decryptability, re-derived whenever the settings object is replaced (initial load,
    // save, clear) so the unreadable-key warning never outlives a re-entered key.
    let cancelled = false;
    getOpenRouterKeyStatus().then((res) => {
      if (!cancelled) setKeyStatus(res.status);
    });
    if (typeof navigator !== 'undefined' && navigator.storage) {
      if (navigator.storage.persisted) {
        navigator.storage.persisted().then(setIsPersisted).catch(() => { });
      }
      if (navigator.storage.estimate) {
        navigator.storage.estimate().then((est) => {
          if (est.usage !== undefined && est.quota !== undefined) {
            setStorageEstimate({
              usageMb: Number((est.usage / (1024 * 1024)).toFixed(1)),
              quotaGb: Number((est.quota / (1024 * 1024 * 1024)).toFixed(1))
            });
          }
        }).catch(() => { });
      }
    }
    return () => {
      cancelled = true;
    };
    // Re-run on settings identity change even though the body reads the DB directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  const handleRequestPersistence = async () => {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
      setPersistenceFeedback({
        type: 'info',
        title: 'Browser Not Supported',
        description:
          'Your browser does not support the Storage Persistence API. Data is safely stored in standard offline IndexedDB.'
      });
      return;
    }
    setIsRequestingPersistence(true);
    setPersistenceFeedback(null);
    try {
      const granted = await navigator.storage.persist();
      setIsPersisted(granted);
      if (granted) {
        setPersistenceFeedback({
          type: 'success',
          title: 'Persistent Storage Granted!',
          description:
            'Browser eviction protection is now active. Your question banks and exam history will not be cleared by the browser or operating system.'
        });
      } else {
        setPersistenceFeedback({
          type: 'info',
          title: 'Standard Best-Effort Storage Active',
          description:
            'Your browser is in standard Best-Effort storage mode. All questions are safely stored in IndexedDB. (Tip: Bookmarking this page in Chrome or Safari allows the browser to automatically grant full persistence).'
        });
      }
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
        title: 'Storage Check Error',
        description: err?.message || 'Unable to request storage persistence.'
      });
    } finally {
      setIsRequestingPersistence(false);
    }
  };

  const handleBackupAllBanks = async () => {
    setIsExporting(true);
    try {
      const [banks, questions] = await Promise.all([
        db.questionBanks.toArray(),
        db.questions.toArray()
      ]);
      const bundle = {
        version: 1,
        exportedAt: Date.now(),
        banks: banks.map((b) => ({
          bank: b,
          questions: questions.filter((q) => q.bankId === b.id)
        }))
      };
      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `practice-exam-all-banks-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setIsExporting(false);
    }
  };

  if (!settings) return null;
  const field = 'w-full px-3 py-2.5 bg-white border border-[#18181B]';

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    let nextEncryptedKey = settings.encryptedOpenRouterKey;
    if (newApiKeyInput.trim()) {
      nextEncryptedKey = await (
        await import('../lib/secretVault')
      ).encryptOpenRouterKey(newApiKeyInput.trim());
    }
    const updated: AppSettings = {
      ...settings,
      encryptedOpenRouterKey: nextEncryptedKey
    };
    await db.settings.put(updated);
    setSettings(updated);
    setNewApiKeyInput('');
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  const handleClearKey = async () => {
    const updated: AppSettings = {
      ...settings,
      encryptedOpenRouterKey: null
    };
    await db.settings.put(updated);
    setSettings(updated);
    setNewApiKeyInput('');
  };

  if (showLoading || !settings) {
    return <LogoLoader label="Loading settings" />;
  }

  return (
    <form onSubmit={save} className="max-w-2xl mx-auto space-y-5">
      <Button
        variant="secondary"
        size="sm"
        leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
        onClick={onBack}
      >
        Back
      </Button>

      <div className="bg-white border-2 border-[#18181B] shadow-[4px_4px_0px_#18181B]">
        <div className="px-5 py-3.5 bg-[#18181B] text-[#F4F4F6] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="w-6 h-6 bg-[#BE185D] text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <Lock className="w-3.5 h-3.5" />
            </span>
            <h1 className="font-serif-exam text-base sm:text-lg font-bold">Settings</h1>
          </div>
        </div>

        <div className="p-5 space-y-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="key" className="block text-sm font-bold">
                OpenRouter API key (optional)
              </label>
            </div>

            {settings.encryptedOpenRouterKey && (
              <>
                <div className="p-3.5 bg-white border border-[#18181B] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ShieldCheck className="w-4 h-4 text-[#15803D] shrink-0" />
                    <div className="min-w-0">
                      <div className="font-mono-code text-xs font-bold text-[#18181B] truncate">
                        Stored Key: {settings.encryptedOpenRouterKey.maskedPreview}
                      </div>
                      <div className="font-mono-code text-[10px] text-[#52525B]">
                        Encrypted in IndexedDB
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleClearKey}
                    className="px-2.5 py-1 bg-[#FEF2F2] border border-[#B91C1C] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] text-[#B91C1C] font-mono-code text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-all"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
                {keyStatus === 'unreadable' && (
                  <div className="p-3 bg-[#FFFBEB] border border-[#B45309] text-[#B45309] text-xs font-bold leading-relaxed flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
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
              onChange={(e) => setNewApiKeyInput(e.target.value)}
              placeholder={
                settings.encryptedOpenRouterKey
                  ? 'Enter a new key to replace the stored encrypted key...'
                  : 'sk-or-v1-...'
              }
              className={field}
            />
            <p className="text-xs text-[#52525B] leading-relaxed flex items-start gap-1">
              <Lock className="w-3 h-3 shrink-0 my-1" />
              Protected with a non-extractable 256-bit WebCrypto (`AES-GCM`) key before saving to IndexedDB—plaintext is never stored on disk. Leave empty to use the shared proxy.
            </p>
          </div>

          <div>
            <label className="block text-sm font-bold mb-2">
              Default OpenRouter AI model
            </label>
            <ModelPicker
              value={settings.preferredModel}
              onChange={(val) => setSettings({ ...settings, preferredModel: val })}
            />
            <p className="text-xs text-[#52525B] mt-2">
              Search across 450+ OpenRouter models, pick a Free ($0.00) model, or type any custom OpenRouter model ID.
            </p>
          </div>

          <div>
            <label className="block text-sm font-bold mb-2">
              Default language for questions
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

          {/* Storage Persistence & Full Backup Section */}
          <div className="pt-4 border-t border-[#D4D4D8] space-y-4">
            <div>
              <h2 className="text-sm font-bold text-[#18181B] mb-1">
                Data Backup & Offline Storage
              </h2>
              <p className="text-xs text-[#52525B]">
                All questions, formulas, and history are stored 100% offline in your browser's IndexedDB.
              </p>
            </div>

            <div className="p-4 bg-white border border-[#18181B] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-code text-xs font-bold text-[#18181B]">
                  Storage Persistence:
                </span>
                {isPersisted ? (
                  <span className="font-mono-code text-xs text-[#15803D] font-bold inline-flex items-center gap-1.5 px-2 py-0.5 bg-[#F0FDF4] border border-[#15803D]">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#15803D]" />
                    PERSISTENT (Protected)
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isRequestingPersistence}
                    onClick={handleRequestPersistence}
                    className="px-2.5 py-1 bg-[#F4F4F6] hover:bg-[#E4E4E7] disabled:opacity-50 border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 transition-all"
                  >
                    {isRequestingPersistence ? (
                      <>
                        <span className="inline-block w-3 h-3 border-2 border-t-transparent border-[#18181B] rounded-full animate-spin" />
                        Checking browser...
                      </>
                    ) : (
                      'Request Persistent Storage'
                    )}
                  </button>
                )}
              </div>

              {storageEstimate && (
                <div className="flex items-start gap-1.5 text-[11px] font-mono-code text-[#52525B]">
                  <HardDrive className="w-3.5 h-3.5 text-[#71717A]" />
                  <span>
                    Storage Usage: <strong>{storageEstimate.usageMb} MB</strong> used of ~{storageEstimate.quotaGb} GB available
                  </span>
                </div>
              )}

              {persistenceFeedback && (
                <div
                  className={`p-2.5 border text-xs flex items-start gap-2 ${persistenceFeedback.type === 'success'
                    ? 'bg-[#F0FDF4] border-[#15803D] text-[#15803D]'
                    : persistenceFeedback.type === 'error'
                      ? 'bg-[#FEF2F2] border-[#DC2626] text-[#991B1B]'
                      : 'bg-[#F4F4F6] border-[#71717A] text-[#27272A]'
                    }`}
                >
                  {persistenceFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#15803D]" />
                  ) : persistenceFeedback.type === 'error' ? (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
                  ) : (
                    <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#71717A]" />
                  )}
                  <div className="space-y-0.5">
                    <span className="font-bold">{persistenceFeedback.title}</span>
                    <p className="text-xs leading-relaxed opacity-90">
                      {persistenceFeedback.description}
                    </p>
                  </div>
                </div>
              )}

              <p className="text-xs text-[#52525B]">
                Persistent storage protects your question banks from being evicted by the operating system when device disk space runs low.
              </p>

              <div className="pt-2 border-t border-[#D4D4D8] flex items-center justify-between">
                <span className="font-mono-code text-xs text-[#52525B]">
                  Full Archive
                </span>
                <Button
                  variant="dark"
                  size="sm"
                  loading={isExporting}
                  loadingText="Exporting..."
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                  onClick={handleBackupAllBanks}
                  className="px-3.5 py-1.5 hover:bg-[#3F3F46] text-white"
                >
                  Back up all banks
                </Button>
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-[#E4E4E7] border-t border-[#D4D4D8] flex flex-wrap items-center justify-between gap-3">
          <div>
            {saved && (
              <span className="font-mono-code text-xs text-[#15803D] font-bold inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                Saved
              </span>
            )}
          </div>
          <div className="flex items-center gap-2.5 ml-auto">
            <Button
              variant="secondary"
              onClick={onBack}
              className="hover:bg-[#F4F4F6]"
            >
              Cancel
            </Button>
            <Button type="submit" variant="primary" className="px-5">
              Save
            </Button>
          </div>
        </div>
      </div>
    </form>
  );
};
