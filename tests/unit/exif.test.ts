import { describe, expect, it } from 'vitest';
import {
  applyExifOrientationToRgba,
  buildExifApp1Segment,
  getExifTransform,
  injectExifOrientationIntoJpeg,
  parseJpegExifOrientation,
  type ExifOrientation,
} from '../../src/exif.js';

function makeBaseJpeg(width = 40, height = 30): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b, 0x08,
    (height >>> 8) & 0xff, height & 0xff,
    (width >>> 8) & 0xff, width & 0xff,
    0x01, 0x01, 0x11, 0x00,
    0xff, 0xda, 0xff, 0xd9,
  ]);
}

function applyAffineMatrixToPoint(
  matrix: readonly [number, number, number, number, number, number],
  x: number,
  y: number,
): [number, number] {
  const [a, b, c, d, e, f] = matrix;
  return [a * x + c * y + e, b * x + d * y + f];
}

function makeAsymmetric2x2(): Uint8ClampedArray {
  // 2x2 image: TL=Red, TR=Green, BL=Blue, BR=White
  return new Uint8ClampedArray([
    255, 0, 0, 255,   0, 255, 0, 255,
    0, 0, 255, 255,   255, 255, 255, 255,
  ]);
}

function pixelAt(buf: Uint8ClampedArray, w: number, x: number, y: number): [number, number, number] {
  const idx = (y * w + x) * 4;
  return [buf[idx]!, buf[idx + 1]!, buf[idx + 2]!];
}

const RED: [number, number, number] = [255, 0, 0];
const GREEN: [number, number, number] = [0, 255, 0];
const BLUE: [number, number, number] = [0, 0, 255];
const WHITE: [number, number, number] = [255, 255, 255];

