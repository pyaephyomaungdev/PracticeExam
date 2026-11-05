import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * secretVault characterization tests (quality-round-8: the module encrypts the OpenRouter key
 * with a non-extractable AES-GCM key and had zero coverage despite four consumer modules).
 *
 * Node 22's webcrypto supports non-extractable AES-GCM keys; the only blocker for a node-env
 * test is the `window.` prefix, stubbed here. The Dexie cryptoKeys table (master key) is a
 * two-method fake so the non-extractable CryptoKey roundtrips within the file without
 * IndexedDB — envelopes are passed explicitly, exactly as callers hand them over.
 */

let storedEnvelope: unknown = undefined;
const cryptoKeysFake = {
  get: async () => storedEnvelope,
  put: async (record: unknown) => {
    storedEnvelope = record;
  }
};

vi.mock('../db/database', () => ({
  db: { cryptoKeys: cryptoKeysFake }
}));

vi.stubGlobal('window', { crypto: globalThis.crypto, isSecureContext: true });

const { decryptOpenRouterKey, encryptOpenRouterKey, maskApiKey, resolveOpenRouterKeyStatus } =
  await import('./secretVault');

beforeEach(() => {
  storedEnvelope = undefined;
});

describe('maskApiKey', () => {
  it('masks long keys keeping the prefix and last four characters', () => {
    expect(maskApiKey('sk-or-v1-abcdefgh12345678')).toMatch(/^sk-or-v1-•+5678$/);
  });

  it('uses the short form for keys of twelve characters or fewer', () => {
    expect(maskApiKey('shortkey123')).toBe('sho••••••23');
  });

  it('returns an empty string for empty input', () => {
    expect(maskApiKey('')).toBe('');
    expect(maskApiKey('   ')).toBe('');
  });
});

describe('encrypt / decrypt roundtrip', () => {
  it('stores an envelope the raw key cannot be read from and decrypts to the original', async () => {
    const raw = 'sk-or-v1-roundtrip-test-value';
    const envelope = await encryptOpenRouterKey(raw);

    expect(envelope).not.toBeNull();
    expect(envelope!.algorithm).toBe('AES-256-GCM-NonExtractable');
    expect(envelope!.maskedPreview).toBe(maskApiKey(raw));
    expect(JSON.stringify(envelope)).not.toContain(raw);

    expect(await decryptOpenRouterKey(envelope)).toBe(raw);
  });

  it('returns null for a blank key without touching crypto', async () => {
    expect(await encryptOpenRouterKey('   ')).toBeNull();
    expect(storedEnvelope).toBeUndefined();
  });

  it('decrypts to empty when handed no envelope (callers treat it as no key)', async () => {
    expect(await decryptOpenRouterKey(null)).toBe('');
  });

  it('reuses the persisted master key across calls (same cryptoKeys record)', async () => {
    const first = await encryptOpenRouterKey('first-key-value');
    expect(storedEnvelope).not.toBeUndefined();
    const firstMasterRecord = storedEnvelope;

    await encryptOpenRouterKey('second-key-value');
    expect(storedEnvelope).toBe(firstMasterRecord); // master key record reused, not re-created

    expect(await decryptOpenRouterKey(first)).toBe('first-key-value');
  });
});

describe('resolveOpenRouterKeyStatus', () => {
  it('reports none without an envelope', async () => {
    expect(await resolveOpenRouterKeyStatus(null)).toEqual({ status: 'none', key: '' });
  });

  it('reports ok and returns the key when the envelope decrypts', async () => {
    const envelope = await encryptOpenRouterKey('sk-or-v1-good-key');
    expect(await resolveOpenRouterKeyStatus(envelope)).toEqual({
      status: 'ok',
      key: 'sk-or-v1-good-key'
    });
  });

  it('reports unreadable when decryption fails (foreign device, wiped master key)', async () => {
    const envelope = await encryptOpenRouterKey('sk-or-v1-good-key');
    // Corrupt the ciphertext so AES-GCM auth fails on decrypt — but keep the master key
    // record alive, mimicking the Safari-eviction failure mode the status exists to explain.
    const corrupted = { ...envelope!, ciphertextBase64: btoa('not-a-valid-ciphertext') };
    expect(await resolveOpenRouterKeyStatus(corrupted)).toEqual({
      status: 'unreadable',
      key: ''
    });
  });
});
