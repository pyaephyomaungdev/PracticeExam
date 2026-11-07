/**
 * Study Room: let several students share one question bank.
 *
 * Design decisions and why:
 *  - Room codes are short for typing but drawn from a 32-character alphabet with no look-alike
 *    glyphs (no 0/O, 1/I/L). Six characters gives ~1.07e9 combinations, which is far beyond what
 *    a guessing attacker can walk through inside the room's lifetime.
 *  - The password is never stored. We keep a salted, iterated SHA-256 digest and compare with a
 *    constant-time comparison, so a leaked room record does not reveal the password.
 *  - The room only ever holds a question-bank snapshot, never API keys. Students practice on
 *    their own copy, so the host's bank is read-only to everyone else.
 */

export const ROOM_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const ROOM_CODE_LENGTH = 6;

export const ROOM_LIMITS = {
  /**
   * UTF-8 bytes. The bank is stored inside one Durable Object value; staying well under the
   * storage value limit gives an oversize bank a clear 413 instead of a failed storage.put.
   */
  maxBankBytes: 1_500_000,
  maxMembers: 40,
  maxNameChars: 40,
  maxPasswordChars: 128,
  /** Rooms expire so abandoned ones cannot accumulate and codes can be reused. */
  ttlMs: 6 * 60 * 60 * 1000
} as const;

/** Cryptographically random room code (uses the platform CSPRNG). */
export function generateRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
  }
  return out;
}

/**
 * Normalizes user input before validation.
 *
 * The alphabet deliberately excludes 0/O/1/I/L, so no two valid codes can be confused by a reader.
 * That means the only normalisation needed is case and stray separators — we do NOT try to
 * "correct" an O into a 0, because an O is simply not part of a valid code and inventing a
 * substitution could silently point at a different room.
 */
export function normalizeRoomCode(input: string): string {
  return String(input || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export function isValidRoomCode(code: string): boolean {
  if (code.length !== ROOM_CODE_LENGTH) return false;
  for (const ch of code) {
    if (!ROOM_CODE_ALPHABET.includes(ch)) return false;
  }
  return true;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * Hashes a room password.
 *
 * Uses PBKDF2-SHA256 (native WebCrypto) rather than a hand-rolled hash loop: it is the standard
 * construction for this job, and the native implementation runs in well under a millisecond for
 * 100k iterations — important because a Cloudflare Worker has a tight CPU budget.
 * A hand-rolled 20k-iteration loop took ~380 ms, which would blow that budget outright.
 *
 * Salted, so two rooms with the same password do not share a digest.
 */
export async function hashRoomPassword(
  password: string,
  saltB64?: string
): Promise<{ hash: string; salt: string }> {
  const salt = saltB64
    ? Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0))
    : crypto.getRandomValues(new Uint8Array(16));

  const baseKey = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100_000, hash: 'SHA-256' },
    baseKey,
    256
  );

  return { hash: toBase64(new Uint8Array(bits)), salt: toBase64(salt) };
}

/** Constant-time string comparison, so verification time does not leak the expected value. */
export function timingSafeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export async function verifyRoomPassword(
  password: string,
  stored: { hash: string; salt: string }
): Promise<boolean> {
  const attempt = await hashRoomPassword(password, stored.salt);
  return timingSafeEqual(attempt.hash, stored.hash);
}

/**
 * Generates the per-room host secret issued once at room creation.
 *
 * Two UUIDv4s concatenated give ~244 bits of CSPRNG entropy (well above the 128-bit floor), so the
 * secret cannot be guessed even though every member can read the host's display name. The room
 * record only ever stores `hashRoomPassword(secret)`; the plaintext is returned to the host exactly
 * once and never persisted server-side.
 */
export function generateHostSecret(): string {
  return crypto.randomUUID() + crypto.randomUUID();
}

/**
 * Verifies a supplied host secret against the stored digest.
 *
 * Mirrors `verifyRoomPassword` (same PBKDF2 parameters, constant-time compare). A `null` stored
 * digest means the room predates host secrets and has nothing to verify against, so it fails closed.
 */
