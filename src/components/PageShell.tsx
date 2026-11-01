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
        className="px-3 py-1.5 bg-white hover:bg-[#FDF2F8] border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] font-mono-code text-xs font-bold text-[#18181B] inline-flex items-center gap-1.5 cursor-pointer transition-all"
      >
        <ArrowLeft className="w-3.5 h-3.5" /> Home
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
