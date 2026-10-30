import React, { useEffect, useState } from 'react';
import { ArrowLeft, Lock, ShieldCheck, Trash2 } from 'lucide-react';
import {
  db,
  getOrCreateSettings,
  type AppSettings,
  type OutputLanguage
} from '../db/database';
import { encryptOpenRouterKey } from '../lib/secretVault';
import { CustomSelect } from './ui/CustomSelect';
import { ModelPicker } from './ui/ModelPicker';

export const SettingsView: React.FC<{ onBack: () => void }> = ({ onBack }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [newApiKeyInput, setNewApiKeyInput] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getOrCreateSettings().then(setSettings);
  }, []);

  if (!settings) return null;
  const field = 'w-full px-3 py-2.5 bg-white border border-[#18181B]';

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    let nextEncryptedKey = settings.encryptedOpenRouterKey;
    if (newApiKeyInput.trim()) {
      nextEncryptedKey = await encryptOpenRouterKey(newApiKeyInput.trim());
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

  return (
    <form onSubmit={save} className="max-w-lg mx-auto space-y-6 sm:space-y-8">
      <button
        type="button"
        onClick={onBack}
        className="text-sm text-[#3F3F46] hover:text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" /> Back
      </button>
      <h1 className="font-serif-exam text-xl sm:text-2xl font-bold">Settings</h1>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="key" className="block text-sm font-bold">
            OpenRouter API key (optional)
          </label>
          <span className="font-mono-code text-[10px] px-2 py-0.5 bg-[#F0FDF4] border border-[#15803D] text-[#15803D] font-bold inline-flex items-center gap-1">
            <Lock className="w-3 h-3" />
            ENCRYPTED
          </span>
        </div>

        {settings.encryptedOpenRouterKey && (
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
              className="px-2.5 py-1 bg-[#FEF2F2] border border-[#B91C1C] text-[#B91C1C] font-mono-code text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Remove
            </button>
          </div>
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
        <p className="text-xs text-[#52525B] leading-relaxed">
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

      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          className="w-full sm:w-auto px-5 py-2.5 bg-[#BE185D] hover:bg-[#9D174D] text-white font-bold cursor-pointer"
        >
          Save
        </button>
        {saved && (
          <span className="text-sm text-[#15803D] font-bold">Saved</span>
        )}
      </div>
    </form>
  );
};