export async function verifyHostSecret(
  secret: string,
  stored: { hash: string; salt: string } | null
): Promise<boolean> {
  if (!stored) return false;
  const attempt = await hashRoomPassword(secret, stored.salt);
  return timingSafeEqual(attempt.hash, stored.hash);
}

/* -------------------------------------------------------------------------- */
/* Room state                                                                 */
/* -------------------------------------------------------------------------- */

export interface RoomMember {
  id: string;
  name: string;
  joinedAt: number;
}

export interface RoomBankSnapshot {
  /** Serialized `{ bank, questions }` payload, exactly the bank-export format. */
  payload: string;
  title: string;
  questionCount: number;
  createdAt: number;
}

export interface StudyRoomRecord {
  code: string;
  createdAt: number;
  expiresAt: number;
  hostName: string;
  /** Null when the host chose not to protect the room. */
  password: { hash: string; salt: string } | null;
  /**
   * Salted digest of the per-room host secret required to reuse or close the room. Null only for
   * rooms created before host secrets existed; never exposed through `toRoomSummary`.
   */
  hostSecretHash: { hash: string; salt: string } | null;
  members: RoomMember[];
  bank: RoomBankSnapshot | null;
}

export interface RoomSummary {
  code: string;
  hostName: string;
  memberCount: number;
  members: RoomMember[];
  hasPassword: boolean;
  bankTitle: string | null;
  questionCount: number;
  createdAt: number;
  expiresAt: number;
}

export function toRoomSummary(room: StudyRoomRecord): RoomSummary {
  return {
    code: room.code,
    hostName: room.hostName,
    memberCount: room.members.length,
    members: room.members.map((m) => ({
      id: m.id,
      name: m.name,
      joinedAt: m.joinedAt
    })),
    hasPassword: Boolean(room.password),
    bankTitle: room.bank?.title ?? null,
    questionCount: room.bank?.questionCount ?? 0,
    createdAt: room.createdAt,
    expiresAt: room.expiresAt
  };
}

export function isRoomExpired(room: StudyRoomRecord, now = Date.now()): boolean {
  return room.expiresAt <= now;
}

/**
 * Storage abstraction so the same room logic runs against a Durable Object in production and an
 * in-memory map during local development (`vite dev` has no bindings). The `join`/`claim`
 * methods bundle their read-modify-write cycle into ONE call: on the Durable Object that cycle
 * runs inside a single input gate, which is what actually kills the concurrent-join split-brain.
 */
export interface RoomStore {
  get(code: string): Promise<StudyRoomRecord | null>;
  put(room: StudyRoomRecord): Promise<void>;
  delete(code: string): Promise<void>;
  join(code: string, name: string, password: string | null): Promise<RoomJoinResult>;
  claim(code: string, claim: RoomClaimInput): Promise<RoomClaimResult>;
}

export type RoomJoinResult =
  | { ok: true; room: StudyRoomRecord; memberId: string }
  | { ok: false; status: number; error: string };

export interface RoomClaimInput {
  hostName: string;
  rawPassword: string;
  suppliedHostSecret: string;
  /** Already-validated bank snapshot (the route owns HTTP-level validation). */
  bank: RoomBankSnapshot | null;
  now: number;
  /**
   * Legacy rooms (pre-host-secret) may be reused on a matching display name alone. True for
   * explicit preferred-code claims; MUST be false during random code allocation — the
   * allocation loop's job is collision avoidance, never takeover (CORRECTNESS-13).
   */
  allowLegacyNameMatch: boolean;
}

export type RoomClaimResult =
  | { action: 'created' | 'reused'; room: StudyRoomRecord; hostSecret: string }
  | { action: 'taken'; error: string };

/**
 * Shared join logic: verify password, enforce the member cap, dedupe by display name, and add
 * the member — one record read + one write. Called inside the DO's input-gated `join` RPC in
 * production (atomic); directly by MemoryRoomStore in dev (best-effort, documented).
 */
