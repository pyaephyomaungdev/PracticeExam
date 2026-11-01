import { describe, expect, it } from 'vitest';
import {
  parseImageDataUrl,
  sanitizeImages,
  sanitizeStudyChatRequest,
  toOpenRouterMessage,
  LIMITS
} from './studyChat';
import { HttpError } from './guards';

/**
 * Attachments are a cost and security boundary, so they are validated on the server even though
 * the client already downscales. A crafted request must not be able to send megabytes of pixels
 * or smuggle a non-image payload through an image field.
 */

// 1x1 transparent PNG — smallest valid image payload for these tests.
const PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const pngUrl = `data:image/png;base64,${PNG_BASE64}`;

describe('parseImageDataUrl', () => {
  it('parses a well-formed PNG data URL', () => {
    const parsed = parseImageDataUrl(pngUrl);
    expect(parsed?.mimeType).toBe('image/png');
    expect(parsed?.base64).toBe(PNG_BASE64);
    expect(parsed?.byteLength).toBe(Buffer.from(PNG_BASE64, 'base64').length);
  });

  it('accepts jpeg, webp and gif', () => {
    for (const mime of ['image/jpeg', 'image/webp', 'image/gif']) {
      expect(parseImageDataUrl(`data:${mime};base64,${PNG_BASE64}`)?.mimeType).toBe(mime);
    }
  });

  it('rejects non-image data URLs', () => {
    expect(parseImageDataUrl(`data:text/plain;base64,${PNG_BASE64}`)).toBeNull();
    expect(parseImageDataUrl('data:application/pdf;base64,AAAA')).toBeNull();
  });

  it('rejects an image type that is not on the allow list (e.g. svg)', () => {
    // SVG can carry script; it is never forwarded to the model.
    expect(parseImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toBeNull();
  });

  it('rejects remote URLs — only inline base64 is allowed', () => {
    expect(parseImageDataUrl('https://example.com/a.png')).toBeNull();
  });

  it('rejects non-base64 payloads', () => {
    expect(parseImageDataUrl('data:image/png,notbase64')).toBeNull();
  });

  it('rejects non-strings and empty input', () => {
    expect(parseImageDataUrl(null)).toBeNull();
    expect(parseImageDataUrl(undefined)).toBeNull();
    expect(parseImageDataUrl('')).toBeNull();
    expect(parseImageDataUrl(42)).toBeNull();
  });
});

describe('sanitizeImages', () => {
  it('keeps valid images', () => {
    const out = sanitizeImages([pngUrl, `data:image/jpeg;base64,${PNG_BASE64}`]);
    expect(out).toHaveLength(2);
    expect(out[0].mimeType).toBe('image/png');
  });

  it('drops invalid entries without failing the whole message', () => {
    const out = sanitizeImages([pngUrl, 'nonsense', 'data:text/html;base64,AAAA']);
    expect(out).toHaveLength(1);
  });

  it('caps the number of images per message', () => {
    const many = Array.from({ length: LIMITS.maxImagesPerMessage + 4 }, () => pngUrl);
    expect(sanitizeImages(many)).toHaveLength(LIMITS.maxImagesPerMessage);
  });

  it('stops once the total byte budget is reached', () => {
    // Each entry is padded so a handful exceeds the per-message byte budget.
    const big = `data:image/png;base64,${'A'.repeat(3 * 1024 * 1024)}`;
    const out = sanitizeImages([big, big, big, big]);
    expect(out.length).toBeLessThan(4);
    expect(out.length).toBeGreaterThan(0);
  });

  it('returns an empty list for non-arrays', () => {
    expect(sanitizeImages(undefined)).toEqual([]);
    expect(sanitizeImages('png')).toEqual([]);
    expect(sanitizeImages({})).toEqual([]);
  });
});

describe('sanitizeStudyChatRequest with images', () => {
  const base = {
    messages: [{ role: 'user', content: 'what is wrong with this?' }],
    context: { bankTitle: 'Bank' }
  };

  it('accepts a message with images', () => {
    const out = sanitizeStudyChatRequest({
      ...base,
      messages: [{ ...base.messages[0], images: [pngUrl] }]
    });
    expect(out.messages[0].images).toHaveLength(1);
  });

  it('omits the images key entirely when there are none', () => {
    const out = sanitizeStudyChatRequest(base);
    expect(out.messages[0].images).toBeUndefined();
  });

  it('keeps a message whose text is present but whose images are all invalid', () => {
    const out = sanitizeStudyChatRequest({
      ...base,
      messages: [{ ...base.messages[0], images: ['bogus'] }]
    });
    expect(out.messages).toHaveLength(1);
    expect(out.messages[0].images).toBeUndefined();
  });

  it('drops images attached to an assistant message', () => {
    const out = sanitizeStudyChatRequest({
      ...base,
      messages: [{ role: 'assistant', content: 'reply', images: [pngUrl] }]
    });
    expect(out.messages[0].images).toBeUndefined();
  });

  it('still rejects a request where every message is empty', () => {
    expect(() =>
      sanitizeStudyChatRequest({ messages: [{ role: 'user', content: '   ' }], context: {} })
    ).toThrow(HttpError);
  });
});

describe('toOpenRouterMessage', () => {
  it('keeps plain string content when no images are attached', () => {
    expect(toOpenRouterMessage({ role: 'user', content: 'hello' })).toEqual({
      role: 'user',
      content: 'hello'
    });
  });

  it('builds a text part plus one image part per image', () => {
    const message = toOpenRouterMessage({
      role: 'user',
      content: 'see attached',
      images: [
        { mimeType: 'image/png', base64: PNG_BASE64 },
        { mimeType: 'image/jpeg', base64: PNG_BASE64 }
      ]
    });

    expect(Array.isArray(message.content)).toBe(true);
    const parts = message.content as Array<Record<string, any>>;
    expect(parts).toHaveLength(3);
    expect(parts[0]).toEqual({ type: 'text', text: 'see attached' });
    expect(parts[1]).toEqual({
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${PNG_BASE64}` }
    });
    expect(parts[2].image_url.url.startsWith('data:image/jpeg;base64,')).toBe(true);
  });

  it('preserves the assistant role', () => {
    expect(toOpenRouterMessage({ role: 'assistant', content: 'ok' }).role).toBe('assistant');
  });
});
