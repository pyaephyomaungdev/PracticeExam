import React from 'react';
import { AlertTriangle } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  /** Shown above the technical detail so the student knows what happened to their work. */
  title?: string;
  description?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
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
      <div className="min-h-dvh bg-booklet p-6 sm:p-10 flex items-start justify-center">
        <div className="w-full max-w-2xl border-2 border-ink shadow-lift bg-white">
          <div className="px-4 sm:px-6 py-3.5 bg-ink text-booklet flex items-center gap-2.5">
            <span
              className="w-6 h-6 bg-crimson text-white flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
            </span>
            <h1 className="font-serif-exam text-base sm:text-lg font-bold text-booklet">
              {this.props.title || 'Something went wrong while rendering this screen'}
            </h1>
          </div>

          <div className="p-4 sm:p-6 space-y-4">
            <p className="text-sm text-ink leading-relaxed">
              {this.props.description ||
                'Your answers and banks are saved in this browser, so nothing you entered is lost. Reloading this page should bring you back to where you were.'}
            </p>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={this.handleReload}
                className="px-4 py-2 bg-ink hover:bg-pencil border border-ink shadow-[2px_2px_0px_#BE185D] text-white font-mono-code text-xs font-bold cursor-pointer transition-colors"
              >
                Reload this page
              </button>
              <button
                type="button"
                onClick={this.handleBack}
                className="px-4 py-2 bg-white border border-ink shadow-tack hover:bg-booklet font-mono-code text-xs font-bold text-ink cursor-pointer transition-colors"
              >
                Back to my banks
              </button>
            </div>

            <details className="border border-hairline bg-booklet p-3">
              <summary className="font-mono-code text-xs font-bold text-pencil cursor-pointer">
                Technical detail
              </summary>
              <pre className="mt-2 whitespace-pre-wrap break-words font-mono-code text-xs text-muted">
                {error.message}
              </pre>
            </details>
          </div>
        </div>
      </div>
    );
  }
}
