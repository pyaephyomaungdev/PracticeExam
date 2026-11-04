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
import { describeKeyCheck, verifyOpenRouterKey } from '../lib/apiKeyCheck';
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

export const SettingsView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const showLoading = useMinLoadingDuration(settings === null, MIN_LOGO_LOAD_MS, 'settings');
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
    text: string;
  } | null>(null);
  const [storageEstimate, setStorageEstimate] = useState<{
    usageMb: number;
    quotaGb: number;
  } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [clearKeyOpen, setClearKeyOpen] = useState(false);
  /**
   * Result of the last key check.
   *
   * Three tones because there are three real outcomes: the key works, it is definitely wrong, or
   * it could not be checked (offline). Collapsing the third into either of the others would either
   * block a good key or hide a bad one.
   */
  const [keyCheck, setKeyCheck] = useState<{
    tone: 'success' | 'error' | 'warning';
    text: string;
  } | null>(null);
  const [isCheckingKey, setIsCheckingKey] = useState(false);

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
        navigator.storage
          .persisted()
          .then(setIsPersisted)
          .catch(() => {});
      }
      if (navigator.storage.estimate) {
        navigator.storage
          .estimate()
          .then((est) => {
            if (est.usage !== undefined && est.quota !== undefined) {
              setStorageEstimate({
                usageMb: Number((est.usage / (1024 * 1024)).toFixed(1)),
                quotaGb: Number((est.quota / (1024 * 1024 * 1024)).toFixed(1))
              });
            }
          })
          .catch(() => {});
      }
    }
    return () => {
      cancelled = true;
    };
    // Re-run on settings identity change even though the body reads the DB directly.
  }, [settings]);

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
  const field = 'w-full px-3 py-2.5 bg-sheet border border-ink';

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const typedKey = newApiKeyInput.trim();
    if (!typedKey) {
      await persistSettings(settings.encryptedOpenRouterKey);
      return;
    }

    /**
     * Check the key before storing it.
     *
     * Accepting any string is what made "I added a key" and "the app works" two unrelated facts:
     * a typo was encrypted, badged as saved, and every AI call failed much later with a provider
     * error. Only a key OpenRouter accepts is worth keeping. An `unverified` result (offline,
     * rate-limited) still saves — refusing to would block a working key on a flaky network.
     */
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

  /** Writes the settings record and clears the input, shared by every save path. */
  const persistSettings = async (nextEncryptedKey: AppSettings['encryptedOpenRouterKey']) => {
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
    setClearKeyOpen(false);
    const updated: AppSettings = {
      ...settings,
      encryptedOpenRouterKey: null
    };
    await db.settings.put(updated);
    setSettings(updated);
    setNewApiKeyInput('');
    // The verdict described the removed key; keeping it would claim a working key is stored.
    setKeyCheck(null);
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

      <div className="bg-sheet border-2 border-ink shadow-lift">
        <div className="px-5 py-3.5 bg-ink text-booklet flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span
              className="w-6 h-6 bg-magenta text-sheet flex items-center justify-center shrink-0"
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
                  <div className="p-3 bg-amber-tint border border-amber text-amber text-xs font-bold leading-relaxed flex items-start gap-1.5">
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
              onChange={(e) => {
                setNewApiKeyInput(e.target.value);
                // A previous verdict belongs to the previous string.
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
              Optional — leave empty to use the shared proxy. The key is checked against OpenRouter
              before it is saved, then encrypted in this browser.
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
                      ? 'bg-amber-tint border-amber text-amber'
                      : 'bg-crimson-tint border-crimson text-crimson'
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

          {/* Storage Persistence & Full Backup Section */}
          <div className="pt-4 border-t border-hairline space-y-4">
            <div>
              <h2 className="text-sm font-bold text-ink mb-1">Data</h2>
            </div>

            <div className="p-4 bg-sheet border border-ink space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-code text-xs font-bold text-ink">
                  Storage Persistence:
                </span>
                {isPersisted ? (
                  <span className="font-mono-code text-xs text-emerald font-bold inline-flex items-center gap-1.5 px-2 py-0.5 bg-emerald-tint border border-emerald">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald" />
                    PERSISTENT
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isRequestingPersistence}
                    onClick={handleRequestPersistence}
                    className="px-2.5 py-1 bg-booklet hover:bg-panel disabled:opacity-50 border border-ink shadow-tack press-tack font-mono-code text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
                  >
                    {isRequestingPersistence ? (
                      <>
                        <Spinner className="w-3 h-3 text-ink" />
                        Checking browser...
                      </>
                    ) : (
                      'Enable persistence'
                    )}
                  </button>
                )}
              </div>

              {storageEstimate && (
                <div className="flex items-start gap-1.5 text-xs font-mono-code text-muted">
                  <HardDrive className="w-3.5 h-3.5 text-muted" />
                  <span>
                    <strong>{storageEstimate.usageMb} MB</strong> used of ~{storageEstimate.quotaGb}{' '}
                    GB
                  </span>
                </div>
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

              <div className="pt-2 border-t border-hairline flex items-center justify-between">
                <span className="font-mono-code text-xs text-muted">Full Archive</span>
                <Button
                  variant="dark"
                  size="sm"
                  loading={isExporting}
                  loadingText="Exporting..."
                  leftIcon={<Download className="w-3.5 h-3.5" />}
                  onClick={handleBackupAllBanks}
                  className="px-3.5 py-1.5 hover:bg-pencil text-sheet"
                >
                  Back up all banks
                </Button>
              </div>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-panel border-t border-hairline flex flex-wrap items-center justify-between gap-3">
          <div>
            {saved && (
              <span className="font-mono-code text-xs text-emerald font-bold inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                Saved
              </span>
            )}
          </div>
          <div className="flex items-center gap-2.5 ml-auto">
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
              Save
            </Button>
          </div>
        </div>
      </div>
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
    </form>
  );
};