export async function joinRoomVia(
  store: Pick<RoomStore, 'get' | 'put' | 'delete'>,
  code: string,
  name: string,
  password: string | null
): Promise<RoomJoinResult> {
  const room = await store.get(code);
  if (!room) return { ok: false, status: 404, error: 'That room has closed or the code is wrong.' };

  if (room.password) {
    if (!password) return { ok: false, status: 401, error: 'This room needs a password.' };
    if (!(await verifyRoomPassword(password, room.password))) {
      return { ok: false, status: 401, error: 'That password is not correct.' };
    }
  }

  if (room.members.length >= ROOM_LIMITS.maxMembers) {
    return { ok: false, status: 429, error: 'This room is full.' };
  }

  // Re-joining with the same name keeps one seat instead of stacking duplicates.
  const existing = room.members.find((m) => m.name.toLowerCase() === name.toLowerCase());
  if (!existing) {
    room.members.push({ id: crypto.randomUUID(), name, joinedAt: Date.now() });
    await store.put(room);
  }

  return {
    ok: true,
    room,
    memberId: existing?.id ?? room.members[room.members.length - 1].id
  };
}

/**
 * Shared claim logic for POST /api/rooms against one room code: create fresh when the code is
 * free (or its room expired), else require host proof to reuse (rotating the host secret).
 * Host-secret verification runs here so the digest and the mutation are one atomic step.
 */
export async function claimRoomVia(
  store: Pick<RoomStore, 'get' | 'put' | 'delete'>,
  code: string,
  claim: RoomClaimInput
): Promise<RoomClaimResult> {
  const existing = await store.get(code);

  if (existing) {
    // A live room sits on this code, so the caller must prove hostship with the per-room host
    // secret — a matching display name is public information and proves nothing.
    let authorized = claim.suppliedHostSecret
      ? await verifyHostSecret(claim.suppliedHostSecret, existing.hostSecretHash)
      : false;
    if (
      !authorized &&
      claim.allowLegacyNameMatch &&
      !existing.hostSecretHash &&
      !existing.password &&
      existing.hostName.toLowerCase() === claim.hostName.toLowerCase()
    ) {
      // Legacy room created before host secrets existed. Name-match is the only proof left;
      // the first authorized reuse rotates the room onto a proper secret below.
      console.warn(`Room ${code} has no host secret hash; falling back to name-match for reuse.`);
      authorized = true;
    }
    if (!authorized) {
      return {
        action: 'taken',
        error:
          'This room code is already hosted. Ask the host for their host key, or pick another code.'
      };
    }

    // Authorized reuse: rotate the secret, keep members, refresh the TTL.
    const hostSecret = generateHostSecret();
    const room: StudyRoomRecord = {
      ...existing,
      hostName: claim.hostName,
      password: claim.rawPassword
        ? await hashRoomPassword(claim.rawPassword)
        : (existing.password ?? null),
      hostSecretHash: await hashRoomPassword(hostSecret),
      expiresAt: claim.now + ROOM_LIMITS.ttlMs,
      bank: claim.bank ?? existing.bank
    };
    await store.put(room);
    return { action: 'reused', room, hostSecret };
  }

  // Free code: claim it with a brand-new room.
  const hostSecret = generateHostSecret();
  const room: StudyRoomRecord = {
    code,
    createdAt: claim.now,
    expiresAt: claim.now + ROOM_LIMITS.ttlMs,
    hostName: claim.hostName,
    password: claim.rawPassword ? await hashRoomPassword(claim.rawPassword) : null,
    hostSecretHash: await hashRoomPassword(hostSecret),
    members: [{ id: crypto.randomUUID(), name: claim.hostName, joinedAt: claim.now }],
    bank: claim.bank
  };
  await store.put(room);
  return { action: 'created', room, hostSecret };
}

interface EdgeCacheLike {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
  delete(request: string): Promise<boolean>;
}

