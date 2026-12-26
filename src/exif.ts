import type { ExifOrientation, ExifParseResult, SmartToolsWarning } from './types.js';

const MAX_JPEG_SEGMENTS_EXIF = 1024;
const MAX_IFD_ENTRIES = 512;
const EXIF_ORIENTATION_TAG = 0x0112;
const EXIF_SHORT_TYPE = 3;

function readU16(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  if (littleEndian) {
    return (bytes[offset]! | (bytes[offset + 1]! << 8)) >>> 0;
  }
  return ((bytes[offset]! << 8) | bytes[offset + 1]!) >>> 0;
}

function readU32(bytes: Uint8Array, offset: number, littleEndian: boolean): number {
  if (littleEndian) {
    return (
      (bytes[offset]! |
        (bytes[offset + 1]! << 8) |
        (bytes[offset + 2]! << 16) |
        (bytes[offset + 3]! << 24)) >>>
      0
    );
  }
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function isValidOrientation(value: number): value is ExifOrientation {
  return Number.isInteger(value) && value >= 1 && value <= 8;
}

function parseTiffOrientation(
  bytes: Uint8Array,
  tiffStart: number,
  tiffEnd: number,
  warnings: SmartToolsWarning[],
): {
  orientation: ExifOrientation | null;
  endianness: 'little' | 'big' | null;
  duplicateFound: boolean;
} {
  if (tiffStart + 8 > tiffEnd) {
    warnings.push({
      code: 'EXIF_TRUNCATED_OR_INVALID',
      severity: 'warning',
      message: 'EXIF TIFF header is truncated; defaulting to orientation 1.',
    });
    return { orientation: null, endianness: null, duplicateFound: false };
  }

  const b0 = bytes[tiffStart]!;
  const b1 = bytes[tiffStart + 1]!;
  let littleEndian: boolean;
  if (b0 === 0x49 && b1 === 0x49) {
    littleEndian = true; // "II"
  } else if (b0 === 0x4d && b1 === 0x4d) {
    littleEndian = false; // "MM"
  } else {
    warnings.push({
      code: 'EXIF_TRUNCATED_OR_INVALID',
      severity: 'warning',
      message: 'EXIF TIFF byte-order marker is invalid; defaulting to orientation 1.',
    });
    return { orientation: null, endianness: null, duplicateFound: false };
  }

  const endianness = littleEndian ? 'little' : 'big';
  const magic = readU16(bytes, tiffStart + 2, littleEndian);
  if (magic !== 0x002a) {
    warnings.push({
      code: 'EXIF_TRUNCATED_OR_INVALID',
      severity: 'warning',
      message: 'EXIF TIFF magic number is invalid; defaulting to orientation 1.',
    });
    return { orientation: null, endianness, duplicateFound: false };
  }

  const ifd0RelativeOffset = readU32(bytes, tiffStart + 4, littleEndian);
  const ifd0Offset = tiffStart + ifd0RelativeOffset;
  if (ifd0Offset < tiffStart + 8 || ifd0Offset + 2 > tiffEnd) {
    warnings.push({
      code: 'EXIF_TRUNCATED_OR_INVALID',
      severity: 'warning',
      message: 'EXIF IFD0 offset is out of bounds; defaulting to orientation 1.',
    });
    return { orientation: null, endianness, duplicateFound: false };
  }

  const entryCount = readU16(bytes, ifd0Offset, littleEndian);
  if (entryCount > MAX_IFD_ENTRIES) {
    warnings.push({
      code: 'EXIF_TRUNCATED_OR_INVALID',
      severity: 'warning',
      message: 'EXIF IFD0 contains an implausible number of entries; ignoring EXIF.',
    });
    return { orientation: null, endianness, duplicateFound: false };
  }

  const entriesStart = ifd0Offset + 2;
  const maxReadableEntries = Math.floor((tiffEnd - entriesStart) / 12);
  if (entryCount > maxReadableEntries) {
    warnings.push({
      code: 'EXIF_TRUNCATED_OR_INVALID',
      severity: 'warning',
      message: 'EXIF IFD0 entries are truncated.',
    });
  }

  const limit = Math.min(entryCount, maxReadableEntries);
  let orientation: ExifOrientation | null = null;
  let duplicateFound = false;

  for (let i = 0; i < limit; i++) {
    const entryOffset = entriesStart + i * 12;
    const tag = readU16(bytes, entryOffset, littleEndian);
    if (tag !== EXIF_ORIENTATION_TAG) continue;

    const fieldType = readU16(bytes, entryOffset + 2, littleEndian);
    const count = readU32(bytes, entryOffset + 4, littleEndian);
    // Orientation tag is SHORT (type 3), count 1, stored in the first 2 bytes of value offset.
    if (fieldType !== EXIF_SHORT_TYPE || count !== 1) {
      warnings.push({
        code: 'EXIF_TRUNCATED_OR_INVALID',
        severity: 'warning',
        message: 'EXIF orientation tag has invalid type or count; ignoring entry.',
      });
      continue;
    }

    const rawValue = readU16(bytes, entryOffset + 8, littleEndian);
    if (!isValidOrientation(rawValue)) {
      warnings.push({
        code: 'EXIF_TRUNCATED_OR_INVALID',
        severity: 'warning',
        message: `EXIF orientation value ${rawValue} is outside 1..8; ignoring entry.`,
      });
      continue;
    }

    if (orientation === null) {
      orientation = rawValue;
    } else {
      duplicateFound = true;
    }
  }

  return { orientation, endianness, duplicateFound };
}

/**
 * Safely parses JPEG APP1 EXIF Orientation tag (0x0112).
 * Supports all eight orientations (1–8), both little-endian (`II`) and big-endian (`MM`),
 * and handles missing, invalid, duplicate, and truncated metadata without throwing.
 */
export function parseJpegExifOrientation(bytes: Uint8Array): ExifParseResult {
  const warnings: SmartToolsWarning[] = [];

  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    warnings.push({
      code: 'EXIF_TRUNCATED_OR_INVALID',
      severity: 'warning',
      message: 'Not a valid JPEG header for EXIF parsing; defaulting to orientation 1.',
    });
    return { orientation: 1, found: false, endianness: null, hasDuplicateOrientation: false, warnings };
  }

  let offset = 2;
  let segmentsSeen = 0;
  let firstOrientation: ExifOrientation | null = null;
  let firstEndianness: 'little' | 'big' | null = null;
  let hasDuplicateOrientation = false;

  while (offset < bytes.length && segmentsSeen < MAX_JPEG_SEGMENTS_EXIF) {
    segmentsSeen++;
    if (bytes[offset] !== 0xff) {
      break;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset]!;
    offset++;

    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xd8) {
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }
    if (offset + 2 > bytes.length) {
      warnings.push({
        code: 'EXIF_TRUNCATED_OR_INVALID',
        severity: 'warning',
        message: 'JPEG metadata segment length is truncated.',
      });
      break;
    }

    const segmentLength = ((bytes[offset]! << 8) | bytes[offset + 1]!) >>> 0;
    if (segmentLength < 2) {
      warnings.push({
        code: 'EXIF_TRUNCATED_OR_INVALID',
        severity: 'warning',
        message: 'JPEG metadata segment has invalid length (< 2).',
      });
      break;
    }

    const payloadStart = offset + 2;
    const segmentEnd = offset + segmentLength;
    if (segmentEnd > bytes.length) {
      // Allow partial inspection of APP1 only if truncated after header; emit warning.
      if (marker === 0xe1) {
        warnings.push({
          code: 'EXIF_TRUNCATED_OR_INVALID',
          severity: 'warning',
          message: 'JPEG APP1 EXIF segment is truncated.',
        });
      }
      break;
    }

    // APP1 (0xFFE1) starting with "Exif\0\0"
    if (
      marker === 0xe1 &&
      segmentEnd - payloadStart >= 6 &&
      bytes[payloadStart] === 0x45 && // E
      bytes[payloadStart + 1] === 0x78 && // x
      bytes[payloadStart + 2] === 0x69 && // i
      bytes[payloadStart + 3] === 0x66 && // f
      bytes[payloadStart + 4] === 0x00 &&
      bytes[payloadStart + 5] === 0x00
    ) {
      const tiffStart = payloadStart + 6;
      const parsed = parseTiffOrientation(bytes, tiffStart, segmentEnd, warnings);
      if (parsed.endianness && !firstEndianness) {
        firstEndianness = parsed.endianness;
      }
      if (parsed.duplicateFound) {
        hasDuplicateOrientation = true;
      }
      if (parsed.orientation !== null) {
        if (firstOrientation === null) {
          firstOrientation = parsed.orientation;
        } else {
          hasDuplicateOrientation = true;
        }
      }
    }

    offset = segmentEnd;
  }

  if (hasDuplicateOrientation) {
    warnings.push({
      code: 'EXIF_DUPLICATE_ORIENTATION',
      severity: 'info',
      message: `Multiple EXIF orientation entries found; using first valid value (${firstOrientation ?? 1}).`,
    });
  }

  if (firstOrientation === null) {
    if (warnings.length === 0) {
      warnings.push({
        code: 'EXIF_MISSING',
        severity: 'info',
        message: 'No EXIF orientation tag found; assuming orientation 1.',
      });
    }
    return {
      orientation: 1,
      found: false,
      endianness: firstEndianness,
      hasDuplicateOrientation,
      warnings,
    };
  }

  return {
    orientation: firstOrientation,
    found: true,
    endianness: firstEndianness,
    hasDuplicateOrientation,
    warnings,
  };
}

