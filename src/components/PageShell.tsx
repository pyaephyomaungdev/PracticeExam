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
        className="text-sm text-[#3F3F46] hover:text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" /> Home
      </Link>
      <header className="space-y-3">
        <h1 className="font-serif-exam text-3xl sm:text-4xl font-bold text-balance">{title}</h1>
        {intro && (
          <p className="text-base sm:text-lg text-[#3F3F46] max-w-[62ch] leading-relaxed">{intro}</p>
        )}
      </header>
      {children}
    </div>
  );
};
