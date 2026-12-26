import {
  PROVISIONAL_DESKTOP_MAX_PIXELS,
  PROVISIONAL_MOBILE_MAX_PIXELS,
  detectDeviceClass,
} from './capabilities.js';
import { parseJpegExifOrientation } from './exif.js';
import {
  SmartToolsError,
  type ExifParseResult,
  type SmartToolsWarning,
  type SupportedImageFormat,
  type SupportedMimeType,
  type ValidatedImageMetadata,
  type ValidationLimits,
} from './types.js';

export const DEFAULT_MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024; // 20 MiB (provisional)
export const DEFAULT_MAX_DIMENSION_PX = 10_000;
export const DEFAULT_MAX_HEADER_SCAN_BYTES = 2 * 1024 * 1024; // 2 MiB bounded header scan
const MAX_JPEG_SEGMENTS = 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

const JPEG_SOF_MARKERS = new Set([
  0xc0, 0xc1, 0xc2, 0xc3,
  0xc5, 0xc6, 0xc7,
  0xc9, 0xca, 0xcb,
  0xcd, 0xce, 0xcf,
]);

export interface ResolvedValidationLimits {
  maxFileSizeBytes: number;
  maxAllowedPixels: number;
  maxDimensionPx: number;
  maxHeaderScanBytes: number;
  deviceClass: 'mobile' | 'desktop';
}

export function resolveValidationLimits(limits?: ValidationLimits): ResolvedValidationLimits {
  const deviceClass = limits?.deviceClass ?? detectDeviceClass();
  const maxAllowedPixels =
    deviceClass === 'mobile'
      ? (limits?.maxMobilePixels ?? PROVISIONAL_MOBILE_MAX_PIXELS)
      : (limits?.maxDesktopPixels ?? PROVISIONAL_DESKTOP_MAX_PIXELS);
  return {
    maxFileSizeBytes: limits?.maxFileSizeBytes ?? DEFAULT_MAX_FILE_SIZE_BYTES,
    maxAllowedPixels,
    maxDimensionPx: limits?.maxDimensionPx ?? DEFAULT_MAX_DIMENSION_PX,
    maxHeaderScanBytes: limits?.maxHeaderScanBytes ?? DEFAULT_MAX_HEADER_SCAN_BYTES,
    deviceClass,
  };
}

export function detectImageFormatFromMagicBytes(bytes: Uint8Array): SupportedImageFormat | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  if (bytes.length >= 8) {
    let isPng = true;
    for (let i = 0; i < PNG_SIGNATURE.length; i++) {
      if (bytes[i] !== PNG_SIGNATURE[i]) {
        isPng = false;
        break;
      }
    }
    if (isPng) return 'png';
  }
  return null;
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! << 8) | bytes[offset + 1]!) >>> 0;
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function formatToMime(format: SupportedImageFormat): SupportedMimeType {
  return format === 'jpeg' ? 'image/jpeg' : 'image/png';
}

function checkExtensionAndMimeWarnings(
  format: SupportedImageFormat,
  fileName: string | undefined,
  declaredMime: string | undefined,
  warnings: SmartToolsWarning[],
): void {
  const expectedMime = formatToMime(format);
  if (declaredMime && declaredMime.trim().length > 0) {
    const normalized = declaredMime.trim().toLowerCase();
    const isJpegAlias = format === 'jpeg' && (normalized === 'image/jpeg' || normalized === 'image/jpg');
    if (normalized !== expectedMime && !isJpegAlias) {
      warnings.push({
        code: 'MIME_TYPE_MISMATCH',
        severity: 'warning',
        message: `Declared MIME type "${declaredMime}" does not match actual ${format.toUpperCase()} content.`,
      });
    }
  }
  if (fileName && fileName.includes('.')) {
    const ext = fileName.slice(fileName.lastIndexOf('.') + 1).toLowerCase();
    const matches =
      (format === 'jpeg' && (ext === 'jpg' || ext === 'jpeg' || ext === 'jpe')) ||
      (format === 'png' && ext === 'png');
    if (!matches) {
      warnings.push({
        code: 'EXTENSION_MISMATCH',
        severity: 'warning',
        message: `File extension ".${ext}" does not match actual ${format.toUpperCase()} content.`,
      });
    }
  }
}

