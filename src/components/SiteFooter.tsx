import { Link } from 'react-router-dom';
import { Logo } from './Logo';

const FOOTER_LINKS = [
  { to: '/features', label: 'Features' },
  { to: '/privacy', label: 'Privacy Policy' },
  { to: '/terms', label: 'Terms & Conditions' },
  { to: '/app', label: 'Open the app' }
];

/** Footer for marketing pages only. Never rendered inside the app. */
export function SiteFooter() {
  return (
    // data-route-chrome: it stays on screen across marketing pages, so App moves focus from a
    // footer link to the new page's <main> after the route change.
    <footer data-route-chrome className="bg-white pb-[env(safe-area-inset-bottom)]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 flex flex-col sm:flex-row sm:items-start justify-between gap-6">
        <div className="space-y-2">
          <Link
            to="/"
            className="min-h-6 inline-flex items-center gap-2.5 font-serif-exam font-bold text-lg"
          >
            <Logo size={22} decorative />
            Practice Exam
          </Link>
          <p className="text-sm text-muted max-w-[40ch]">
            Practice exams built from your own notes. Your question banks stay in this browser.
          </p>
        </div>
        <nav
          aria-label="Footer"
          className="grid grid-cols-2 sm:flex sm:flex-wrap gap-x-6 gap-y-1 text-sm font-medium"
        >
          {FOOTER_LINKS.map((l) => (
            <Link
              key={l.to}
              to={l.to}
              className="min-h-11 sm:min-h-6 inline-flex items-center text-pencil hover:text-magenta underline-offset-4 hover:underline"
            >
              {l.label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="border-t border-ink bg-panel">
        <p className="max-w-6xl mx-auto px-4 sm:px-6 py-3 font-mono-code text-xs text-muted">
          © {new Date().getFullYear()} Practice Exam
        </p>
      </div>
    </footer>
  );
}
