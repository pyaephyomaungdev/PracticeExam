import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { Logo } from './Logo';
import { SiteFooter } from './SiteFooter';
import { ScrollArea } from '@/components/ui/scroll-area';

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
}

function MarketingHeader() {
  const location = useLocation();
  const navigate = useNavigate();
  const onLanding = location.pathname === '/';

  const goToSection = (id: string) => {
    if (onLanding) scrollToSection(id);
    else navigate('/', { state: { scrollTo: id } });
  };

  const linkClass =
    'text-sm py-1 border-b-2 border-transparent text-[#E4E4E7] hover:text-white transition-colors cursor-pointer';

  return (
    <header className="shrink-0 bg-[#18181B] text-white border-b border-[#3F3F46] z-30">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        <Link
          to="/"
          className="font-serif-exam text-lg font-bold inline-flex items-center gap-2.5 sm:gap-3 text-white shrink-0"
        >
          <Logo />
          <span>Practice Exam</span>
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
              location.pathname === '/features' ? '!text-white !border-[#F472B6]' : ''
            }`}
          >
            Features
          </Link>
        </nav>

        <Link
          to="/app"
          className="shrink-0 h-9 px-4 bg-[#BE185D] hover:bg-[#9D174D] text-white text-sm font-bold border border-white/30 shadow-[2px_2px_0px_#000000] inline-flex items-center gap-1.5 transition-colors"
        >
          Open app <ArrowRight className="w-4 h-4" />
        </Link>
      </div>
    </header>
  );
}

/** Frame for the public pages: marketing header, scrolling body, footer. The app never uses this. */
export function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#F4F4F6] text-[#18181B]">
      <MarketingHeader />
      <ScrollArea className="flex-1 min-h-0">
        {children}
        <SiteFooter />
      </ScrollArea>
    </div>
  );
}
