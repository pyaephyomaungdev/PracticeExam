import React, { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { getButtonClasses } from './ui/Button';

interface PageShellProps {
  title: string;
  intro?: string;
  children: React.ReactNode;
}

/** Frame shared by the static content pages (Features, Privacy Policy, Terms & Conditions). */
export const PageShell: React.FC<PageShellProps> = ({ title, intro, children }) => {
  useEffect(() => {
    const previous = document.title;
    // Same "<page> · Practice Exam" pattern as the app's tab titles.
    document.title = `${title} · Practice Exam`;
    return () => {
      document.title = previous;
    };
  }, [title]);

  return (
    <div className="max-w-5xl mx-auto space-y-8 sm:space-y-10">
      <Link to="/" className={getButtonClasses({ variant: 'secondary', size: 'sm' })}>
        <ArrowLeft className="w-3.5 h-3.5" aria-hidden /> Home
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