export function parsePngHeader(bytes: Uint8Array): {
  width: number;
  height: number;
  hasAlphaChannel: boolean;
} {
  // 8-byte signature + 4-byte length + 4-byte "IHDR" + 13-byte IHDR data + 4-byte CRC = 33 bytes
  if (bytes.length < 33) {
    throw new SmartToolsError(
      'CORRUPT_IMAGE',
      'validation',
      'PNG header is truncated (expected at least 33 bytes).',
    );
  }
  const ihdrLength = readUint32BE(bytes, 8);
  const c0 = bytes[12]!;
  const c1 = bytes[13]!;
  const c2 = bytes[14]!;
  const c3 = bytes[15]!;
  if (ihdrLength !== 13 || c0 !== 0x49 || c1 !== 0x48 || c2 !== 0x44 || c3 !== 0x52) {
    throw new SmartToolsError(
      'CORRUPT_IMAGE',
      'validation',
      'PNG file is missing a valid leading IHDR chunk.',
    );
  }

  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  const bitDepth = bytes[24]!;
  const colorType = bytes[25]!;

  // Validate PNG spec bit-depth/color-type pairs minimally to reject garbage headers.
  const validColorDepth =
    (colorType === 0 && (bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8 || bitDepth === 16)) ||
    ((colorType === 2 || colorType === 4 || colorType === 6) && (bitDepth === 8 || bitDepth === 16)) ||
    (colorType === 3 && (bitDepth === 1 || bitDepth === 2 || bitDepth === 4 || bitDepth === 8));
  if (!validColorDepth) {
    throw new SmartToolsError(
      'CORRUPT_IMAGE',
      'validation',
      `PNG IHDR has invalid colorType (${colorType}) / bitDepth (${bitDepth}) combination.`,
    );
  }

  // Note: palette PNG (colorType 3) may have a tRNS chunk; treat conservatively as potentially transparent.
  let hasAlphaChannel = colorType === 4 || colorType === 6;
  if (colorType === 3) {
    // Best-effort scan for tRNS chunk before IDAT within the header slice.
    let offset = 33;
    let guard = 0;
    while (offset + 8 <= bytes.length && guard < 128) {
      guard++;
      const chunkLen = readUint32BE(bytes, offset);
      const t0 = bytes[offset + 4]!;
      const t1 = bytes[offset + 5]!;
      const t2 = bytes[offset + 6]!;
      const t3 = bytes[offset + 7]!;
      if (t0 === 0x74 && t1 === 0x52 && t2 === 0x4e && t3 === 0x53) {
        hasAlphaChannel = true;
        break;
      }
      if (t0 === 0x49 && t1 === 0x44 && t2 === 0x41 && t3 === 0x54) {
        break;
      }
      const next = offset + 12 + chunkLen;
      if (!Number.isSafeInteger(next) || next <= offset) break;
      offset = next;
    }
  }

  return { width, height, hasAlphaChannel };
}

export function parseJpegHeader(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    throw new SmartToolsError('CORRUPT_IMAGE', 'validation', 'JPEG header is invalid or truncated.');
  }

  let offset = 2;
  let segmentsSeen = 0;

  while (offset < bytes.length) {
    if (++segmentsSeen > MAX_JPEG_SEGMENTS) {
      throw new SmartToolsError(
        'MALFORMED_SEGMENT',
        'validation',
        'JPEG contains too many header segments.',
      );
    }

    // JPEG permits fill bytes (0xFF) before a marker.
    if (bytes[offset] !== 0xff) {
      throw new SmartToolsError(
        'MALFORMED_SEGMENT',
        'validation',
        `Expected JPEG marker prefix 0xFF at byte offset ${offset}.`,
      );
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset++;
    }
    if (offset >= bytes.length) {
      break;
    }

    const marker = bytes[offset]!;
    offset++;

    // Standalone markers with no payload length.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xd8) {
      continue;
    }
    // End of image or start of entropy-coded scan reached before SOF.
    if (marker === 0xd9 || marker === 0xda) {
      break;
    }

    if (offset + 2 > bytes.length) {
      throw new SmartToolsError(
        'CORRUPT_IMAGE',
        'validation',
        'JPEG segment length field is truncated.',
      );
    }

    const segmentLength = readUint16BE(bytes, offset);
    if (segmentLength < 2) {
      throw new SmartToolsError(
        'MALFORMED_SEGMENT',
        'validation',
        `Invalid JPEG segment length ${segmentLength} at offset ${offset}.`,
      );
    }

    const segmentEnd = offset + segmentLength;
    if (segmentEnd > bytes.length) {
      throw new SmartToolsError(
        'CORRUPT_IMAGE',
        'validation',
        'JPEG segment extends beyond available header data.',
      );
    }

    if (JPEG_SOF_MARKERS.has(marker)) {
      // SOF payload: [lenH, lenL, precision(1), height(2), width(2), components(1), ...]
      if (segmentLength < 8 || offset + 7 > bytes.length) {
        throw new SmartToolsError(
          'CORRUPT_IMAGE',
          'validation',
          'JPEG SOF segment is truncated.',
        );
      }
      const height = readUint16BE(bytes, offset + 3);
      const width = readUint16BE(bytes, offset + 5);
      return { width, height };
    }

    offset = segmentEnd;
  }

  throw new SmartToolsError(
    'CORRUPT_IMAGE',
    'validation',
    'JPEG image is missing a valid Start of Frame (SOF) header.',
  );
}

