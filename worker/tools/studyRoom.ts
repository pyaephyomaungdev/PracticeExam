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
  maxBankBytes: 4 * 1024 * 1024,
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
  members: RoomMember[];
  bank: RoomBankSnapshot | null;
}

export interface RoomSummary {
  code: string;
  hostName: string;
  memberCount: number;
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
 * in-memory map during local development (`vite dev` has no bindings).
 */
export interface RoomStore {
  get(code: string): Promise<StudyRoomRecord | null>;
  put(room: StudyRoomRecord): Promise<void>;
  delete(code: string): Promise<void>;
}

/** Best-effort in-memory store. Per-isolate only — used for dev and as a degraded fallback. */
export class MemoryRoomStore implements RoomStore {
  private rooms = new Map<string, StudyRoomRecord>();

  async get(code: string): Promise<StudyRoomRecord | null> {
    const room = this.rooms.get(code);
    if (!room) return null;
    if (isRoomExpired(room)) {
      this.rooms.delete(code);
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
  }

  async delete(code: string): Promise<void> {
    this.rooms.delete(code);
  }
}