export interface ExifTransform {
  dstWidth: number;
  dstHeight: number;
  swapsDimensions: boolean;
  /** Canvas 2D `setTransform(a, b, c, d, e, f)` matrix mapping raw pixels -> upright pixels. */
  matrix: readonly [number, number, number, number, number, number];
}

/**
 * Returns the exact destination dimensions and Canvas 2D affine matrix
 * transforming raw encoded pixels into upright displayed pixels for all 8 EXIF orientations.
 */
export function getExifTransform(
  orientation: ExifOrientation,
  srcWidth: number,
  srcHeight: number,
): ExifTransform {
  switch (orientation) {
    case 1:
      return { dstWidth: srcWidth, dstHeight: srcHeight, swapsDimensions: false, matrix: [1, 0, 0, 1, 0, 0] };
    case 2:
      return { dstWidth: srcWidth, dstHeight: srcHeight, swapsDimensions: false, matrix: [-1, 0, 0, 1, srcWidth, 0] };
    case 3:
      return { dstWidth: srcWidth, dstHeight: srcHeight, swapsDimensions: false, matrix: [-1, 0, 0, -1, srcWidth, srcHeight] };
    case 4:
      return { dstWidth: srcWidth, dstHeight: srcHeight, swapsDimensions: false, matrix: [1, 0, 0, -1, 0, srcHeight] };
    case 5:
      return { dstWidth: srcHeight, dstHeight: srcWidth, swapsDimensions: true, matrix: [0, 1, 1, 0, 0, 0] };
    case 6:
      return { dstWidth: srcHeight, dstHeight: srcWidth, swapsDimensions: true, matrix: [0, 1, -1, 0, srcHeight, 0] };
    case 7:
      return { dstWidth: srcHeight, dstHeight: srcWidth, swapsDimensions: true, matrix: [0, -1, -1, 0, srcHeight, srcWidth] };
    case 8:
      return { dstWidth: srcHeight, dstHeight: srcWidth, swapsDimensions: true, matrix: [0, -1, 1, 0, 0, srcWidth] };
  }
}

