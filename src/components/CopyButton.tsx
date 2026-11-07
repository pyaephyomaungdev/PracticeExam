import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

/**
 * Copy-to-clipboard button with a brief "Copied" state.
 *
 * Lives in its own module because both the chat renderer and the artefact views need it, and
 * importing it from either would create a cycle between those two components.
 */
export const CopyButton: React.FC<{
  text: string;
  label?: string;
  title?: string;
  className?: string;
}> = ({ text, label, title, className = '' }) => {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        // Older Safari / insecure contexts have no async clipboard API.
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard can be blocked by permissions; leaving the text selectable is enough.
    }
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      title={title ?? 'Copy to clipboard'}
      aria-label={title ?? 'Copy to clipboard'}
      className={`min-h-6 min-w-6 justify-center inline-flex items-center gap-1 font-mono-code text-caption font-bold cursor-pointer transition-colors ${
        copied ? 'text-emerald' : 'text-muted hover:text-ink'
      } ${className}`}
    >
      {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
      {label !== undefined && <span>{copied ? 'Copied' : label}</span>}
    </button>
  );
};
