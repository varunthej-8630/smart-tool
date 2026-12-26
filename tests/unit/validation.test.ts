import { describe, expect, it, vi } from 'vitest';
import {
  isSmartToolsError,
  SmartToolsError,
  validateImageBytes,
  validateImageInput,
} from '../../src/index.js';

function makeMinimalJpeg(width: number, height: number, sofMarker = 0xc0, withFillBytes = false): Uint8Array {
  const bytes: number[] = [0xff, 0xd8];
  if (withFillBytes) {
    bytes.push(0xff, 0xff, 0xff);
  }
  bytes.push(
    0xff, sofMarker,
    0x00, 0x0b, // length 11
    0x08,       // precision
    (height >>> 8) & 0xff, height & 0xff,
    (width >>> 8) & 0xff, width & 0xff,
    0x01,       // 1 component
    0x01, 0x11, 0x00,
    0xff, 0xda, // SOS
    0xff, 0xd9, // EOI
  );
  return new Uint8Array(bytes);
}

function makeMinimalPng(width: number, height: number, colorType = 2, bitDepth = 8, includeTrns = false): Uint8Array {
  const parts: number[] = [
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // signature
    0x00, 0x00, 0x00, 0x0d, // IHDR length = 13
    0x49, 0x48, 0x44, 0x52, // "IHDR"
    (width >>> 24) & 0xff, (width >>> 16) & 0xff, (width >>> 8) & 0xff, width & 0xff,
    (height >>> 24) & 0xff, (height >>> 16) & 0xff, (height >>> 8) & 0xff, height & 0xff,
    bitDepth,
    colorType,
    0x00, 0x00, 0x00,       // compression, filter, interlace
    0x00, 0x00, 0x00, 0x00, // dummy CRC
  ];
  if (includeTrns) {
    parts.push(
      0x00, 0x00, 0x00, 0x01, // length 1
      0x74, 0x52, 0x4e, 0x53, // "tRNS"
      0x00,
      0x00, 0x00, 0x00, 0x00, // dummy CRC
    );
  }
  return new Uint8Array(parts);
}

function expectSmartToolsError(fn: () => unknown, code: string, category: string) {
  try {
    fn();
    throw new Error(`Expected SmartToolsError(${code})`);
  } catch (err) {
    expect(isSmartToolsError(err)).toBe(true);
    const ste = err as SmartToolsError;
    expect(ste.code).toBe(code);
    expect(ste.category).toBe(category);
  }
}

