import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight, Menu, X } from 'lucide-react';
import { Logo } from './Logo';
import { SiteFooter } from './SiteFooter';
import { getButtonClasses } from './ui/Button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { cn } from '../lib/utils';

/** In-page sections of the landing page the header can jump to. */
const SECTION_LINKS = [
  { id: 'why', label: 'Why it works' },
  { id: 'tutor-and-rooms', label: 'Tutor Q & Rooms' },
  { id: 'plan', label: 'Study plan' },
  { id: 'languages', label: 'Languages' },
  { id: 'faq', label: 'FAQ' }
];

export function scrollToSection(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  // Move focus with the scroll (as LegalDocument's contents list does): keyboard and
  // screen-reader users were left on the header link, so the next Tab went back through the
  // header instead of into the section they picked.
  const labelledBy = el.getAttribute('aria-labelledby');
  const heading = (labelledBy && document.getElementById(labelledBy)) || el.querySelector('h2');
  if (heading instanceof HTMLElement) {
    if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
}

/**
 * Full-screen menu for small screens.
 *
 * It is always mounted and animated with opacity and visibility, so it can fade out as well as in.
 * Links rise in one after another; reduced-motion users get the same content with no movement.
 */
function MobileMenu({
  open,
  onClose,
  onNavigateSection,
  currentPath
}: {
  open: boolean;
  onClose: () => void;
  onNavigateSection: (id: string) => void;
  currentPath: string;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Move focus into the menu on open, let Escape close it, and keep Tab INSIDE the dialog —
  // aria-modal="true" tells screen readers the page behind is inert, so focus escaping into
  // it would be a lie (same trap StudyWorkspaceView's drawer runs, with the same comment).
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !menuRef.current) return;
      const focusables = menuRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const stagger = (i: number) => ({
    transitionDelay: open ? `${120 + i * 60}ms` : '0ms'
  });
  const rise = cn(
    'transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
    open ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
  );

  const linkClass =
    'block w-full text-left py-3.5 font-serif-exam text-3xl leading-tight font-bold text-white hover:text-magenta-bright transition-colors';

  return (
    <div
      ref={menuRef}
      id="marketing-mobile-menu"
      role="dialog"
      aria-modal="true"
      aria-label="Menu"
      aria-hidden={!open}
      data-route-chrome
      className={cn(
        'md:hidden fixed inset-0 z-50 bg-ink text-white flex flex-col overflow-y-auto overscroll-contain',
        'pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]',
        'transition-[opacity,visibility] duration-300 ease-out motion-reduce:transition-none',
        open ? 'opacity-100 visible' : 'opacity-0 invisible pointer-events-none'
      )}
    >
      <div className="px-5 h-14 flex items-center justify-between shrink-0">
        <Link
          to="/"
          onClick={onClose}
          className="font-serif-exam text-lg font-bold inline-flex items-center gap-2.5 text-white"
        >
          <Logo size={28} decorative />
          <span>Practice Exam</span>
        </Link>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label="Close menu"
          className="h-11 w-11 -mr-2 inline-flex items-center justify-center text-white hover:bg-ink-raised cursor-pointer transition-colors"
        >
          <X className="w-6 h-6" aria-hidden />
        </button>
      </div>

      <nav aria-label="Primary" className="flex-1 px-5 pt-4 pb-6 flex flex-col">
        <ul className="flex flex-col">
          {SECTION_LINKS.map((s, i) => (
            <li key={s.id} className={cn('border-b border-white/10', rise)} style={stagger(i)}>
              <button type="button" onClick={() => onNavigateSection(s.id)} className={linkClass}>
                {s.label}
              </button>
            </li>
          ))}
          <li
            className={cn('border-b border-white/10', rise)}
            style={stagger(SECTION_LINKS.length)}
          >
            <Link
              to="/features"
              onClick={onClose}
              aria-current={currentPath === '/features' ? 'page' : undefined}
              className={cn(linkClass, currentPath === '/features' && 'text-magenta-bright')}
            >
              Features
            </Link>
          </li>
        </ul>

        <div
          className={cn('mt-auto pt-8 space-y-6', rise)}
          style={stagger(SECTION_LINKS.length + 1)}
        >
          {/* Secondary (white on ink): the landing hero's "Create question bank" is the one
              magenta action, and this menu opens over it. */}
          <Link
            to="/app"
            onClick={onClose}
            className={getButtonClasses({
              variant: 'secondary',
              size: 'lg',
              fullWidth: true,
              className: 'h-14 text-base'
            })}
          >
            Open app <ArrowRight className="w-5 h-5" aria-hidden />
          </Link>
          <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-border">
            <Link
              to="/privacy"
              onClick={onClose}
              className="min-h-11 inline-flex items-center hover:text-white"
            >
              Privacy Policy
            </Link>
            <Link
              to="/terms"
              onClick={onClose}
              className="min-h-11 inline-flex items-center hover:text-white"
            >
              Terms &amp; Conditions
            </Link>
          </div>
        </div>
      </nav>
    </div>
  );
}

function MarketingHeader({
  menuOpen,
  onToggleMenu,
  menuButtonRef
}: {
  menuOpen: boolean;
  onToggleMenu: () => void;
  menuButtonRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const onLanding = location.pathname === '/';

  const goToSection = (id: string) => {
    if (onLanding) scrollToSection(id);
    else navigate('/', { state: { scrollTo: id } });
  };

  const linkClass =
    'text-sm py-1 border-b-2 border-transparent text-panel hover:text-white transition-colors cursor-pointer';

  return (
    <header
      data-route-chrome
      className="shrink-0 relative bg-ink text-white border-b border-pencil z-30 pt-[env(safe-area-inset-top)]"
    >
      {/* gap-2 on phones and a shrinkable brand: at 360px the row already ran 11px into its
          own padding, and below that the menu button was clipped by the overflow-hidden root. */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4">
        <Link
          to="/"
          className="min-w-0 font-serif-exam text-lg font-bold inline-flex items-center gap-2.5 sm:gap-3 text-white"
        >
          <Logo className="shrink-0" decorative />
          <span className="truncate">Practice Exam</span>
        </Link>

        <nav aria-label="Primary" className="hidden md:flex items-center gap-6 lg:gap-7">
          {SECTION_LINKS.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => goToSection(s.id)}
              className={linkClass}
            >
              {s.label}
            </button>
          ))}
          <Link
            to="/features"
            aria-current={location.pathname === '/features' ? 'page' : undefined}
            className={`${linkClass} ${
              location.pathname === '/features' ? '!text-white !border-magenta-bright' : ''
            }`}
          >
            Features
          </Link>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {/* Secondary (white on ink), so it never competes with the hero's magenta
              "Create question bank". */}
          <Link
            to="/app"
            className={getButtonClasses({
              variant: 'secondary',
              size: 'lg',
              className: 'h-10 md:h-9 px-3 sm:px-3.5 md:px-4 gap-1.5 whitespace-nowrap'
            })}
          >
            Open app <ArrowRight className="w-4 h-4 hidden min-[380px]:inline" aria-hidden />
          </Link>
          <button
            ref={menuButtonRef}
            type="button"
            onClick={onToggleMenu}
            aria-expanded={menuOpen}
            aria-controls="marketing-mobile-menu"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            className="md:hidden h-10 w-10 inline-flex items-center justify-center border border-muted bg-ink-raised text-white cursor-pointer"
          >
            {menuOpen ? (
              <X className="w-5 h-5" aria-hidden />
            ) : (
              <Menu className="w-5 h-5" aria-hidden />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}

/** Frame for the public pages: marketing header, scrolling body, footer. The app never uses this. */
export function MarketingLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  // Close the menu on navigation (section links and Features change the route or the anchor).
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  // Close button, Escape and the menu's links: focus goes back to the menu button instead of
  // being lost on the hidden menu. A route change then moves it on to the new page (App).
  const closeMenu = () => {
    setMenuOpen(false);
    menuButtonRef.current?.focus();
  };

  // Jump to a section after the menu has faded out, so the scroll is visible.
  const navigateSection = (id: string) => {
    setMenuOpen(false);
    window.setTimeout(() => {
      if (location.pathname === '/') scrollToSection(id);
      else navigate('/', { state: { scrollTo: id } });
    }, 250);
  };

  return (
    <div className="fixed inset-0 flex flex-col overflow-hidden overscroll-none bg-booklet text-ink">
      {/* Skip link (keyboard users tabbed through every header control first). It focuses the
          page's <main> directly instead of changing the URL hash: a hash change re-runs the
          route effect, which resets every scroll container to the top. */}
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          const main = document.getElementById('main');
          main?.focus({ preventScroll: true });
          main?.scrollIntoView({ block: 'start' });
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[60] focus:px-4 focus:py-2 focus:bg-white focus:text-ink focus:border-2 focus:border-ink focus:font-bold focus:text-sm"
      >
        Skip to content
      </a>
      <MarketingHeader
        menuOpen={menuOpen}
        onToggleMenu={() => setMenuOpen((v) => !v)}
        menuButtonRef={menuButtonRef}
      />
      <MobileMenu
        open={menuOpen}
        onClose={closeMenu}
        onNavigateSection={navigateSection}
        currentPath={location.pathname}
      />
      <ScrollArea className="flex-1 min-h-0">
        {children}
        <SiteFooter />
      </ScrollArea>
    </div>
  );
}
