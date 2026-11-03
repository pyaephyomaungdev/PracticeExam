/**
 * One-shot message handed from one screen to the next across a navigation.
 *
 * A notice set right before `navigate()` would be lost, because the screen that set it unmounts.
 * Stored in sessionStorage so it also survives a reload between the two screens, and read once.
 */
const KEY = 'practiceexam-flash-notice';

export interface FlashNotice {
  tone: 'ok' | 'error';
  text: string;
}

export function setFlashNotice(notice: FlashNotice): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(notice));
  } catch {
    // Storage can be unavailable (private mode); the notice is then simply not shown.
  }
}

export function takeFlashNotice(): FlashNotice | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    sessionStorage.removeItem(KEY);
    const parsed = JSON.parse(raw) as FlashNotice;
    return parsed && typeof parsed.text === 'string' ? parsed : null;
  } catch {
    return null;
  }
}
