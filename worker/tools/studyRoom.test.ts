import { describe, expect, it } from 'vitest';
import {
  generateHostSecret,
  generateRoomCode,
  getSharedRoomStore,
  hashRoomPassword,
  isValidRoomCode,
  isRoomExpired,
  MemoryRoomStore,
  normalizeRoomCode,
  toRoomSummary,
  verifyHostSecret,
  verifyRoomPassword,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  timingSafeEqual,
  type StudyRoomRecord
} from './studyRoom';

describe('room codes', () => {
  it('generates codes of the right length from the safe alphabet', () => {
    for (let i = 0; i < 50; i++) {
      const code = generateRoomCode();
      expect(code).toHaveLength(ROOM_CODE_LENGTH);
      expect(isValidRoomCode(code)).toBe(true);
    }
  });

  it('never emits look-alike glyphs', () => {
    expect(ROOM_CODE_ALPHABET).not.toMatch(/[0O1IL]/);
    for (let i = 0; i < 200; i++) {
      expect(generateRoomCode()).not.toMatch(/[0O1IL]/);
    }
  });

  it('produces distinct codes across many draws', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) seen.add(generateRoomCode());
    // Birthday collisions at 6 chars are vanishingly unlikely; a low count means a broken RNG.
    expect(seen.size).toBeGreaterThan(495);
  });

  it('normalizes case and separators for typing convenience', () => {
    expect(normalizeRoomCode(' ab3-def ')).toBe('AB3DEF');
    expect(normalizeRoomCode('ab3def')).toBe('AB3DEF');
  });

  it('rejects codes with excluded characters rather than silently substituting', () => {
    // "O" and "I" are not in the alphabet, so an O must not be accepted as a valid char.
    expect(isValidRoomCode('ABCOEF')).toBe(false);
    expect(isValidRoomCode('ABC1EF')).toBe(false);
  });

  it('rejects wrong lengths', () => {
    expect(isValidRoomCode('ABC')).toBe(false);
    expect(isValidRoomCode('ABCDEFG')).toBe(false);
    expect(isValidRoomCode('')).toBe(false);
  });
});

describe('password hashing', () => {
  it('verifies a correct password', async () => {
    const stored = await hashRoomPassword('let me in');
    expect(await verifyRoomPassword('let me in', stored)).toBe(true);
  });

  it('rejects a wrong password', async () => {
    const stored = await hashRoomPassword('let me in');
    expect(await verifyRoomPassword('let me out', stored)).toBe(false);
    expect(await verifyRoomPassword('', stored)).toBe(false);
  });

  it('salts, so identical passwords produce different digests', async () => {
    const a = await hashRoomPassword('same');
    const b = await hashRoomPassword('same');
    expect(a.hash).not.toBe(b.hash);
    expect(a.salt).not.toBe(b.salt);
  });

  it('is deterministic given the same salt', async () => {
    const a = await hashRoomPassword('same');
    const b = await hashRoomPassword('same', a.salt);
    expect(b.hash).toBe(a.hash);
  });

  it('never stores the plaintext password in the record', async () => {
    const stored = await hashRoomPassword('hunter2');
    expect(JSON.stringify(stored)).not.toContain('hunter2');
  });
});

describe('host secrets', () => {
  it('generates a different value on every call', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) {
      const secret = generateHostSecret();
      expect(secret.length).toBeGreaterThanOrEqual(32);
      seen.add(secret);
    }
    expect(seen.size).toBe(100);
  });

  it('round-trips: hashRoomPassword digest verifies with verifyHostSecret', async () => {
    const secret = generateHostSecret();
    const stored = await hashRoomPassword(secret);
    expect(await verifyHostSecret(secret, stored)).toBe(true);
  });

  it('rejects wrong secrets and empty input', async () => {
    const stored = await hashRoomPassword(generateHostSecret());
    expect(await verifyHostSecret('not the secret', stored)).toBe(false);
    expect(await verifyHostSecret('', stored)).toBe(false);
  });

  it('fails closed when the room has no stored digest (legacy record)', async () => {
    const secret = generateHostSecret();
    expect(await verifyHostSecret(secret, null)).toBe(false);
  });
});