/**
 * Applies an EXIF orientation transform directly to an RGBA pixel buffer (pure JS).
 * Used for deterministic unit tests and pixel-exact verification across all 8 orientations.
 */
export function applyExifOrientationToRgba(
  src: Uint8ClampedArray,
  srcWidth: number,
  srcHeight: number,
  orientation: ExifOrientation,
): { rgba: Uint8ClampedArray; width: number; height: number } {
  const { dstWidth, dstHeight } = getExifTransform(orientation, srcWidth, srcHeight);
  const dst = new Uint8ClampedArray(dstWidth * dstHeight * 4);

  for (let sy = 0; sy < srcHeight; sy++) {
    for (let sx = 0; sx < srcWidth; sx++) {
      let dx: number;
      let dy: number;
      switch (orientation) {
        case 1:
          dx = sx;
          dy = sy;
          break;
        case 2:
          dx = srcWidth - 1 - sx;
          dy = sy;
          break;
        case 3:
          dx = srcWidth - 1 - sx;
          dy = srcHeight - 1 - sy;
          break;
        case 4:
          dx = sx;
          dy = srcHeight - 1 - sy;
          break;
        case 5:
          dx = sy;
          dy = sx;
          break;
        case 6:
          dx = srcHeight - 1 - sy;
          dy = sx;
          break;
        case 7:
          dx = srcHeight - 1 - sy;
          dy = srcWidth - 1 - sx;
          break;
        case 8:
          dx = sy;
          dy = srcWidth - 1 - sx;
          break;
      }
      const sIdx = (sy * srcWidth + sx) * 4;
      const dIdx = (dy * dstWidth + dx) * 4;
      dst[dIdx] = src[sIdx]!;
      dst[dIdx + 1] = src[sIdx + 1]!;
      dst[dIdx + 2] = src[sIdx + 2]!;
      dst[dIdx + 3] = src[sIdx + 3]!;
    }
  }

  return { rgba: dst, width: dstWidth, height: dstHeight };
}

