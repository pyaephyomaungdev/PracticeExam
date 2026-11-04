import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

interface PageShellProps {
  title: string;
  intro?: string;
  children: React.ReactNode;
}

/** Frame shared by the static content pages (Features, Privacy Policy, Terms & Conditions). */
export const PageShell: React.FC<PageShellProps> = ({ title, intro, children }) => {
  useEffect(() => {
    const previous = document.title;
    document.title = `${title} — Practice Exam`;
    return () => {
      document.title = previous;
    };
  }, [title]);

  return (
    <div className="max-w-5xl mx-auto space-y-8 sm:space-y-10">
      <Link
        to="/"
        className="px-3 py-1.5 bg-white hover:bg-magenta-tint border border-ink shadow-tack press-tack font-mono-code text-xs font-bold text-ink inline-flex items-center gap-1.5 cursor-pointer"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Home
      </Link>
      <header className="space-y-3">
        <h1 className="font-serif-exam text-3xl sm:text-4xl font-bold text-balance">{title}</h1>
        {intro && (
          <p className="text-base sm:text-lg text-pencil max-w-[56ch] leading-relaxed">{intro}</p>
        )}
      </header>
      {children}
    </div>
  );
};