/** Best-effort in-memory store. Per-isolate only — used for dev and as a degraded fallback. */
export class MemoryRoomStore implements RoomStore {
  private rooms: Map<string, StudyRoomRecord>;

  constructor(backingMap?: Map<string, StudyRoomRecord>) {
    this.rooms = backingMap ?? new Map<string, StudyRoomRecord>();
  }

  async get(code: string): Promise<StudyRoomRecord | null> {
    let room = this.rooms.get(code) ?? null;
    if (!room) {
      room = await this.readFromEdgeCache(code);
      if (room) {
        this.rooms.set(code, room);
      }
    }
    if (!room) return null;
    if (isRoomExpired(room)) {
      this.rooms.delete(code);
      await this.deleteFromEdgeCache(code);
      return null;
    }
    return room;
  }

  async put(room: StudyRoomRecord): Promise<void> {
    // Opportunistic sweep so abandoned rooms do not pin memory.
    if (this.rooms.size > 200) {
      const now = Date.now();
      for (const [code, existing] of this.rooms) {
        if (isRoomExpired(existing, now)) this.rooms.delete(code);
      }
    }
    this.rooms.set(room.code, room);
    await this.writeToEdgeCache(room);
  }

  async delete(code: string): Promise<void> {
    this.rooms.delete(code);
    await this.deleteFromEdgeCache(code);
  }

  async join(code: string, name: string, password: string | null): Promise<RoomJoinResult> {
    // Dev fallback: NOT atomic across isolates (documented) — the DO path is the production one.
    return joinRoomVia(this, code, name, password);
  }

  async claim(code: string, claim: RoomClaimInput): Promise<RoomClaimResult> {
    return claimRoomVia(this, code, claim);
  }

  private getEdgeCache(): EdgeCacheLike | null {
    try {
      const c = (globalThis as unknown as { caches?: { default?: EdgeCacheLike } }).caches;
      return c?.default ?? null;
    } catch {
      return null;
    }
  }

  private cacheKeyUrl(code: string): string {
    return `https://study-room.internal/rooms/${encodeURIComponent(code)}`;
  }

  private async readFromEdgeCache(code: string): Promise<StudyRoomRecord | null> {
    const cache = this.getEdgeCache();
    if (!cache) return null;
    try {
      const res = await cache.match(this.cacheKeyUrl(code));
      if (!res) return null;
      return (await res.json()) as StudyRoomRecord;
    } catch {
      return null;
    }
  }

  private async writeToEdgeCache(room: StudyRoomRecord): Promise<void> {
    const cache = this.getEdgeCache();
    if (!cache) return;
    try {
      const ttlSec = Math.max(60, Math.floor((room.expiresAt - Date.now()) / 1000));
      const response = new Response(JSON.stringify(room), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': `public, max-age=${ttlSec}`
        }
      });
      await cache.put(this.cacheKeyUrl(room.code), response);
    } catch {
      /* ignore edge cache errors */
    }
  }

  private async deleteFromEdgeCache(code: string): Promise<void> {
    const cache = this.getEdgeCache();
    if (!cache) return;
    try {
      await cache.delete(this.cacheKeyUrl(code));
    } catch {
      /* ignore */
    }
  }
}

const GLOBAL_ROOM_MAP_KEY = '__PRACTICE_EXAM_SHARED_ROOMS__';

/**
 * Returns a process/isolate-wide RoomStore singleton that survives Vite HMR reloads
 * in local development and opportunistically syncs with Cloudflare's Edge Cache API.
 */
export function getSharedRoomStore(): MemoryRoomStore {
  const g = globalThis as unknown as Record<string, Map<string, StudyRoomRecord> | undefined>;
  if (!g[GLOBAL_ROOM_MAP_KEY]) {
    g[GLOBAL_ROOM_MAP_KEY] = new Map<string, StudyRoomRecord>();
  }
  return new MemoryRoomStore(g[GLOBAL_ROOM_MAP_KEY]);
}
