import type { PdfOptions, PdfPageMode, PrintHubPaperSize } from '../types.js';

/**
 * Exact standard paper dimensions in PDF points (1 inch = 72 points) in portrait orientation.
 */
export const PAPER_SIZES_PT: Record<PrintHubPaperSize, { width: number; height: number }> = {
  A4: { width: 595.28, height: 841.89 },
  A3: { width: 841.89, height: 1190.55 },
  A5: { width: 419.53, height: 595.28 },
  Letter: { width: 612.0, height: 792.0 },
  Legal: { width: 612.0, height: 1008.0 },
};

export const DEFAULT_PDF_MARGIN_PT = 18;
export const DEFAULT_PDF_JPEG_QUALITY = 0.82;
export const MIN_PDF_JPEG_QUALITY = 0.70;
export const DEFAULT_PDF_SOFT_TARGET_BYTES = 1_500_000;
const FIT_MAX_LONG_EDGE_PT = 841.89;
const LOW_RES_MIN_DPI = 96; // Prevents unnecessarily blowing up tiny images onto a whole A4 sheet.

export interface PdfLayoutResult {
  pageModeResolved: PdfPageMode;
  paperSizeLabel: string;
  orientation: 'portrait' | 'landscape';
  pageWidthPt: number;
  pageHeightPt: number;
  marginPt: number;
  placedX: number;
  placedY: number;
  placedWidthPt: number;
  placedHeightPt: number;
  /** Actual effective print resolution computed from placed physical inches (never hardcoded!). */
  effectiveDpiX: number;
  effectiveDpiY: number;
  upscalingPrevented: boolean;
}

/**
 * Resolves effective page mode giving strict precedence to host-selected paper size.
 * Default standalone paper size is `'A4'`.
 */
export function resolvePdfPageMode(options?: PdfOptions): PdfPageMode {
  if (options?.hostPaperSize) {
    return options.hostPaperSize;
  }
  return options?.pageMode ?? 'A4';
}

function orientPaperSize(
  base: { width: number; height: number },
  imageWidth: number,
  imageHeight: number,
): { width: number; height: number; orientation: 'portrait' | 'landscape' } {
  const imageLandscape = imageWidth > imageHeight;
  if (imageLandscape) {
    return { width: base.height, height: base.width, orientation: 'landscape' };
  }
  return { width: base.width, height: base.height, orientation: 'portrait' };
}

/**
 * Computes print-ready PDF page geometry, margins, aspect-ratio-preserving `contain` placement,
 * and exact effective print DPI. Never stretches, never crops, and never infers physical ID dimensions.
 */
