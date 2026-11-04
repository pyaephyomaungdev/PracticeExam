import { describe, expect, it } from 'vitest';
import { DoRoomStoreClient, RoomStoreDO, type RoomDoStorage } from './roomStore.do';
import { hashRoomPassword, type StudyRoomRecord } from './studyRoom';

/** Same shape as studyRoom.test.ts's factory — inlined to keep the DO test standalone. */
function makeRoom(overrides: Partial<StudyRoomRecord> = {}): StudyRoomRecord {
  return {
    code: 'ABC234',
    createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
    hostName: 'Aung',
    password: null,
    hostSecretHash: null,
    members: [{ id: 'm1', name: 'Aung', joinedAt: Date.now() }],
    bank: null,
    ...overrides
  };
}

/**
 * Fake DO storage: the room record in a Map, alarms collected for inspection.
 * Mirrors just enough of DurableObjectStorage for the room store's needs.
 */
function fakeStorage() {
  const map = new Map<string, unknown>();
  const alarms: number[] = [];
  const storage: RoomDoStorage & { alarms: number[] } = {
    alarms,
    get: async <T>(key: string) => map.get(key) as T | undefined,
    put: async (key: string, value: unknown) => {
      map.set(key, value);
    },
    deleteAll: async () => {
      map.clear();
    },
    deleteAlarm: async () => {
      alarms.length = 0;
    },
    setAlarm: async (timestamp: number) => {
      alarms.push(timestamp);
    }
  };
  return { storage, map, alarms };
}

describe('RoomStoreDO (SECURITY-04: per-room durable object store)', () => {
  it('round-trips a room record through storage', async () => {
    const { storage } = fakeStorage();
    const room = makeRoom();
    const roomDO = new RoomStoreDO({ storage });
    await roomDO.put(room.code, room);
    expect(await roomDO.get(room.code)).toEqual(room);
  });

  it('returns null for an unknown room code', async () => {
    const { storage } = fakeStorage();
    const roomDO = new RoomStoreDO({ storage });
    expect(await roomDO.get('ZZZ999')).toBeNull();
  });

  it('fails closed on expired records and wipes the storage', async () => {
    const { storage, map, alarms } = fakeStorage();
    const roomDO = new RoomStoreDO({ storage });
    const expired = makeRoom({ expiresAt: Date.now() - 1_000 });
    await roomDO.put(expired.code, expired);
    expect(map.size).toBe(1);
    expect(await roomDO.get(expired.code)).toBeNull();
    expect(map.size).toBe(0);
    expect(alarms).toHaveLength(0);
  });

  it('schedules a self-expiry alarm just past the room TTL', async () => {
    const { storage, alarms } = fakeStorage();
    const roomDO = new RoomStoreDO({ storage });
    const room = makeRoom({ expiresAt: 5_000_000 });
    await roomDO.put(room.code, room);
    expect(alarms).toEqual([5_001_000]); // expiresAt + 1s grace
  });

  it('alarm() and delete() both destroy the stored record', async () => {
    const { storage, map, alarms } = fakeStorage();
    const roomDO = new RoomStoreDO({ storage });
    const room = makeRoom();
    await roomDO.put(room.code, room);
    await roomDO.alarm();
    expect(map.size).toBe(0);
    expect(alarms).toHaveLength(0);

    await roomDO.put(room.code, room);
    await roomDO.delete(room.code);
    expect(await roomDO.get(room.code)).toBeNull();
  });

  it('keeps each room isolated in its own DO instance', async () => {
    const { storage: storageA } = fakeStorage();
    const { storage: storageB } = fakeStorage();
    const roomA = makeRoom({ code: 'ABC234' });
    const roomB = makeRoom({ code: 'DEF567' });
    await new RoomStoreDO({ storage: storageA }).put(roomA.code, roomA);
    await new RoomStoreDO({ storage: storageB }).put(roomB.code, roomB);
    // Room B's instance never sees room A's record — the per-room boundary.
    expect(await new RoomStoreDO({ storage: storageB }).get(roomA.code)).toBeNull();
  });
});

