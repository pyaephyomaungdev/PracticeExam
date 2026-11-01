import React, { useRef } from 'react';
import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react';
import { ATTACHMENT_LIMITS, formatBytes, type ChatAttachment } from '../lib/chatAttachments';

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
          className="group relative flex items-center gap-1.5 pl-1 pr-1.5 py-1 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] max-w-[220px]"
        >
          {attachment.kind === 'image' && attachment.dataUrl ? (
            <img
              src={attachment.dataUrl}
              alt=""
              className="w-7 h-7 object-cover border border-[#D4D4D8] shrink-0"
            />
          ) : (
            <span className="w-7 h-7 grid place-items-center bg-white border border-[#D4D4D8] shrink-0">
              <FileText className="w-3.5 h-3.5 text-[#52525B]" />
            </span>
          )}

          <span className="min-w-0">
            <span className="block font-mono-code text-[10px] font-bold text-[#18181B] truncate">
              {attachment.name}
            </span>
            <span className="block font-mono-code text-[10px] text-[#71717A]">
              {formatBytes(attachment.size)}
              {attachment.truncated ? ' · truncated' : ''}
            </span>
          </span>

          <button
            type="button"
            onClick={() => onRemove(attachment.id)}
            aria-label={`Remove ${attachment.name}`}
            title="Remove"
            className="ml-auto p-0.5 text-[#71717A] hover:text-[#B91C1C] cursor-pointer shrink-0"
          >
            <X className="w-3 h-3" />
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
            ? 'w-full h-7 px-2 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] hover:bg-[#FDF2F8] disabled:opacity-40 font-mono-code text-[10px] font-bold text-[#18181B] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all'
            : 'h-7 px-2 bg-white border border-[#18181B] shadow-[2px_2px_0px_#18181B] active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#18181B] hover:bg-[#FDF2F8] disabled:opacity-40 text-[#18181B] inline-flex items-center gap-1 cursor-pointer transition-all shrink-0'
        }
      >
        <Paperclip className="w-3.5 h-3.5" />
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
    <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center bg-[#FDF2F8]/92 border-2 border-dashed border-[#BE185D]">
      <div className="text-center">
        <ImageIcon className="w-5 h-5 text-[#BE185D] mx-auto mb-1" />
        <div className="font-mono-code text-[11px] font-bold text-[#9D174D]">
          Drop to attach
        </div>
        <div className="font-mono-code text-[10px] text-[#52525B]">
          Images, PDF, DOCX or text
        </div>
      </div>
    </div>
  );
};
