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

  const name = title ?? 'Copy to clipboard';
  return (
    <>
      {/* With a visible label, the label is the accessible name: aria-label="Copy this code"
          next to a visible "Copied" failed label-in-name. Icon-only buttons keep the title as
          their name. */}
      <button
        type="button"
        onClick={() => void copy()}
        title={name}
        aria-label={label === undefined ? name : undefined}
        className={`min-h-6 min-w-6 justify-center inline-flex items-center gap-1 font-mono-code text-xs font-bold cursor-pointer transition-colors ${
          copied ? 'text-ink' : 'text-muted hover:text-ink'
        } ${className}`}
      >
        {copied ? (
          <Check className="w-3 h-3" aria-hidden />
        ) : (
          <Copy className="w-3 h-3" aria-hidden />
        )}
        {label !== undefined && <span>{copied ? 'Copied' : label}</span>}
      </button>
      {/* Screen readers do not announce a label change on a focused button. */}
      <span className="sr-only" role="status">
        {copied ? 'Copied to clipboard' : ''}
      </span>
    </>
  );
};