describe('DoRoomStoreClient (per-room RPC routing)', () => {
  /** Fake namespace: one RoomStoreDO instance per idFromName, exactly like the runtime. */
  function fakeNamespace() {
    const instances = new Map<string, RoomStoreDO>();
    const storages = new Map<string, ReturnType<typeof fakeStorage>>();
    return {
      instances,
      storages,
      idFromName: (name: string) => ({ name }),
      get: (id: { name: string }) => {
        if (!instances.has(id.name)) {
          const fake = fakeStorage();
          storages.set(id.name, fake);
          instances.set(id.name, new RoomStoreDO({ storage: fake.storage }));
        }
        return instances.get(id.name)!;
      }
    };
  }

  it('routes records to per-code instances and keeps them isolated', async () => {
    const ns = fakeNamespace();
    const client = new DoRoomStoreClient(ns as never);
    const roomA = makeRoom({ code: 'ABC234' }) as StudyRoomRecord;
    const roomB = makeRoom({ code: 'DEF567' }) as StudyRoomRecord;
    await client.put(roomA);
    await client.put(roomB);
    expect(await client.get('ABC234')).toEqual(roomA);
    expect(await client.get('DEF567')).toEqual(roomB);
    // Two DOs, two storages.
    expect(ns.instances.size).toBe(2);
    expect(ns.storages.get('ABC234')!.map.get('room')).toEqual(roomA);
    // A delete only affects its own room.
    await client.delete('ABC234');
    expect(await client.get('ABC234')).toBeNull();
    expect(await client.get('DEF567')).toEqual(roomB);
  });
});

describe('RoomStoreDO code guards (routing-bug defense)', () => {
  it('get refuses a code that does not match the stored record', async () => {
    const { storage } = fakeStorage();
    const roomDO = new RoomStoreDO({ storage });
    const room = makeRoom({ code: 'ABC234' });
    await roomDO.put(room.code, room);
    expect(await roomDO.get('DEF567')).toBeNull();
  });

  it('put refuses a record whose code mismatches the DO instance', async () => {
    const { storage, map } = fakeStorage();
    const roomDO = new RoomStoreDO({ storage });
    const room = makeRoom({ code: 'ABC234' });
    await expect(roomDO.put('DEF567', room)).rejects.toThrow(/cannot store/);
    expect(map.size).toBe(0);
  });
});

describe('atomic join/claim (round 5: input-gated RMW)', () => {
  /** One shared DO behind a fake namespace — joins/claims from many "isolates" at once. */
  function sharedRoom() {
    const fake = fakeStorage();
    const roomDO = new RoomStoreDO({ storage: fake.storage });
    const room = makeRoom({ members: [{ id: 'm0', name: 'Aung', joinedAt: Date.now() }] });
    return { roomDO, room };
  }

  it('serializes two concurrent joins so neither member is dropped', async () => {
    const { roomDO, room } = sharedRoom();
    await roomDO.put(room.code, room);
    const results = await Promise.all([
      roomDO.join(room.code, 'Su Su', null),
      roomDO.join(room.code, 'Kyaw', null)
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
    const after = await roomDO.get(room.code);
    const names = after!.members.map((m) => m.name).sort();
    // The pre-gate bug: both reads saw the same record and the second put dropped a member.
    expect(names).toEqual(['Aung', 'Kyaw', 'Su Su']);
  });

  it('concurrent claims on one free code yield exactly one creator', async () => {
    const { roomDO } = sharedRoom();
    const claim = (host: string) => ({
      hostName: host,
      rawPassword: '',
      suppliedHostSecret: '',
      bank: null,
      now: Date.now(),
      allowLegacyNameMatch: false
    });
    const results = await Promise.all([
      roomDO.claim('ABC234', claim('Host A')),
      roomDO.claim('ABC234', claim('Host B'))
    ]);
    const created = results.filter((r) => r.action === 'created');
    const taken = results.filter((r) => r.action === 'taken');
    expect(created).toHaveLength(1);
    expect(taken).toHaveLength(1);
  });

  it('joinRoomVia enforces the member cap', async () => {
    const { storage } = fakeStorage();
    const store = new RoomStoreDO({ storage });
    const room = makeRoom({
      members: Array.from({ length: 40 }, (_, i) => ({
        id: `m${i}`,
        name: `member ${i}`,
        joinedAt: Date.now()
      }))
    });
    await store.put(room.code, room);
    const full = await store.join(room.code, 'Latecomer', null);
    expect(full).toEqual({ ok: false, status: 429, error: 'This room is full.' });
  });

  it('joinRoomVia enforces the password gate', async () => {
    const { storage } = fakeStorage();
    const store = new RoomStoreDO({ storage });
    const password = 'secret-pass';
    const room = makeRoom({ password: await hashRoomPassword(password) });
    await store.put(room.code, room);
    expect(await store.join(room.code, 'Su Su', null)).toEqual({
      ok: false,
      status: 401,
      error: 'This room needs a password.'
    });
    expect(await store.join(room.code, 'Su Su', 'wrong')).toEqual({
      ok: false,
      status: 401,
      error: 'That password is not correct.'
    });
    const ok = await store.join(room.code, 'Su Su', password);
    expect(ok.ok).toBe(true);
  });
});
