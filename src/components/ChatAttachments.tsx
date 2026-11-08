import React, { useRef } from 'react';
import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react';
import { ATTACHMENT_LIMITS, formatBytes, type ChatAttachment } from '../lib/chatAttachments';
import { scriptAttrs } from '../lib/lang';

/**
 * Pending attachments shown above the composer.
 *
 * Kept as a separate component because the chips are the only place that knows how an attachment
 * should be summarised: an image shows a thumbnail (so the student confirms they pasted the right
 * screenshot), a file shows its name and size plus a truncation warning.
 */
export const AttachmentChips: React.FC<{
  attachments: ChatAttachment[];
  onRemove: (id: string) => void;
}> = ({ attachments, onRemove }) => {
  if (attachments.length === 0) return null;

  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Attached files">
      {attachments.map((attachment) => (
        <li
          key={attachment.id}
          className="group relative flex items-center gap-1.5 pl-1 pr-1 py-1 bg-white border border-ink shadow-tack max-w-full sm:max-w-[260px]"
        >
          {attachment.kind === 'image' && attachment.dataUrl ? (
            <img
              src={attachment.dataUrl}
              alt=""
              className="w-7 h-7 object-cover border border-hairline shrink-0"
            />
          ) : (
            <span className="w-7 h-7 grid place-items-center bg-white border border-hairline shrink-0">
              <FileText className="w-3.5 h-3.5 text-muted" aria-hidden />
            </span>
          )}

          {/* File names have no spaces to break at: wrap anywhere instead of cutting them off,
              so the student can check they attached the right file. */}
          <span className="min-w-0">
            <span
              {...scriptAttrs(attachment.name)}
              className="block font-mono-code text-xs font-bold text-ink [overflow-wrap:anywhere]"
            >
              {attachment.name}
            </span>
            <span className="block font-mono-code text-xs text-muted">
              {formatBytes(attachment.size)}
              {attachment.truncated ? ' · only the first part is sent' : ''}
            </span>
          </span>

          <button
            type="button"
            onClick={() => onRemove(attachment.id)}
            aria-label={`Remove ${attachment.name}`}
            title="Remove"
            className="ml-auto min-h-6 min-w-6 inline-flex items-center justify-center text-muted hover:text-crimson cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
};

/**
 * The attach button. A hidden file input is deliberately used instead of the File System Access
 * API: the student wants to add one worksheet, not hand the page a directory.
 */
export const AttachButton: React.FC<{
  onFiles: (files: File[]) => void;
  disabled?: boolean;
  full?: boolean;
  /**
   * False when the selected model cannot read images. The file dialog then offers documents only —
   * letting a student pick a screenshot that will be silently rejected is worse than not offering
   * it at all.
   */
  acceptsImages?: boolean;
}> = ({ onFiles, disabled = false, full = false, acceptsImages = true }) => {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        accept={
          acceptsImages
            ? 'image/*,.pdf,.docx,.txt,.md,.markdown,.csv,.tex,.html,.json'
            : '.pdf,.docx,.txt,.md,.markdown,.csv,.tex,.html,.json'
        }
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          if (files.length > 0) onFiles(files);
          // Clear so picking the same file twice still fires a change event.
          event.target.value = '';
        }}
      />
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        title={
          acceptsImages
            ? `Attach files (max ${ATTACHMENT_LIMITS.maxCount})`
            : 'Attach a document — this model cannot read images'
        }
        aria-label="Attach files"
        className={
          full
            ? 'w-full h-7 px-2 bg-white border border-ink shadow-tack active:shadow-press active:translate-x-[1px] active:translate-y-[1px] hover:bg-magenta-tint disabled:opacity-40 disabled:cursor-not-allowed font-mono-code text-xs font-bold text-ink inline-flex items-center justify-center gap-1.5 cursor-pointer transition-[background-color,box-shadow,transform] motion-reduce:transition-none'
            : 'h-11 min-w-11 sm:h-7 sm:min-w-7 px-2 bg-white border border-ink shadow-tack active:shadow-press active:translate-x-[1px] active:translate-y-[1px] hover:bg-magenta-tint disabled:opacity-40 disabled:cursor-not-allowed text-ink inline-flex items-center justify-center gap-1 cursor-pointer transition-[background-color,box-shadow,transform] motion-reduce:transition-none shrink-0'
        }
      >
        <Paperclip className="w-3.5 h-3.5" aria-hidden />
        {full ? 'Attach' : null}
      </button>
    </>
  );
};

/**
 * Overlay shown while files are dragged over the composer.
 *
 * `pointer-events-none` matters: the overlay must not swallow the drop or the dragleave that
 * clears it, which would leave the panel stuck in its highlighted state.
 */
export const DropHint: React.FC<{ active: boolean }> = ({ active }) => {
  if (!active) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-magenta-tint/92 border-2 border-dashed border-magenta">
      <div className="text-center">
        <ImageIcon className="w-5 h-5 text-magenta mx-auto mb-1" />
        <div className="font-mono-code text-xs font-bold text-magenta-deep">Drop to attach</div>
        <div className="font-mono-code text-xs text-muted">Images, PDF, DOCX or text</div>
      </div>
    </div>
  );
};