export function computePdfPageLayout(
  imageWidth: number,
  imageHeight: number,
  options?: PdfOptions,
): PdfLayoutResult {
  if (imageWidth <= 0 || imageHeight <= 0) {
    throw new Error(`Invalid image dimensions for PDF layout: ${imageWidth}x${imageHeight}`);
  }

  const pageModeResolved = resolvePdfPageMode(options);
  const rawMargin = options?.marginPt ?? DEFAULT_PDF_MARGIN_PT;
  const marginPt = Math.max(0, rawMargin);
  const aspect = imageWidth / imageHeight;

  let pageWidthPt: number;
  let pageHeightPt: number;
  let orientation: 'portrait' | 'landscape';
  let paperSizeLabel: string;

  if (pageModeResolved === 'fit') {
    const longEdgePx = Math.max(imageWidth, imageHeight);
    // For small images, size at 96 DPI instead of blowing up to A4; for normal docs, cap long edge at 841.89 pt.
    const naturalLongEdgePt = (longEdgePx / LOW_RES_MIN_DPI) * 72;
    const contentLongPt = Math.min(FIT_MAX_LONG_EDGE_PT, naturalLongEdgePt);
    const scale = contentLongPt / longEdgePx;
    const contentW = imageWidth * scale;
    const contentH = imageHeight * scale;
    pageWidthPt = Number((contentW + marginPt * 2).toFixed(2));
    pageHeightPt = Number((contentH + marginPt * 2).toFixed(2));
    orientation = pageWidthPt > pageHeightPt ? 'landscape' : 'portrait';
    paperSizeLabel = 'fit';
  } else if (pageModeResolved === 'auto') {
    const longSide = Math.max(imageWidth, imageHeight);
    const shortSide = Math.min(imageWidth, imageHeight);
    const ratio = longSide / shortSide;
    const a4Ratio = 841.89 / 595.28; // ~1.4142
    if (Math.abs(ratio - a4Ratio) / a4Ratio <= 0.15) {
      const sized = orientPaperSize(PAPER_SIZES_PT.A4, imageWidth, imageHeight);
      pageWidthPt = sized.width;
      pageHeightPt = sized.height;
      orientation = sized.orientation;
      paperSizeLabel = 'A4 (auto)';
    } else {
      const naturalLongPt = (longSide / LOW_RES_MIN_DPI) * 72;
      const contentLongPt = Math.min(FIT_MAX_LONG_EDGE_PT, naturalLongPt);
      const scale = contentLongPt / longSide;
      pageWidthPt = Number((imageWidth * scale + marginPt * 2).toFixed(2));
      pageHeightPt = Number((imageHeight * scale + marginPt * 2).toFixed(2));
      orientation = pageWidthPt > pageHeightPt ? 'landscape' : 'portrait';
      paperSizeLabel = 'fit (auto)';
    }
  } else {
    const base = PAPER_SIZES_PT[pageModeResolved];
    const sized = orientPaperSize(base, imageWidth, imageHeight);
    pageWidthPt = sized.width;
    pageHeightPt = sized.height;
    orientation = sized.orientation;
    paperSizeLabel = pageModeResolved;
  }

  const printableW = Math.max(1, pageWidthPt - marginPt * 2);
  const printableH = Math.max(1, pageHeightPt - marginPt * 2);

  // Strict `contain` fit preserving exact aspect ratio (never stretches or crops).
  let placedWidthPt = printableW;
  let placedHeightPt = placedWidthPt / aspect;
  if (placedHeightPt > printableH) {
    placedHeightPt = printableH;
    placedWidthPt = placedHeightPt * aspect;
  }

  // Avoid unnecessarily upscaling very low-resolution images beyond 96 DPI on standard sheets.
  let upscalingPrevented = false;
  const maxWidthAtMinDpi = (imageWidth / LOW_RES_MIN_DPI) * 72;
  const maxHeightAtMinDpi = (imageHeight / LOW_RES_MIN_DPI) * 72;
  if (placedWidthPt > maxWidthAtMinDpi || placedHeightPt > maxHeightAtMinDpi) {
    const downScale = Math.min(maxWidthAtMinDpi / placedWidthPt, maxHeightAtMinDpi / placedHeightPt);
    placedWidthPt *= downScale;
    placedHeightPt *= downScale;
    upscalingPrevented = true;
  }

  // Center inside the printable area.
  const placedX = Number(((pageWidthPt - placedWidthPt) * 0.5).toFixed(2));
  const placedY = Number(((pageHeightPt - placedHeightPt) * 0.5).toFixed(2));
  placedWidthPt = Number(placedWidthPt.toFixed(2));
  placedHeightPt = Number(placedHeightPt.toFixed(2));

  const effectiveDpiX = Number((imageWidth / (placedWidthPt / 72)).toFixed(1));
  const effectiveDpiY = Number((imageHeight / (placedHeightPt / 72)).toFixed(1));

  return {
    pageModeResolved,
    paperSizeLabel,
    orientation,
    pageWidthPt,
    pageHeightPt,
    marginPt,
    placedX,
    placedY,
    placedWidthPt,
    placedHeightPt,
    effectiveDpiX,
    effectiveDpiY,
    upscalingPrevented,
  };
}
