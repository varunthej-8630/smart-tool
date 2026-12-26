import { describe, expect, it } from 'vitest';
import {
  compositeRgbaOntoWhite,
  computeScaledDimensions,
  hasTransparentPixels,
  isSmartToolsError,
  prepareImageForProcessing,
  SmartToolsError,
  type QualityResultStatus,
} from '../../src/index.js';

describe('image preparation helpers & error contracts (M2)', () => {
  it('scales down preserving aspect ratio without ever upscaling', () => {
    expect(computeScaledDimensions(4000, 3000, 2480)).toEqual({ width: 2480, height: 1860 });
    expect(computeScaledDimensions(3000, 4000, 1024)).toEqual({ width: 768, height: 1024 });
    // Never upscales smaller inputs
    expect(computeScaledDimensions(640, 480, 1024)).toEqual({ width: 640, height: 480 });
    expect(computeScaledDimensions(1800, 1200, 2480)).toEqual({ width: 1800, height: 1200 });
    expect(computeScaledDimensions(1024, 1024, 1024)).toEqual({ width: 1024, height: 1024 });
  });

  it('rejects non-positive scaling dimensions', () => {
    expect(() => computeScaledDimensions(0, 100, 1024)).toThrow(SmartToolsError);
    expect(() => computeScaledDimensions(100, 100, 0)).toThrow(SmartToolsError);
  });

  it('detects and composites PNG transparency onto solid white', () => {
    const rgba = new Uint8ClampedArray([
      0, 0, 0, 0,         // fully transparent -> white (255, 255, 255, 255)
      255, 0, 0, 128,     // ~50% red -> blended with white
      10, 20, 30, 255,    // opaque -> untouched
    ]);
    expect(hasTransparentPixels(rgba)).toBe(true);
    compositeRgbaOntoWhite(rgba);
    expect(hasTransparentPixels(rgba)).toBe(false);
    expect(Array.from(rgba.slice(0, 4))).toEqual([255, 255, 255, 255]);
    expect(rgba[4]).toBe(255);
    expect(rgba[5]).toBeGreaterThanOrEqual(126);
    expect(rgba[5]).toBeLessThanOrEqual(128);
    expect(rgba[6]).toBeGreaterThanOrEqual(126);
    expect(rgba[6]).toBeLessThanOrEqual(128);
    expect(rgba[7]).toBe(255);
    expect(Array.from(rgba.slice(8, 12))).toEqual([10, 20, 30, 255]);
  });

  it('keeps cancellation, unsupported, and processing errors distinct from quality fallback', () => {
    const statuses: QualityResultStatus[] = [
      'enhanced',
      'enhanced_no_crop',
      'already_good',
      'fallback_original',
    ];
    expect(statuses).toHaveLength(4);

    const aborted = new SmartToolsError('ABORTED', 'cancelled', 'Cancelled by user');
    expect(isSmartToolsError(aborted)).toBe(true);
    expect(aborted.category).toBe('cancelled');
    expect(aborted.code).toBe('ABORTED');

    const unsupported = new SmartToolsError('UNSUPPORTED_FORMAT', 'unsupported', 'PDF unsupported');
    expect(unsupported.category).toBe('unsupported');
  });

  it('returns ABORTED cleanly when AbortSignal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const dummy = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    await expect(prepareImageForProcessing(dummy, { signal: controller.signal })).rejects.toMatchObject({
      code: 'ABORTED',
      category: 'cancelled',
    });
  });

  it('reports UNSUPPORTED_CAPABILITY cleanly in Node without crashing', async () => {
    const dummy = new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpeg' });
    await expect(prepareImageForProcessing(dummy)).rejects.toMatchObject({
      code: 'UNSUPPORTED_CAPABILITY',
      category: 'unsupported',
    });
  });
});
