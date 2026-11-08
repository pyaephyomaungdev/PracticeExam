import type { RoomSummary } from '../../worker/tools/studyRoom';

/**
 * Study-room helpers the app needs before the study-room panel is opened: reading a room code
 * from an invite link and the "you are sharing this bank" banner on the bank page.
 *
 * They live here, not in worker/tools/studyRoom.ts, so Home and the bank page do not pull worker
 * code (password hashing, room limits) into the first download. The code rules below are copies:
 * they MUST match the worker's ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, normalizeRoomCode and
 * isValidRoomCode, or the app would accept a code the server rejects (ProgressWiring.test.ts
 * checks that they agree).
 */

export const ROOM_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const ROOM_CODE_LENGTH = 6;

/** Upper-cases and strips separators ("abc-234" -> "ABC234"). Never "corrects" O to 0. */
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

/** Same key StudyRoomPanel writes when the student hosts a room. Keep the two in sync. */
const ACTIVE_HOST_ROOMS_KEY = 'study-room-active-hosts-v1';

/** The unexpired room this browser is hosting for a bank, or null. */
export function getActiveHostedRoomForBank(bankTitle: string): RoomSummary | null {
  try {
    const raw = localStorage.getItem(ACTIVE_HOST_ROOMS_KEY);
    if (!raw) return null;
    const room = (JSON.parse(raw) as Record<string, RoomSummary | undefined>)[bankTitle];
    return room && typeof room.code === 'string' && room.expiresAt > Date.now() ? room : null;
  } catch {
    return null;
  }
}
