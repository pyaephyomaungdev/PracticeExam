import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from './ui/Button';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** Shown above the technical detail so the student knows what happened to their work. */
  title?: string;
  description?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export interface ErrorCardProps {
  title: string;
  description: string;
  /** The raw error message, tucked under "Technical detail". */
  detail?: string;
  /** Main recovery action, e.g. "Try again" for a failed load or "Reload this page". */
  retryLabel: string;
  onRetry: () => void;
  /** Second way out. Omit it on the page it would lead to (Home). */
  backLabel?: string;
  onBack?: () => void;
}

/**
 * The "this screen could not be shown" card: the error boundary's fallback, and the route
 * loaders' failure state, so a failed load ends here instead of on an endless loader.
 */
export function ErrorCard({
  title,
  description,
  detail,
  retryLabel,
  onRetry,
  backLabel = 'Back to my banks',
  onBack
}: ErrorCardProps) {
  return (
    <div
      role="alert"
      className="w-full max-w-2xl mx-auto border-2 border-ink shadow-lift bg-white text-left"
    >
      <div className="px-4 sm:px-6 py-3.5 bg-ink text-booklet flex items-center gap-2.5">
        <span
          className="w-6 h-6 bg-crimson text-white flex items-center justify-center shrink-0"
          aria-hidden="true"
        >
          <AlertTriangle className="w-3.5 h-3.5" />
        </span>
        <h1 className="min-w-0 break-words font-serif-exam text-base sm:text-lg font-bold text-booklet">
          {title}
        </h1>
      </div>

      <div className="p-4 sm:p-6 space-y-4">
        <p className="text-sm text-ink leading-relaxed">{description}</p>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <Button
            variant="primary"
            size="lg"
            onClick={onRetry}
            className="w-full sm:w-auto min-h-11 font-sans"
          >
            {retryLabel}
          </Button>
          {onBack && (
            <Button
              variant="secondary"
              size="lg"
              onClick={onBack}
              className="w-full sm:w-auto min-h-11 font-sans"
            >
              {backLabel}
            </Button>
          )}
        </div>

        {detail && (
          <details className="border border-hairline bg-booklet p-3">
            <summary className="min-h-6 font-mono-code text-xs font-bold text-pencil cursor-pointer">
              Technical detail
            </summary>
            <pre className="mt-2 whitespace-pre-wrap break-words font-mono-code text-xs text-muted">
              {detail}
            </pre>
          </details>
        )}
      </div>
    </div>
  );
}

/**
 * Keeps a single broken question or tool card from white-screening an in-progress exam.
 *
 * Everything a student enters is already persisted to IndexedDB, so recovering means reloading
 * the same route rather than losing the attempt. Without this boundary a single unexpected
 * `undefined` from an AI-generated spec would unmount the whole React tree.
 */
export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Unhandled UI error:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleBack = () => {
    window.location.assign('/app');
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="min-h-dvh bg-booklet p-4 sm:p-10 flex items-start justify-center">
        <ErrorCard
          title={this.props.title || 'Something went wrong while showing this screen'}
          description={
            this.props.description ||
            'Your answers and banks are saved in this browser, so nothing you entered is lost. Reloading this page should bring you back to where you were.'
          }
          detail={error.message}
          retryLabel="Reload this page"
          onRetry={this.handleReload}
          onBack={this.handleBack}
        />
      </div>
    );
  }
}
