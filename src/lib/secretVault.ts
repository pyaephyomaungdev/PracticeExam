import { db, type EncryptedApiKeyEnvelope } from '../db/database';

const MASTER_KEY_ID = 'openrouter-master-aes-256-gcm';

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 12) {
    return `${trimmed.slice(0, 3)}••••••${trimmed.slice(-2)}`;
  }
  return `${trimmed.slice(0, 9)}••••••••••••${trimmed.slice(-4)}`;
}

async function getOrCreateNonExtractableMasterKey(): Promise<CryptoKey> {
  const existing = await db.cryptoKeys.get(MASTER_KEY_ID);
  if (existing?.key) {
    return existing.key;
  }

  // Generate a 256-bit AES-GCM CryptoKey with extractable = false
  // Browser WebCrypto prevents raw key bytes from ever being exported or read in DevTools
  const masterKey = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  await db.cryptoKeys.put({
    id: MASTER_KEY_ID,
    key: masterKey,
    algorithm: 'AES-256-GCM (extractable: false)',
    createdAt: Date.now()
  });

  return masterKey;
}

export async function encryptOpenRouterKey(
  plainKey: string
): Promise<EncryptedApiKeyEnvelope | null> {
  const trimmed = plainKey.trim();
  if (!trimmed) return null;

  const masterKey = await getOrCreateNonExtractableMasterKey();
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(trimmed);

  const cipherBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    masterKey,
    encoded
  );

  return {
    algorithm: 'AES-256-GCM-NonExtractable',
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(cipherBuffer)),
    maskedPreview: maskApiKey(trimmed),
    updatedAt: Date.now()
  };
}

export type OpenRouterKeyStatus = 'none' | 'ok' | 'unreadable';

/**
 * Distinguishes "no key saved" from "a key is saved but cannot be decrypted on this device".
 *
 * The non-extractable master CryptoKey lives in its own IndexedDB record and can be lost while the
 * `settings` record survives (Safari eviction quirks, partial restores). In that state every AI
 * feature used to report "no key" while Settings still showed a saved key — now the caller can
 * explain the unreadable state and ask for a re-entry instead.
 */
export async function resolveOpenRouterKeyStatus(
  envelope?: EncryptedApiKeyEnvelope | null
): Promise<{ status: OpenRouterKeyStatus; key: string }> {
  if (!envelope || !envelope.ivBase64 || !envelope.ciphertextBase64) {
    return { status: 'none', key: '' };
  }
  try {
    const masterKey = await getOrCreateNonExtractableMasterKey();
    const iv = base64ToBytes(envelope.ivBase64);
    const ciphertext = base64ToBytes(envelope.ciphertextBase64);

    const decryptedBuffer = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      masterKey,
      ciphertext
    );
    const key = new TextDecoder().decode(decryptedBuffer);
    return key ? { status: 'ok', key } : { status: 'unreadable', key: '' };
  } catch {
    return { status: 'unreadable', key: '' };
  }
}

export async function decryptOpenRouterKey(
  envelope?: EncryptedApiKeyEnvelope | null
): Promise<string> {
  if (!envelope || !envelope.ivBase64 || !envelope.ciphertextBase64) {
    return '';
  }
  try {
    const masterKey = await getOrCreateNonExtractableMasterKey();
    const iv = base64ToBytes(envelope.ivBase64);
    const ciphertext = base64ToBytes(envelope.ciphertextBase64);

    const decryptedBuffer = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      masterKey,
      ciphertext
    );
    return new TextDecoder().decode(decryptedBuffer);
  } catch {
    return '';
  }
}