describe('timingSafeEqual', () => {
  it('compares equal and unequal strings correctly', () => {
    expect(timingSafeEqual('abc', 'abc')).toBe(true);
    expect(timingSafeEqual('abc', 'abd')).toBe(false);
    expect(timingSafeEqual('abc', 'abcd')).toBe(false);
    expect(timingSafeEqual('', '')).toBe(true);
  });
});

const makeRoom = (overrides: Partial<StudyRoomRecord> = {}): StudyRoomRecord => ({
  code: 'ABC234',
  createdAt: Date.now(),
  expiresAt: Date.now() + 60_000,
  hostName: 'Aung',
  password: null,
  hostSecretHash: null,
  members: [{ id: 'm1', name: 'Aung', joinedAt: Date.now() }],
  bank: null,
  ...overrides
});

describe('room records', () => {
  it('reports expiry based on expiresAt', () => {
    const now = Date.now();
    expect(isRoomExpired(makeRoom({ expiresAt: now - 1 }), now)).toBe(true);
    expect(isRoomExpired(makeRoom({ expiresAt: now + 1000 }), now)).toBe(false);
  });

  it('summarises without exposing the password digest, host secret, or host secret digest', () => {
    const room = makeRoom({
      password: { hash: 'secretdigest', salt: 'somesalt' },
      hostSecretHash: { hash: 'hostsecretdigest', salt: 'hostsomesalt' },
      members: [
        { id: 'm1', name: 'Aung', joinedAt: 1000 },
        { id: 'm2', name: 'Su', joinedAt: 2000 }
      ],
      bank: { payload: '{}', title: 'Physics', questionCount: 12, createdAt: Date.now() }
    });
    const summary = toRoomSummary(room);
    expect(summary.hasPassword).toBe(true);
    expect(summary.questionCount).toBe(12);
    expect(summary.memberCount).toBe(2);
    expect(summary.members).toEqual([
      { id: 'm1', name: 'Aung', joinedAt: 1000 },
      { id: 'm2', name: 'Su', joinedAt: 2000 }
    ]);
    const summaryJson = JSON.stringify(summary);
    expect(summaryJson).not.toContain('secretdigest');
    expect(summaryJson).not.toContain('somesalt');
    expect(summaryJson).not.toContain('hostsecretdigest');
    expect(summaryJson).not.toContain('hostsomesalt');
    expect(Object.keys(summary)).not.toContain('hostSecret');
    expect(Object.keys(summary)).not.toContain('hostSecretHash');
  });
});

describe('MemoryRoomStore', () => {
  it('stores and retrieves a room', async () => {
    const store = new MemoryRoomStore();
    const room = makeRoom();
    await store.put(room);
    expect((await store.get(room.code))?.hostName).toBe('Aung');
  });

  it('persists rooms across getSharedRoomStore instances (surviving HMR reloads)', async () => {
    const storeA = getSharedRoomStore();
    const room = makeRoom({ code: 'SHR234', hostName: 'Thura' });
    await storeA.put(room);

    const storeB = getSharedRoomStore();
    expect((await storeB.get('SHR234'))?.hostName).toBe('Thura');
    await storeB.delete('SHR234');
  });

  it('returns null for unknown codes', async () => {
    const store = new MemoryRoomStore();
    expect(await store.get('ZZZZZZ')).toBeNull();
  });

  it('drops expired rooms on read', async () => {
    const store = new MemoryRoomStore();
    await store.put(makeRoom({ expiresAt: Date.now() - 1 }));
    expect(await store.get('ABC234')).toBeNull();
  });

  it('deletes rooms', async () => {
    const store = new MemoryRoomStore();
    await store.put(makeRoom());
    await store.delete('ABC234');
    expect(await store.get('ABC234')).toBeNull();
  });
});
