import React from 'react';
import { CheckCircle2, Info, RefreshCw } from 'lucide-react';
import { applyUpdate, useOfflineStatus } from '../lib/serviceWorker';
import { Button, Spinner } from './ui';

/**
 * One plain line that tells the student whether this device can open the app with no internet.
 * Neutral ink on purpose: emerald is reserved for grading, amber for "action required".
 */
export const OfflineReadyStatus: React.FC<{ className?: string }> = ({ className = '' }) => {
  const status = useOfflineStatus();

  let icon: React.ReactNode;
  let title: string;
  let detail: string;
  switch (status) {
    case 'ready':
      icon = <CheckCircle2 className="w-4 h-4 text-ink shrink-0 mt-0.5" aria-hidden />;
      title = 'Ready to use offline on this device';
      detail = 'Your banks and exams open without internet.';
      break;
    case 'installing':
      icon = <Spinner className="w-4 h-4 text-ink shrink-0 mt-0.5" />;
      title = 'Saving the app for offline use…';
      detail = 'Keep this page open for a minute while you are online.';
      break;
    case 'update-ready':
      icon = <RefreshCw className="w-4 h-4 text-ink shrink-0 mt-0.5" aria-hidden />;
      title = 'A new version is ready';
      detail = 'Reload to use it. Your banks and answers stay on this device.';
      break;
    case 'error':
      icon = <Info className="w-4 h-4 text-ink shrink-0 mt-0.5" aria-hidden />;
      title = "Offline use couldn't be set up";
      detail = 'Reload the page on a good connection to try again. Your banks are still saved.';
      break;
    default:
      icon = <Info className="w-4 h-4 text-ink shrink-0 mt-0.5" aria-hidden />;
      title = "This browser can't keep the app for offline use";
      detail = 'Your banks are still saved on this device, but opening the app needs internet.';
  }

  return (
    <div
      role="status"
      className={`flex flex-wrap items-start justify-between gap-3 p-3 bg-booklet border border-hairline ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {icon}
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink">{title}</p>
          <p className="text-sm text-pencil">{detail}</p>
        </div>
      </div>
      {status === 'update-ready' && (
        <Button variant="secondary" size="sm" onClick={applyUpdate} className="w-full sm:w-auto">
          Reload now
        </Button>
      )}
    </div>
  );
};