describe('EXIF orientation parser & transforms (M2)', () => {
  const allOrientations: ExifOrientation[] = [1, 2, 3, 4, 5, 6, 7, 8];

  it.each(allOrientations)('parses orientation %i in both little-endian (II) and big-endian (MM)', (ori) => {
    const base = makeBaseJpeg();
    const bigJpg = injectExifOrientationIntoJpeg(base, ori, 'big');
    const littleJpg = injectExifOrientationIntoJpeg(base, ori, 'little');

    const resBig = parseJpegExifOrientation(bigJpg);
    expect(resBig.found).toBe(true);
    expect(resBig.orientation).toBe(ori);
    expect(resBig.endianness).toBe('big');
    expect(resBig.hasDuplicateOrientation).toBe(false);

    const resLittle = parseJpegExifOrientation(littleJpg);
    expect(resLittle.found).toBe(true);
    expect(resLittle.orientation).toBe(ori);
    expect(resLittle.endianness).toBe('little');
    expect(resLittle.hasDuplicateOrientation).toBe(false);
  });

  it('handles missing EXIF orientation safely', () => {
    const res = parseJpegExifOrientation(makeBaseJpeg());
    expect(res.found).toBe(false);
    expect(res.orientation).toBe(1);
    expect(res.warnings.map((w) => w.code)).toContain('EXIF_MISSING');
  });

  it('handles duplicate EXIF APP1 orientation entries (first valid wins)', () => {
    const base = makeBaseJpeg();
    const seg1 = buildExifApp1Segment(6, 'big');
    const seg2 = buildExifApp1Segment(3, 'little');
    const combined = new Uint8Array(base.length + seg1.length + seg2.length);
    combined.set(base.subarray(0, 2), 0);
    combined.set(seg1, 2);
    combined.set(seg2, 2 + seg1.length);
    combined.set(base.subarray(2), 2 + seg1.length + seg2.length);

    const res = parseJpegExifOrientation(combined);
    expect(res.found).toBe(true);
    expect(res.orientation).toBe(6);
    expect(res.hasDuplicateOrientation).toBe(true);
    expect(res.warnings.map((w) => w.code)).toContain('EXIF_DUPLICATE_ORIENTATION');
  });

  it('handles truncated, invalid-endian, bad-magic, and out-of-range EXIF safely', () => {
    // Truncated APP1 segment
    const trunc = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
    const r1 = parseJpegExifOrientation(trunc);
    expect(r1.orientation).toBe(1);
    expect(r1.found).toBe(false);
    expect(r1.warnings.map((w) => w.code)).toContain('EXIF_TRUNCATED_OR_INVALID');

    // Invalid orientation value (9)
    const badVal = injectExifOrientationIntoJpeg(makeBaseJpeg(), 1, 'big');
    badVal[2 + 29] = 9;
    const r2 = parseJpegExifOrientation(badVal);
    expect(r2.orientation).toBe(1);
    expect(r2.found).toBe(false);
    expect(r2.warnings.map((w) => w.code)).toContain('EXIF_TRUNCATED_OR_INVALID');

    // Invalid TIFF byte-order marker ("XX")
    const badEndian = injectExifOrientationIntoJpeg(makeBaseJpeg(), 6, 'big');
    badEndian[2 + 10] = 0x58;
    badEndian[2 + 11] = 0x58;
    const r3 = parseJpegExifOrientation(badEndian);
    expect(r3.orientation).toBe(1);
    expect(r3.found).toBe(false);
    expect(r3.warnings.map((w) => w.code)).toContain('EXIF_TRUNCATED_OR_INVALID');

    // Bad TIFF magic (not 0x002A)
    const badMagic = injectExifOrientationIntoJpeg(makeBaseJpeg(), 6, 'big');
    badMagic[2 + 13] = 0x99;
    const r4 = parseJpegExifOrientation(badMagic);
    expect(r4.orientation).toBe(1);
    expect(r4.found).toBe(false);
  });

  it('produces exact asymmetric pixel orientation for all 8 values (incl. 180° & mirrored)', () => {
    const src = makeAsymmetric2x2();
    const expected: Record<ExifOrientation, [[number, number, number], [number, number, number], [number, number, number], [number, number, number]]> = {
      1: [RED, GREEN, BLUE, WHITE],     // normal
      2: [GREEN, RED, WHITE, BLUE],     // flip H
      3: [WHITE, BLUE, GREEN, RED],     // 180°
      4: [BLUE, WHITE, RED, GREEN],     // flip V
      5: [RED, BLUE, GREEN, WHITE],     // transpose
      6: [BLUE, RED, WHITE, GREEN],     // 90° CW
      7: [WHITE, GREEN, BLUE, RED],     // transverse
      8: [GREEN, WHITE, RED, BLUE],     // 270° CW
    };

    for (const ori of allOrientations) {
      const out = applyExifOrientationToRgba(src, 2, 2, ori);
      const [tl, tr, bl, br] = expected[ori];
      expect(pixelAt(out.rgba, 2, 0, 0), `ori ${ori} TL`).toEqual(tl);
      expect(pixelAt(out.rgba, 2, 1, 0), `ori ${ori} TR`).toEqual(tr);
      expect(pixelAt(out.rgba, 2, 0, 1), `ori ${ori} BL`).toEqual(bl);
      expect(pixelAt(out.rgba, 2, 1, 1), `ori ${ori} BR`).toEqual(br);

      // Verify Canvas 2D affine matrix maps source pixel centers identically!
      const tf = getExifTransform(ori, 2, 2);
      const mapped = applyAffineMatrixToPoint(tf.matrix, 0.5, 0.5);
      expect(pixelAt(out.rgba, tf.dstWidth, Math.floor(mapped[0]), Math.floor(mapped[1])), `ori ${ori} matrix`).toEqual(RED);
    }
  });

  it('swaps dimensions only for orientations 5, 6, 7, 8', () => {
    for (const ori of allOrientations) {
      const tf = getExifTransform(ori, 400, 200);
      const shouldSwap = ori >= 5;
      expect(tf.swapsDimensions).toBe(shouldSwap);
      expect(tf.dstWidth).toBe(shouldSwap ? 200 : 400);
      expect(tf.dstHeight).toBe(shouldSwap ? 400 : 200);
    }
  });
});
