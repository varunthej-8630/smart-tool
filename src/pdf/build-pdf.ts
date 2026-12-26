import type { PdfOptions, SmartToolsWarning } from '../types.js';
import {
  computePdfPageLayout,
  DEFAULT_PDF_JPEG_QUALITY,
  DEFAULT_PDF_SOFT_TARGET_BYTES,
  MIN_PDF_JPEG_QUALITY,
  type PdfLayoutResult,
} from './layout.js';

export type PdfCompressionMethod =
  | 'jpeg'
  | 'png'
  | 'passthrough-jpeg'
  | 'passthrough-png';

export interface BuiltPdfResult {
  pdfBlob: Blob;
  pdfBytes: Uint8Array;
  pageCount: number;
  imageBytes: number;
  compressionMethod: PdfCompressionMethod;
  jpegQualityUsed: number | null;
  softTargetBytes: number;
  exceededSoftTarget: boolean;
  layout: PdfLayoutResult;
  warnings: SmartToolsWarning[];
}

export interface EncodeCandidateOptions {
  /** Whether the source is sharp line-art / low-color PNG benefiting from lossless PNG. */
  preferPng?: boolean;
  jpegQuality?: number;
  targetMaxBytes?: number;
}

/**
 * Heuristic check for whether an RGBA buffer is low-color flat line art / graphic
 * where lossless PNG avoids JPEG ringing artifacts around sharp text or QR edges.
 */
export function isLowColorLineArtRgba(rgba: Uint8ClampedArray, width: number, height: number): boolean {
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 10_000)));
  const buckets = new Set<number>();
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4;
      // Quantize RGB to 4 bits/channel (4096 buckets) to ignore tiny anti-aliasing.
      const key = ((rgba[i]! >>> 4) << 8) | ((rgba[i + 1]! >>> 4) << 4) | (rgba[i + 2]! >>> 4);
      buckets.add(key);
      if (buckets.size > 48) return false;
    }
  }
  return buckets.size <= 48;
}

async function canvasToBlob(
  canvas: OffscreenCanvas | HTMLCanvasElement,
  mimeType: 'image/jpeg' | 'image/png',
  quality?: number,
): Promise<Blob> {
  if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
    return canvas.convertToBlob({ type: mimeType, quality });
  }
  return new Promise<Blob>((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Canvas toBlob returned null.'))),
      mimeType,
      quality,
    );
  });
}

/**
 * Encodes an RGBA pixel buffer to lightweight JPEG (0.82 → 0.76 → 0.70 soft-target steps)
 * or lossless PNG for crisp line art when smaller/within target. Never drops below quality 0.70.
 */
