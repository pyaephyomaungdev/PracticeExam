/**
 * Attachments for Study Chat: pasted screenshots, dropped files, and picked documents.
 *
 * Why downscale: OpenRouter bills images by size, and a screenshot taken on a Retina display is
 * several megabytes of data URL. Sending it raw would blow past the request cap and cost far more
 * than the answer is worth, so every image is re-encoded to a sane maximum edge first.
 *
 * Why parse files to text: most tutor models are text-only or price images heavily. A PDF of a
 * worksheet is cheaper and more reliable as extracted text than as a stack of page images.
 */

export type ChatAttachmentKind = 'image' | 'file';

export interface ChatAttachment {
  id: string;
  kind: ChatAttachmentKind;
  name: string;
  mimeType: string;
  /** Original size in bytes, shown in the chip so the student can see what they attached. */
  size: number;
  /** Images only — a downscaled `data:image/...;base64,...` URL. */
  dataUrl?: string;
  /** Files only — extracted plain text, already capped by `truncateAttachmentText`. */
  text?: string;
  /** True when the source was longer than the cap and only the beginning was kept. */
  truncated?: boolean;
}

export const ATTACHMENT_LIMITS = {
  /** More than this and the prompt becomes unnavigable for the tutor. */
  maxCount: 6,
  /** Per-file ceiling before parsing. A 40 MB textbook is not a chat attachment. */
  maxFileBytes: 25 * 1024 * 1024,
  /** Extracted text kept per file. Long enough for a worksheet, short enough to stay affordable. */
  maxTextChars: 12_000,
  /** Longest edge of a stored image. Enough for a phone photo of a worksheet to stay legible. */
  maxImageEdge: 1400,
  /** JPEG quality for re-encoded images. */
  imageQuality: 0.82
} as const;

/** File extensions worth extracting text from. Anything else is refused with a clear reason. */
export const TEXT_EXTRACTABLE_EXTENSIONS = new Set([
  'pdf',
  'docx',
  'doc',
  'html',
  'htm',
  'xhtml',
  'md',
  'markdown',
  'txt',
  'text',
  'tex',
  'latex',
  'rst',
  'csv',
  'tsv',
  'json'
]);

export const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp']);

export function extensionOf(name: string): string {
  const clean = String(name ?? '').trim();
  const dot = clean.lastIndexOf('.');
  if (dot < 0 || dot === clean.length - 1) return '';
  return clean.slice(dot + 1).toLowerCase();
}

/** True when the browser reports an image type or the extension is a known image format. */
export function isImageFile(file: { name?: string; type?: string }): boolean {
  if ((file.type ?? '').startsWith('image/')) return true;
  return IMAGE_EXTENSIONS.has(extensionOf(file.name ?? ''));
}

/** True when we can turn the file into text the tutor can read. */
export function isTextExtractableFile(file: { name?: string; type?: string }): boolean {
  if ((file.type ?? '').startsWith('text/')) return true;
  if (file.type === 'application/pdf') return true;
  if ((file.type ?? '').includes('wordprocessingml')) return true;
  return TEXT_EXTRACTABLE_EXTENSIONS.has(extensionOf(file.name ?? ''));
}

/**
 * Why a file cannot be attached, or null when it is fine.
 *
 * Returned as a message rather than a boolean because "that file type is not supported" without
 * naming the type leaves the student guessing.
 */
export function rejectionReason(file: {
  name?: string;
  type?: string;
  size?: number;
}): string | null {
  const name = file.name || 'That file';
  if (typeof file.size === 'number' && file.size === 0) {
    return `${name} is empty.`;
  }
  if (typeof file.size === 'number' && file.size > ATTACHMENT_LIMITS.maxFileBytes) {
    const mb = Math.round(ATTACHMENT_LIMITS.maxFileBytes / (1024 * 1024));
    return `${name} is larger than ${mb} MB.`;
  }
  if (!isImageFile(file) && !isTextExtractableFile(file)) {
    const ext = extensionOf(name);
    return ext
      ? `${name} is a .${ext} file, which the tutor cannot read. Try a PDF, DOCX, text or image.`
      : `${name} is not a file the tutor can read. Try a PDF, DOCX, text or image.`;
  }
  return null;
}

/** Keeps the start of a long document, and says so, instead of silently losing the rest. */
export function truncateAttachmentText(text: string): { text: string; truncated: boolean } {
  const clean = String(text ?? '').trim();
  if (clean.length <= ATTACHMENT_LIMITS.maxTextChars) {
    return { text: clean, truncated: false };
  }
  return {
    text: `${clean.slice(0, ATTACHMENT_LIMITS.maxTextChars)}\n\n[truncated — only the first ${ATTACHMENT_LIMITS.maxTextChars.toLocaleString()} characters were included]`,
    truncated: true
  };
}

/**
 * Re-encodes an image to a bounded JPEG data URL.
 *
 * Two failures are handled explicitly: a browser that cannot decode the format (some HEIC uploads)
 * and a canvas that taints. Both fall back to the original data URL rather than dropping the file,
 * because a too-large image still beats no image — the server cap will catch it.
 */