/**
 * Builds a minimal valid JPEG APP1 EXIF segment containing a single orientation tag (0x0112).
 * Useful for synthetic testing and runtime browser decode probes (no PII, zero dependencies).
 */
export function buildExifApp1Segment(
  orientation: ExifOrientation,
  endianness: 'little' | 'big' = 'big',
): Uint8Array {
  const le = endianness === 'little';
  // Segment: FF E1 len(2) "Exif\0\0"(6) TIFF_hdr(8) count(2) entry(12) nextIFD(4) = 36 bytes
  const seg = new Uint8Array(36);
  seg[0] = 0xff;
  seg[1] = 0xe1;
  seg[2] = 0x00;
  seg[3] = 34; // length excludes marker bytes FF E1
  // "Exif\0\0"
  seg[4] = 0x45;
  seg[5] = 0x78;
  seg[6] = 0x69;
  seg[7] = 0x66;
  seg[8] = 0x00;
  seg[9] = 0x00;
  // TIFF header (starts at 10)
  seg[10] = le ? 0x49 : 0x4d;
  seg[11] = le ? 0x49 : 0x4d;
  seg[12] = le ? 0x2a : 0x00;
  seg[13] = le ? 0x00 : 0x2a;
  // IFD0 offset = 8
  seg[14] = le ? 8 : 0;
  seg[15] = 0;
  seg[16] = 0;
  seg[17] = le ? 0 : 8;
  // IFD0 entry count = 1 (starts at 18)
  seg[18] = le ? 1 : 0;
  seg[19] = le ? 0 : 1;
  // Entry: Tag 0x0112 (Orientation), Type 3 (SHORT), Count 1, Value orientation
  seg[20] = le ? 0x12 : 0x01;
  seg[21] = le ? 0x01 : 0x12;
  seg[22] = le ? 3 : 0;
  seg[23] = le ? 0 : 3;
  seg[24] = le ? 1 : 0;
  seg[25] = 0;
  seg[26] = 0;
  seg[27] = le ? 0 : 1;
  seg[28] = le ? orientation : 0;
  seg[29] = le ? 0 : orientation;
  seg[30] = 0;
  seg[31] = 0;
  // Next IFD offset = 0 (starts at 32)
  seg[32] = 0;
  seg[33] = 0;
  seg[34] = 0;
  seg[35] = 0;
  return seg;
}

/**
 * Inserts an APP1 EXIF orientation segment right after a JPEG SOI marker (0xFF 0xD8),
 * returning a new Uint8Array without mutating the source buffer.
 */
export function injectExifOrientationIntoJpeg(
  jpegBytes: Uint8Array,
  orientation: ExifOrientation,
  endianness: 'little' | 'big' = 'big',
): Uint8Array {
  if (jpegBytes.length < 2 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    throw new Error('Cannot inject EXIF orientation into a non-JPEG buffer.');
  }
  const app1 = buildExifApp1Segment(orientation, endianness);
  const out = new Uint8Array(jpegBytes.length + app1.length);
  out.set(jpegBytes.subarray(0, 2), 0);
  out.set(app1, 2);
  out.set(jpegBytes.subarray(2), 2 + app1.length);
  return out;
}
