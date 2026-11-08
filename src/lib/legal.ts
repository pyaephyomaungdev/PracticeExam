/** Shown at the top of the Privacy Policy and Terms & Conditions. Update when either document changes. */
export const LEGAL_UPDATED = 'November 7, 2026';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Public contact address for privacy and terms questions, set at build time with
 * `VITE_CONTACT_EMAIL` (for example in the Cloudflare Pages environment variables). The
 * "Contact" section on both legal pages only renders when this holds a valid address, so an
 * unset or mistyped value never shows a broken mailto link.
 */
export function resolveContactEmail(raw: string | undefined): string {
  const value = (raw ?? '').trim();
  return EMAIL_RE.test(value) ? value : '';
}

export const CONTACT_EMAIL = resolveContactEmail(import.meta.env.VITE_CONTACT_EMAIL);