export async function encodeRgbaForPdf(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  options?: EncodeCandidateOptions,
): Promise<{
  bytes: Uint8Array;
  imageType: 'image/jpeg' | 'image/png';
  compressionMethod: PdfCompressionMethod;
  jpegQualityUsed: number | null;
  blob: Blob;
}> {
  const targetMax = options?.targetMaxBytes ?? DEFAULT_PDF_SOFT_TARGET_BYTES;
  const startQ = Math.max(MIN_PDF_JPEG_QUALITY, Math.min(0.95, options?.jpegQuality ?? DEFAULT_PDF_JPEG_QUALITY));
  const preferPng = options?.preferPng ?? isLowColorLineArtRgba(rgba, width, height);

  let canvas: OffscreenCanvas | HTMLCanvasElement;
  if (typeof OffscreenCanvas === 'function') {
    canvas = new OffscreenCanvas(width, height);
  } else if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    canvas = c;
  } else {
    throw new Error('No Canvas available to encode image for PDF.');
  }

  try {
    const ctx = canvas.getContext('2d') as OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null;
    if (!ctx) throw new Error('Unable to acquire 2D canvas context for PDF encoding.');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);

    // Optional PNG fast-path for crisp flat line art / QR graphics.
    if (preferPng) {
      const pngBlob = await canvasToBlob(canvas, 'image/png');
      if (pngBlob.size <= targetMax) {
        return {
          bytes: new Uint8Array(await pngBlob.arrayBuffer()),
          imageType: 'image/png',
          compressionMethod: 'png',
          jpegQualityUsed: null,
          blob: pngBlob,
        };
      }
    }

    // JPEG step-down loop prioritizing readability (hard floor 0.70).
    const candidates = [startQ, 0.76, 0.70]
      .filter((q, idx, arr) => q >= MIN_PDF_JPEG_QUALITY && (idx === 0 || q < arr[idx - 1]!));

    let chosenBlob: Blob | null = null;
    let chosenQ = startQ;
    for (const q of candidates) {
      const blob = await canvasToBlob(canvas, 'image/jpeg', q);
      chosenBlob = blob;
      chosenQ = q;
      if (blob.size <= targetMax) {
        break;
      }
    }

    const finalBlob = chosenBlob!;
    return {
      bytes: new Uint8Array(await finalBlob.arrayBuffer()),
      imageType: 'image/jpeg',
      compressionMethod: 'jpeg',
      jpegQualityUsed: chosenQ,
      blob: finalBlob,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Generates a valid, lightweight, print-ready single-page PDF using `pdf-lib`.
 * Embeds raw JPEG/PNG bytes directly without re-encoding.
 * Writes clean minimal metadata with zero original filename or PII.
 */
export async function buildPrintReadyPdf(
  imageBytes: Uint8Array,
  imageType: 'image/jpeg' | 'image/png',
  width: number,
  height: number,
  options?: PdfOptions & {
    compressionMethod?: PdfCompressionMethod;
    jpegQualityUsed?: number | null;
  },
): Promise<BuiltPdfResult> {
  const warnings: SmartToolsWarning[] = [];
  const softTargetBytes = options?.targetMaxBytes ?? DEFAULT_PDF_SOFT_TARGET_BYTES;
  const layout = computePdfPageLayout(width, height, options);

  const { PDFDocument } = await import('pdf-lib');
  const pdfDoc = await PDFDocument.create();
  // Clean minimal metadata — never embeds original filename or personal data.
  pdfDoc.setCreator('PrintHub Smart Tools');
  pdfDoc.setProducer('PrintHub Smart Tools');
  pdfDoc.setTitle('Document');

  const embedded =
    imageType === 'image/png'
      ? await pdfDoc.embedPng(imageBytes)
      : await pdfDoc.embedJpg(imageBytes);

  const page = pdfDoc.addPage([layout.pageWidthPt, layout.pageHeightPt]);
  page.drawImage(embedded, {
    x: layout.placedX,
    y: layout.placedY,
    width: layout.placedWidthPt,
    height: layout.placedHeightPt,
  });

  const pdfBytes = await pdfDoc.save();
  const exceededSoftTarget = pdfBytes.byteLength > softTargetBytes;
  if (exceededSoftTarget) {
    warnings.push({
      code: 'PDF_SOFT_TARGET_EXCEEDED',
      severity: 'info',
      message: `PDF size (${(pdfBytes.byteLength / (1024 * 1024)).toFixed(2)} MB) exceeds the soft target (${(softTargetBytes / (1024 * 1024)).toFixed(2)} MB); readability was prioritized over further compression.`,
    });
  }

  const compressionMethod: PdfCompressionMethod =
    options?.compressionMethod ??
    (imageType === 'image/png' ? 'passthrough-png' : 'passthrough-jpeg');

  return {
    pdfBlob: new Blob([pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength) as ArrayBuffer], {
      type: 'application/pdf',
    }),
    pdfBytes,
    pageCount: 1,
    imageBytes: imageBytes.byteLength,
    compressionMethod,
    jpegQualityUsed: options?.jpegQualityUsed ?? null,
    softTargetBytes,
    exceededSoftTarget,
    layout,
    warnings,
  };
}