describe('validation (M2)', () => {
  it('accepts valid baseline (SOF0) and progressive (SOF2) JPEGs including fill bytes', () => {
    const baseline = makeMinimalJpeg(1600, 1200, 0xc0, true);
    const res1 = validateImageBytes(baseline, { fileName: 'doc.jpg', declaredMimeType: 'image/jpeg' });
    expect(res1.format).toBe('jpeg');
    expect(res1.width).toBe(1600);
    expect(res1.height).toBe(1200);
    expect(res1.pixelCount).toBe(1_920_000);

    const progressive = makeMinimalJpeg(2000, 1500, 0xc2, false);
    const res2 = validateImageBytes(progressive, { fileName: 'scan.jpeg', declaredMimeType: 'image/jpeg' });
    expect(res2.format).toBe('jpeg');
    expect(res2.width).toBe(2000);
    expect(res2.height).toBe(1500);
  });

  it('accepts valid PNGs and detects alpha / palette tRNS', () => {
    const rgb = validateImageBytes(makeMinimalPng(800, 600, 2, 8), { fileName: 'a.png', declaredMimeType: 'image/png' });
    expect(rgb.format).toBe('png');
    expect(rgb.pngHasAlphaChannel).toBe(false);

    const rgba = validateImageBytes(makeMinimalPng(800, 600, 6, 8));
    expect(rgba.pngHasAlphaChannel).toBe(true);

    const paletteTrns = validateImageBytes(makeMinimalPng(800, 600, 3, 8, true));
    expect(paletteTrns.pngHasAlphaChannel).toBe(true);
  });

  it('rejects empty files', () => {
    expectSmartToolsError(() => validateImageBytes(new Uint8Array(0)), 'EMPTY_FILE', 'validation');
  });

  it('rejects unsupported formats even with spoofed .jpg extension and MIME', () => {
    const pdfBytes = new TextEncoder().encode('%PDF-1.7 fake document');
    expectSmartToolsError(
      () => validateImageBytes(pdfBytes, { fileName: 'invoice.jpg', declaredMimeType: 'image/jpeg' }),
      'UNSUPPORTED_FORMAT',
      'unsupported',
    );
    const webpBytes = new TextEncoder().encode('RIFF\x00\x00\x00\x00WEBPVP8 ');
    expectSmartToolsError(
      () => validateImageBytes(webpBytes, { fileName: 'photo.png', declaredMimeType: 'image/png' }),
      'UNSUPPORTED_FORMAT',
      'unsupported',
    );
  });

  it('emits mismatch warnings when real JPEG has wrong extension or MIME', () => {
    const jpg = makeMinimalJpeg(640, 480);
    const res = validateImageBytes(jpg, { fileName: 'photo.png', declaredMimeType: 'image/png' });
    expect(res.format).toBe('jpeg');
    expect(res.warnings.map((w) => w.code)).toContain('EXTENSION_MISMATCH');
    expect(res.warnings.map((w) => w.code)).toContain('MIME_TYPE_MISMATCH');
  });

  it('rejects oversized files BEFORE reading full Blob contents', async () => {
    const fakeLargeBlob = {
      size: 25 * 1024 * 1024,
      type: 'image/jpeg',
      slice: vi.fn(),
    } as unknown as Blob;

    await expect(validateImageInput(fakeLargeBlob)).rejects.toMatchObject({
      code: 'IMAGE_TOO_LARGE',
      category: 'validation',
    });
    expect(fakeLargeBlob.slice).not.toHaveBeenCalled();
  });

  it('enforces provisional 16 MP mobile and 32 MP desktop limits and host overrides', () => {
    // 5000 x 4000 = 20 MP (exceeds mobile 16 MP, allowed on desktop 32 MP)
    const img20mp = makeMinimalPng(5000, 4000, 2, 8);
    expectSmartToolsError(
      () => validateImageBytes(img20mp, { limits: { deviceClass: 'mobile' } }),
      'PIXEL_LIMIT_EXCEEDED',
      'validation',
    );
    expect(validateImageBytes(img20mp, { limits: { deviceClass: 'desktop' } }).pixelCount).toBe(20_000_000);

    // 6000 x 6000 = 36 MP (exceeds desktop 32 MP)
    const img36mp = makeMinimalPng(6000, 6000, 2, 8);
    expectSmartToolsError(
      () => validateImageBytes(img36mp, { limits: { deviceClass: 'desktop' } }),
      'PIXEL_LIMIT_EXCEEDED',
      'validation',
    );

    // Host override allows 40 MP
    expect(
      validateImageBytes(img36mp, { limits: { deviceClass: 'desktop', maxDesktopPixels: 40_000_000 } }).pixelCount,
    ).toBe(36_000_000);
  });

  it('rejects zero dimensions and huge integer-overflow dimensions safely', () => {
    expectSmartToolsError(
      () => validateImageBytes(makeMinimalPng(0, 100)),
      'INVALID_DIMENSIONS',
      'validation',
    );
    expectSmartToolsError(
      () => validateImageBytes(makeMinimalPng(0xffffffff, 0xffffffff)),
      'PIXEL_LIMIT_EXCEEDED',
      'validation',
    );
    expectSmartToolsError(
      () => validateImageBytes(makeMinimalJpeg(100, 0)),
      'INVALID_DIMENSIONS',
      'validation',
    );
  });

  it('rejects malformed JPEG segment lengths and truncated headers', () => {
    // Segment length < 2
    const badLen = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x01, 0x00, 0xff, 0xd9]);
    expectSmartToolsError(() => validateImageBytes(badLen), 'MALFORMED_SEGMENT', 'validation');

    // Segment extending beyond buffer
    const oob = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x40, 0x01, 0x02]);
    expectSmartToolsError(() => validateImageBytes(oob), 'CORRUPT_IMAGE', 'validation');

    // Missing marker prefix after a valid APP0 segment
    const garbage = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02, 0x12, 0x34]);
    expectSmartToolsError(() => validateImageBytes(garbage), 'MALFORMED_SEGMENT', 'validation');

    // Truncated PNG
    const truncPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expectSmartToolsError(() => validateImageBytes(truncPng), 'CORRUPT_IMAGE', 'validation');

    // Invalid PNG colorType/bitDepth combo
    expectSmartToolsError(() => validateImageBytes(makeMinimalPng(100, 100, 2, 1)), 'CORRUPT_IMAGE', 'validation');
  });

  it('does not mutate original input bytes', () => {
    const jpg = makeMinimalJpeg(800, 600);
    const snapshot = jpg.slice();
    validateImageBytes(jpg);
    expect(jpg).toEqual(snapshot);
  });
});