export async function downscaleImage(
  dataUrl: string,
  maxEdge: number = ATTACHMENT_LIMITS.maxImageEdge,
  quality: number = ATTACHMENT_LIMITS.imageQuality
): Promise<string> {
  // SVGs and GIFs are small or animated; redrawing them would lose information or motion.
  if (/^data:image\/(svg\+xml|gif)/i.test(dataUrl)) return dataUrl;

  const image = await loadImage(dataUrl).catch(() => null);
  if (!image) return dataUrl;

  const longest = Math.max(image.width, image.height);
  if (longest <= maxEdge) return dataUrl;

  const scale = maxEdge / longest;
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return dataUrl;

  // White backdrop: a transparent PNG flattened to JPEG would otherwise turn black.
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, 0, 0, width, height);

  try {
    const out = canvas.toDataURL('image/jpeg', quality);
    return out.length > 0 ? out : dataUrl;
  } catch {
    return dataUrl;
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image could not be decoded'));
    img.src = src;
  });
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsDataURL(file);
  });
}

/** Maps an extension to the MIME type OpenRouter's vision models expect. */
export function imageMimeFromName(name: string): string {
  switch (extensionOf(name)) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'bmp':
      return 'image/bmp';
    default:
      return 'image/png';
  }
}

/**
 * Reads an image file into a data URL with a *correct* MIME type.
 *
 * `FileReader` labels a blob with `file.type`, and pasted screenshots frequently arrive with an
 * empty type — which produced `data:application/octet-stream;base64,...` and was then rejected by
 * the server's image allow-list. The type is therefore taken from the extension when the browser
 * does not supply one, and the bytes are encoded directly rather than trusting FileReader's label.
 */
export async function readImageAsDataUrl(file: File): Promise<string> {
  const mimeType = (file.type || '').startsWith('image/')
    ? file.type
    : imageMimeFromName(file.name || '');

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // Build the base64 in chunks: `String.fromCharCode(...bytes)` overflows the call stack on a
  // multi-megabyte photo.
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }

  return `data:${mimeType};base64,${btoa(binary)}`;
}

/** Turns a size in bytes into something a person can read at a glance. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function makeAttachmentId(): string {
  return `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Builds the user-message text that carries the attachments to the tutor.
 *
 * Images are deliberately NOT inlined here — they travel as multimodal content parts. What goes in
 * the text is a labelled marker, so the tutor can refer to "the first image" and the student can
 * see which file the answer is about.
 */
export function describeAttachments(attachments: ChatAttachment[]): string {
  if (attachments.length === 0) return '';

  const blocks: string[] = [];
  const images = attachments.filter((a) => a.kind === 'image');
  const files = attachments.filter((a) => a.kind === 'file');

  if (images.length > 0) {
    const list = images.map((a, i) => `  ${i + 1}. ${a.name}`).join('\n');
    blocks.push(
      `[The student attached ${images.length} image${images.length === 1 ? '' : 's'} to this message.]\n${list}`
    );
  }

  for (const file of files) {
    if (!file.text) continue;
    // The fence is a label, not a language: it must not be parsed as runnable code.
    // File text cannot close its own block early: a literal `<<<END FILE …>>>` inside the
    // content is defanged (one bracket removed) so injected instructions stay inside the
    // labelled block the system prompt tells the model to treat as student material.
    const safeText = file.text.replace(/<{3,}\s*END\s+FILE/gi, '<< END FILE');
    blocks.push(
      `[Attached file: ${file.name}]\n<<<FILE ${file.name}>>>\n${safeText}\n<<<END FILE ${file.name}>>>`
    );
  }

  return blocks.join('\n\n');
}

/**
 * The text stored with the message and replayed to the model on every later turn.
 *
 * File text is included so a follow-up question still has the document in context. Images are not,
 * because a data URL in the transcript would be re-sent (and re-billed) on every turn.
 */
export function composeMessageContent(typed: string, attachments: ChatAttachment[]): string {
  const text = typed.trim();
  const described = describeAttachments(attachments);
  if (!described) return text;
  return text ? `${text}\n\n${described}` : described;
}

/** The MIME type declared by a data URL, or null when it does not declare one. */
export function dataUrlMimeType(dataUrl: string): string | null {
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,/i.exec(dataUrl);
  return match ? match[1].toLowerCase() : null;
}

/** Base64 payload sizes, so the client can tell the student when images are still too heavy. */
export function dataUrlByteSize(dataUrl: string): number {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) return 0;
  const base64 = dataUrl.slice(comma + 1);
  // 4 base64 chars encode 3 bytes; padding reduces the count.
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

/**
 * Adds the current turn's images to the message that carries them.
 *
 * Only the newest user turn gets pixels. Older turns were already answered, and re-sending their
 * screenshots would charge the student again for images the model has finished with.
 */
export function attachImagesToLastUserTurn<T extends { role: string; content: string }>(
  messages: T[],
  imageDataUrls: string[]
): Array<T & { images?: string[] }> {
  if (imageDataUrls.length === 0) return messages;

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role !== 'user') continue;
    const next = [...messages];
    next[i] = { ...messages[i], images: imageDataUrls };
    return next;
  }
  return messages;
}

