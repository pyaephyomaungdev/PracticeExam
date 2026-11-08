import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from './index';
import { getSharedRoomStore, hashRoomPassword, type StudyRoomRecord } from './tools/studyRoom';

const BANK = {
  title: 'Physics 101',
  questionCount: 3,
  payload: JSON.stringify({ bank: { title: 'Physics 101' }, questions: [1, 2, 3] })
};

const SAFE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
let codeCounter = 0;

/** Distinct valid 6-character room code per call, so tests never collide in the shared store. */
function uniqueCode(): string {
  let n = codeCounter++;
  let suffix = '';
  for (let i = 0; i < 3; i++) {
    suffix = SAFE_ALPHABET[n % SAFE_ALPHABET.length] + suffix;
    n = Math.floor(n / SAFE_ALPHABET.length);
  }
  return `TST${suffix}`;
}

async function postRooms(body: Record<string, unknown>): Promise<Response> {
  return app.request('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
}

async function createRoom(preferredCode?: string): Promise<{ code: string; hostSecret: string }> {
  const res = await postRooms(
    preferredCode
      ? { hostName: 'Aung', preferredCode, bank: BANK }
      : { hostName: 'Aung', bank: BANK }
  );
  expect(res.status).toBe(200);
  const body = (await res.json()) as { room: { code: string }; hostSecret: string };
  return { code: body.room.code, hostSecret: body.hostSecret };
}

function makeLegacyRoom(overrides: Partial<StudyRoomRecord> = {}): StudyRoomRecord {
  return {
    code: uniqueCode(),
    createdAt: Date.now(),
    expiresAt: Date.now() + 3_600_000,
    hostName: 'Legacy Host',
    password: null,
    hostSecretHash: null,
    members: [{ id: 'm1', name: 'Legacy Host', joinedAt: Date.now() }],
    bank: null,
    ...overrides
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/rooms host secret', () => {
  it('returns the hostSecret once and a room summary without any secret material', async () => {
    const res = await postRooms({ hostName: 'Aung', bank: BANK });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      room: Record<string, unknown>;
      hostSecret: string;
      storage?: string;
    };

    expect(typeof body.hostSecret).toBe('string');
    expect(body.hostSecret.length).toBeGreaterThanOrEqual(32);
    // No ROOM_DO binding in tests: the host is told rooms live in one isolate's memory.
    expect(body.storage).toBe('memory');

    expect(body.room).toBeTruthy();
    expect(Object.keys(body.room)).not.toContain('hostSecret');
    expect(Object.keys(body.room)).not.toContain('hostSecretHash');
    const roomJson = JSON.stringify(body.room);
    expect(roomJson).not.toContain(body.hostSecret);
    expect(roomJson).not.toContain('hostSecretHash');
  });

  it('rejects reuse of a live code with a wrong, missing, or name-only proof (403)', async () => {
    const { code, hostSecret } = await createRoom(uniqueCode());

    const wrong = await postRooms({
      hostName: 'Mallory',
      preferredCode: code,
      hostSecret: 'not-the-secret',
      bank: BANK
    });
    expect(wrong.status).toBe(403);

    const missing = await postRooms({
      hostName: 'Mallory',
      preferredCode: code,
      bank: BANK
    });
    expect(missing.status).toBe(403);

    // A matching display name is public information and no longer proves hostship.
    const nameOnly = await postRooms({
      hostName: 'Aung',
      preferredCode: code,
      bank: BANK
    });
    expect(nameOnly.status).toBe(403);
    expect((await nameOnly.json()) as { hostSecret?: string }).not.toHaveProperty('hostSecret');
    expect(hostSecret).toBeTruthy();
  });

  it('reuses a live code with the correct secret, rotating to a new secret', async () => {
    const code = uniqueCode();
    const first = await createRoom(code);

    const reuse = await postRooms({
      hostName: 'Someone Else',
      preferredCode: code,
      hostSecret: first.hostSecret,
      bank: BANK
    });
    expect(reuse.status).toBe(200);
    const body = (await reuse.json()) as { room: { code: string }; hostSecret: string };
    expect(body.room.code).toBe(code);
    expect(body.hostSecret).toBeTruthy();
    expect(body.hostSecret).not.toBe(first.hostSecret);
    expect(Object.keys(body.room)).not.toContain('hostSecretHash');
  });

  it('upgrades a legacy open room via name-match reuse, issuing a fresh secret', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const legacy = makeLegacyRoom();
    await getSharedRoomStore().put(legacy);

    const reuse = await postRooms({
      hostName: 'Legacy Host',
      preferredCode: legacy.code,
      bank: BANK
    });
    expect(reuse.status).toBe(200);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(String(warnSpy.mock.calls[0]?.[0])).toContain(legacy.code);
    const body = (await reuse.json()) as { room: { code: string }; hostSecret: string };
    expect(body.room.code).toBe(legacy.code);
    expect(body.hostSecret).toBeTruthy();
    // The rotated secret now closes the room; the old name-only proof must not.
    const closeByName = await app.request(`/api/rooms/${legacy.code}`, {
      method: 'DELETE',
      headers: { 'X-Room-Host': 'Legacy Host' }
    });
    expect(closeByName.status).toBe(403);
    const closeBySecret = await app.request(`/api/rooms/${legacy.code}`, {
      method: 'DELETE',
      headers: { 'X-Room-Host': body.hostSecret }
    });
    expect(closeBySecret.status).toBe(200);
  });

  it('never lets a legacy password-protected room be taken over by name-match', async () => {
    const legacy = makeLegacyRoom({
      password: await hashRoomPassword('old-password')
    });
    await getSharedRoomStore().put(legacy);

    const reuse = await postRooms({
      hostName: 'Legacy Host',
      preferredCode: legacy.code,
      bank: BANK
    });
    expect(reuse.status).toBe(403);
  });
});

describe('DELETE /api/rooms/:code host secret', () => {
  it('rejects a wrong or name-only proof and keeps the room alive', async () => {
    const { code, hostSecret } = await createRoom();

    const wrong = await app.request(`/api/rooms/${code}`, {
      method: 'DELETE',
      headers: { 'X-Room-Host': 'not-the-secret' }
    });
    expect(wrong.status).toBe(403);

    const nameOnly = await app.request(`/api/rooms/${code}`, {
      method: 'DELETE',
      headers: { 'X-Room-Host': 'Aung' }
    });
    expect(nameOnly.status).toBe(403);

    const stillThere = await app.request(`/api/rooms/${code}`, { method: 'GET' });
    expect(stillThere.status).toBe(200);
    expect(hostSecret).toBeTruthy();
  });

  it('closes the room when the correct secret is supplied', async () => {
    const { code, hostSecret } = await createRoom();

    const res = await app.request(`/api/rooms/${code}`, {
      method: 'DELETE',
      headers: { 'X-Room-Host': hostSecret }
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ closed: true });

    const gone = await app.request(`/api/rooms/${code}`, { method: 'GET' });
    expect(gone.status).toBe(404);
  });

  it('still closes a legacy open room by name-match (fallback)', async () => {
    const legacy = makeLegacyRoom();
    await getSharedRoomStore().put(legacy);

    const res = await app.request(`/api/rooms/${legacy.code}`, {
      method: 'DELETE',
      headers: { 'X-Room-Host': 'Legacy Host' }
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ closed: true });
  });
});