function validateDimensions(
  width: number,
  height: number,
  limits: ResolvedValidationLimits,
): number {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new SmartToolsError(
      'INVALID_DIMENSIONS',
      'validation',
      `Image dimensions must be positive integers (got ${width}x${height}).`,
      { details: { width, height } },
    );
  }
  if (width > limits.maxDimensionPx || height > limits.maxDimensionPx) {
    throw new SmartToolsError(
      'PIXEL_LIMIT_EXCEEDED',
      'validation',
      `Image dimensions (${width}x${height}) exceed the maximum side limit (${limits.maxDimensionPx} px).`,
      { details: { width, height, maxDimensionPx: limits.maxDimensionPx } },
    );
  }
  // Overflow-safe multiplication check: compare width > max / height.
  if (width > limits.maxAllowedPixels / height) {
    throw new SmartToolsError(
      'PIXEL_LIMIT_EXCEEDED',
      'validation',
      `Image exceeds the ${limits.deviceClass} pixel limit (${Math.round(limits.maxAllowedPixels / 1_000_000)} MP).`,
      { details: { width, height, maxAllowedPixels: limits.maxAllowedPixels, deviceClass: limits.deviceClass } },
    );
  }
  return width * height;
}

/**
 * Pure byte-slice validator suitable for unit tests and pre-decode validation.
 * Never mutates `bytes`.
 */
export function validateImageBytes(
  bytes: Uint8Array,
  options?: {
    totalFileSizeBytes?: number;
    fileName?: string;
    declaredMimeType?: string;
    limits?: ValidationLimits;
  },
): ValidatedImageMetadata {
  const limits = resolveValidationLimits(options?.limits);
  const fileSizeBytes = options?.totalFileSizeBytes ?? bytes.byteLength;

  if (fileSizeBytes === 0 || bytes.byteLength === 0) {
    throw new SmartToolsError('EMPTY_FILE', 'validation', 'The selected file is empty.');
  }

  if (fileSizeBytes > limits.maxFileSizeBytes) {
    throw new SmartToolsError(
      'IMAGE_TOO_LARGE',
      'validation',
      `File size (${(fileSizeBytes / (1024 * 1024)).toFixed(1)} MB) exceeds the ${(limits.maxFileSizeBytes / (1024 * 1024)).toFixed(0)} MB limit.`,
      { details: { fileSizeBytes, maxFileSizeBytes: limits.maxFileSizeBytes } },
    );
  }

  const format = detectImageFormatFromMagicBytes(bytes);
  if (!format) {
    throw new SmartToolsError(
      'UNSUPPORTED_FORMAT',
      'unsupported',
      'Only JPEG and PNG photographs are supported in V1.',
      { details: { fileName: options?.fileName, declaredMimeType: options?.declaredMimeType } },
    );
  }

  const warnings: SmartToolsWarning[] = [];
  checkExtensionAndMimeWarnings(format, options?.fileName, options?.declaredMimeType, warnings);

  let width: number;
  let height: number;
  let pngHasAlphaChannel = false;
  let exif: ExifParseResult;

  if (format === 'png') {
    const pngInfo = parsePngHeader(bytes);
    width = pngInfo.width;
    height = pngInfo.height;
    pngHasAlphaChannel = pngInfo.hasAlphaChannel;
    exif = {
      orientation: 1,
      found: false,
      endianness: null,
      hasDuplicateOrientation: false,
      warnings: [],
    };
  } else {
    const jpegInfo = parseJpegHeader(bytes);
    width = jpegInfo.width;
    height = jpegInfo.height;
    exif = parseJpegExifOrientation(bytes);
    warnings.push(...exif.warnings);
  }

  const pixelCount = validateDimensions(width, height, limits);
  const swaps =
    exif.orientation === 5 ||
    exif.orientation === 6 ||
    exif.orientation === 7 ||
    exif.orientation === 8;

  return {
    format,
    mimeType: formatToMime(format),
    fileSizeBytes,
    width,
    height,
    pixelCount,
    orientedWidth: swaps ? height : width,
    orientedHeight: swaps ? width : height,
    exif,
    pngHasAlphaChannel,
    maxAllowedPixels: limits.maxAllowedPixels,
    warnings,
  };
}

/**
 * Validates a File or Blob without reading the entire file into memory.
 * Checks `file.size` first, then reads only a bounded header slice.
 */
export async function validateImageInput(
  file: File | Blob,
  limits?: ValidationLimits,
): Promise<ValidatedImageMetadata> {
  const resolved = resolveValidationLimits(limits);

  if (file.size === 0) {
    throw new SmartToolsError('EMPTY_FILE', 'validation', 'The selected file is empty.');
  }

  if (file.size > resolved.maxFileSizeBytes) {
    throw new SmartToolsError(
      'IMAGE_TOO_LARGE',
      'validation',
      `File size (${(file.size / (1024 * 1024)).toFixed(1)} MB) exceeds the ${(resolved.maxFileSizeBytes / (1024 * 1024)).toFixed(0)} MB limit.`,
      { details: { fileSizeBytes: file.size, maxFileSizeBytes: resolved.maxFileSizeBytes } },
    );
  }

  const fileName = typeof File !== 'undefined' && file instanceof File ? file.name : undefined;
  const headerSliceLength = Math.min(file.size, resolved.maxHeaderScanBytes);
  const headerBuf = new Uint8Array(await file.slice(0, headerSliceLength).arrayBuffer());

  return validateImageBytes(headerBuf, {
    totalFileSizeBytes: file.size,
    fileName,
    declaredMimeType: file.type,
    limits,
  });
}