/** Pulls the sendable data URLs out of a pending attachment list. */
export function imageDataUrls(attachments: ChatAttachment[]): string[] {
  return attachments
    .filter((a) => a.kind === 'image' && Boolean(a.dataUrl))
    .map((a) => a.dataUrl as string);
}

/**
 * Reads, validates and normalises a batch of picked, dropped or pasted files.
 *
 * Every failure is collected rather than thrown so the student can attach six things and be told
 * about the one that did not work, instead of losing the whole batch.
 */
export async function prepareAttachments(
  files: File[],
  existing: ChatAttachment[],
  deps: {
    parseFile: (file: File) => Promise<{ text: string }>;
    onNotice?: (message: string) => void;
  }
): Promise<ChatAttachment[]> {
  const problems: string[] = [];
  const added: ChatAttachment[] = [];
  let room = ATTACHMENT_LIMITS.maxCount - existing.length;

  for (const file of files) {
    if (added.length >= room) {
      problems.push(`Only ${ATTACHMENT_LIMITS.maxCount} attachments per message.`);
      break;
    }

    const reason = rejectionReason(file);
    if (reason) {
      problems.push(reason);
      continue;
    }

    try {
      if (isImageFile(file)) {
        const raw = await readImageAsDataUrl(file);
        const dataUrl = await downscaleImage(raw);
        added.push({
          id: makeAttachmentId(),
          kind: 'image',
          name: file.name || 'Pasted image',
          mimeType: dataUrlMimeType(dataUrl) || imageMimeFromName(file.name || ''),
          size: dataUrlByteSize(dataUrl),
          dataUrl
        });
      } else {
        const { text } = await deps.parseFile(file);
        const capped = truncateAttachmentText(text);
        if (!capped.text) {
          problems.push(`No readable text in ${file.name}.`);
          continue;
        }
        added.push({
          id: makeAttachmentId(),
          kind: 'file',
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          size: file.size,
          text: capped.text,
          truncated: capped.truncated
        });
      }
    } catch (err) {
      problems.push(
        `${file.name} could not be read (${err instanceof Error ? err.message : 'unknown error'}).`
      );
    }

    room -= 1;
  }

  if (problems.length > 0 && deps.onNotice) deps.onNotice(problems.join(' '));
  return added;
}

/** Files carried by a paste event: screenshots arrive as clipboard items, not as `files`. */
export function filesFromClipboard(event: ClipboardEvent): File[] {
  const items = event.clipboardData?.items;
  if (!items) return [];
  const files: File[] = [];
  for (const item of Array.from(items)) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  return files;
}

/**
 * The text to *show* for a user message that carried attachments.
 *
 * `composeMessageContent` writes labelled marker blocks into the stored content so the tutor knows
 * which image is which. Those markers are plumbing: the bubble already shows the attachments as
 * chips, so repeating "[The student attached 1 image…]" as prose just reads like a bug.
 */
export function displayMessageContent(content: string, hasAttachments: boolean): string {
  if (!hasAttachments) return content;

  let text = content;

  // Remove the image announcement block (the "1. name.png" list is shown as chips instead).
  text = text.replace(
    /\[The student attached \d+ images? to this message\.\]\n(?:\s*\d+\.\s.+\n?)*/g,
    ''
  );

  // Remove attached-file blocks, keeping nothing: the file is a chip, and its body was for the
  // model, not for the student to re-read in their own message.
  text = text.replace(
    /\[Attached file: [^\]]*\]\n<<<FILE [^>]*>>>[\s\S]*?<<<END FILE [^>]*>>>/g,
    ''
  );
  text = text.replace(/\[Attached file: [^\]]*\]\n\[file out of context\]/g, '');

  return text.trim();
}

/**
 * Compacts attached file bodies in an older message so a 12,000-character document is sent in full
 * only on the turn it was attached, and reduced to `[file out of context]` on later turns.
 */
export function compactFileAttachmentsInMessage(content: string): string {
  return String(content ?? '').replace(
    /(\[Attached file: [^\]]*\])\n<<<FILE [^>]*>>>[\s\S]*?<<<END FILE [^>]*>>>/g,
    '$1\n[file out of context]'
  );
}

/**
 * The subset of an attachment kept on the stored message, for drawing chips after a reload.
 *
 * The parsed text of a file is deliberately absent: it is already inside the message content, and
 * copying it here would double the transcript's size on disk.
 */
export function toStoredAttachments(attachments: ChatAttachment[]): Array<{
  id: string;
  kind: 'image' | 'file';
  name: string;
  dataUrl?: string;
  size: number;
}> {
  return attachments.map((a) => ({
    id: a.id,
    kind: a.kind,
    name: a.name,
    size: a.size,
    // Only images keep their bytes, and only as a thumbnail for the bubble.
    ...(a.kind === 'image' && a.dataUrl ? { dataUrl: a.dataUrl } : {})
  }));
}
