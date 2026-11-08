import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { PageShell } from './PageShell';
import { CONTACT_EMAIL, LEGAL_UPDATED } from '../lib/legal';

export interface LegalSection {
  id: string;
  title: string;
  content: React.ReactNode;
}

export const LegalP: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p className="text-pencil leading-relaxed max-w-[56ch]">{children}</p>
);

export const LegalList: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ul className="list-disc pl-5 space-y-2 text-pencil leading-relaxed max-w-[56ch] marker:text-magenta">
    {children}
  </ul>
);

function jumpTo(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  // Move focus with the scroll: keyboard and screen-reader users were left in the contents
  // list, so the next Tab went back through it instead of into the section they picked.
  document.getElementById(`${id}-title`)?.focus({ preventScroll: true });
}

interface LegalDocumentProps {
  title: string;
  intro: string;
  sections: LegalSection[];
}

/**
 * Long-form reading layout: a ruled contents list beside a single 68ch column.
 * The contents list scrolls the section into view without touching the URL, so the
 * app's route-change scroll reset never fights it.
 */
/** How far below the top of the scroll area a section counts as "being read". */
const READING_LINE = 120;

export const LegalDocument: React.FC<LegalDocumentProps> = ({ title, intro, sections }) => {
  const all: LegalSection[] = CONTACT_EMAIL
    ? [
        ...sections,
        {
          id: 'contact',
          title: 'Contact',
          content: (
            <LegalP>
              Questions about this document can be sent to{' '}
              <a
                href={`mailto:${CONTACT_EMAIL}`}
                className="text-magenta underline underline-offset-2"
              >
                {CONTACT_EMAIL}
              </a>
              .
            </LegalP>
          )
        }
      ]
    : sections;

  const [activeId, setActiveId] = useState<string>(all[0]?.id ?? '');

  // Scroll-spy: the active section is the last one whose top has passed the reading line.
  useEffect(() => {
    const first = document.getElementById(all[0]?.id ?? '');
    const viewport = first?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
    if (!viewport) return;

    const update = () => {
      const top = viewport.getBoundingClientRect().top;
      let current = all[0].id;
      for (const s of all) {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top - top <= READING_LINE) current = s.id;
      }
      const atBottom = viewport.scrollTop + viewport.clientHeight >= viewport.scrollHeight - 4;
      setActiveId(atBottom ? all[all.length - 1].id : current);
    };

    update();
    viewport.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      viewport.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all.length]);

  const phoneContentsRef = useRef<HTMLDetailsElement>(null);

  const contentsList = (onPick?: () => void) => (
    <ul className="divide-y divide-hairline">
      {all.map((s) => {
        const isActive = s.id === activeId;
        return (
          <li key={s.id}>
            <button
              type="button"
              aria-current={isActive ? 'location' : undefined}
              onClick={() => {
                setActiveId(s.id);
                if (onPick) {
                  onPick();
                  // Jump after the list has collapsed, so the scroll lands on the section.
                  requestAnimationFrame(() => jumpTo(s.id));
                } else {
                  jumpTo(s.id);
                }
              }}
              className={`w-full text-left px-4 py-2.5 text-sm flex items-start gap-2.5 transition-colors cursor-pointer ${
                isActive
                  ? 'bg-magenta-tint text-magenta font-bold'
                  : 'text-pencil hover:text-ink hover:bg-booklet'
              }`}
            >
              <span
                aria-hidden="true"
                className={`mt-[7px] w-1.5 h-1.5 shrink-0 ${
                  isActive ? 'bg-magenta' : 'bg-transparent'
                }`}
              />
              <span>{s.title}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <PageShell title={title} intro={intro}>
      <p className="font-mono-code text-xs text-muted">Last updated {LEGAL_UPDATED}</p>

      <div className="grid lg:grid-cols-[15rem_minmax(0,1fr)] gap-8 lg:gap-12 items-start">
        {/* Below lg the contents start closed, so on a phone the document starts right after
            the intro instead of after a 13-item list. */}
        <details
          ref={phoneContentsRef}
          className="group lg:hidden border-2 border-ink shadow-lift bg-white"
        >
          <summary className="min-h-11 px-4 py-2.5 bg-ink text-booklet font-mono-code text-xs font-bold uppercase tracking-wider flex items-center justify-between gap-3 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
            On this page
            <ChevronDown
              className="w-4 h-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
              aria-hidden
            />
          </summary>
          <nav aria-label={`${title} contents`} className="border-t border-ink">
            {contentsList(() => {
              if (phoneContentsRef.current) phoneContentsRef.current.open = false;
            })}
          </nav>
        </details>

        <nav
          aria-label={`${title} contents`}
          className="hidden lg:block lg:sticky lg:top-4 border-2 border-ink shadow-lift bg-white"
        >
          <p className="px-4 py-2.5 bg-ink text-booklet border-b border-ink font-mono-code text-xs font-bold uppercase tracking-wider">
            On this page
          </p>
          {contentsList()}
        </nav>

        <div className="min-w-0 bg-white border-2 border-ink shadow-lift px-5 sm:px-8 lg:px-10 divide-y divide-hairline">
          {all.map((s) => (
            <section
              key={s.id}
              id={s.id}
              aria-labelledby={`${s.id}-title`}
              className="scroll-mt-4 py-7 sm:py-9 space-y-3.5"
            >
              <h2
                id={`${s.id}-title`}
                tabIndex={-1}
                className="font-serif-exam text-xl sm:text-2xl font-bold"
              >
                {s.title}
              </h2>
              {s.content}
            </section>
          ))}
        </div>
      </div>
    </PageShell>
  );
};
