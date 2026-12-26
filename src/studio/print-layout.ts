import type { PlacedRect, StudioOrientation, StudioPageDimensions, StudioPaperSize } from './types.js';

export const MM_TO_PT = 72 / 25.4;

export const STUDIO_PAPER_SIZES_PT: Record<Exclude<StudioPaperSize, 'Custom'>, { widthPt: number; heightPt: number }> = {
  A4: { widthPt: 595.28, heightPt: 841.89 },
  A3: { widthPt: 841.89, heightPt: 1190.55 },
  Letter: { widthPt: 612, heightPt: 792 },
  Legal: { widthPt: 612, heightPt: 1008 },
};

export function resolvePageDimensions(
  paperSize: StudioPaperSize,
  orientation: StudioOrientation,
  options?: { customWidthMm?: number; customHeightMm?: number; contentAspectRatio?: number },
): StudioPageDimensions {
  let baseW = STUDIO_PAPER_SIZES_PT.A4.widthPt;
  let baseH = STUDIO_PAPER_SIZES_PT.A4.heightPt;
  let label = paperSize;

  if (paperSize === 'Custom') {
    const cw = Math.max(20, Math.min(2000, options?.customWidthMm ?? 210));
    const ch = Math.max(20, Math.min(2000, options?.customHeightMm ?? 297));
    baseW = Math.round(cw * MM_TO_PT * 100) / 100;
    baseH = Math.round(ch * MM_TO_PT * 100) / 100;
    label = `Custom (${cw}×${ch} mm)` as StudioPaperSize;
  } else {
    baseW = STUDIO_PAPER_SIZES_PT[paperSize].widthPt;
    baseH = STUDIO_PAPER_SIZES_PT[paperSize].heightPt;
  }

  let effectiveOrient: 'portrait' | 'landscape' = 'portrait';
  if (orientation === 'landscape') {
    effectiveOrient = 'landscape';
  } else if (orientation === 'auto' && options?.contentAspectRatio && options.contentAspectRatio > 1.05) {
    effectiveOrient = 'landscape';
  }

  const shortSide = Math.min(baseW, baseH);
  const longSide = Math.max(baseW, baseH);
  return effectiveOrient === 'landscape'
    ? { widthPt: longSide, heightPt: shortSide, label }
    : { widthPt: shortSide, heightPt: longSide, label };
}

/**
 * Computes exact aspect-ratio-preserving placement inside a box (PDF coordinate origin bottom-left).
 */
export function fitRectCentered(
  contentW: number,
  contentH: number,
  box: PlacedRect,
  options?: { preventUpscale?: boolean; maxPxToPtScale?: number },
): PlacedRect {
  const safeW = Math.max(1, contentW);
  const safeH = Math.max(1, contentH);
  let scale = Math.min(box.width / safeW, box.height / safeH);
  if (options?.preventUpscale) {
    const maxScale = options.maxPxToPtScale ?? 72 / 96;
    scale = Math.min(scale, maxScale);
  }
  const w = safeW * scale;
  const h = safeH * scale;
  return {
    x: box.x + (box.width - w) * 0.5,
    y: box.y + (box.height - h) * 0.5,
    width: w,
    height: h,
  };
}

/**
 * Computes grid columns × rows for photo collage presets (`2, 4, 6, 8, 9, 12`),
 * oriented cleanly for portrait vs landscape pages.
 */
export function getCollageGrid(preset: number, isLandscape: boolean): { cols: number; rows: number } {
  const base: Record<number, [number, number]> = {
    2: [1, 2],
    4: [2, 2],
    6: [2, 3],
    8: [2, 4],
    9: [3, 3],
    12: [3, 4],
  };
  const pair = base[preset] ?? [2, 2];
  return isLandscape
    ? { cols: Math.max(pair[0], pair[1]), rows: Math.min(pair[0], pair[1]) }
    : { cols: Math.min(pair[0], pair[1]), rows: Math.max(pair[0], pair[1]) };
}

export function hexToRgbUnit(hex: string | undefined): { r: number; g: number; b: number } {
  const clean = (hex || '#ffffff').replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16) / 255,
      g: parseInt(clean.slice(2, 4), 16) / 255,
      b: parseInt(clean.slice(4, 6), 16) / 255,
    };
  }
  return { r: 1, g: 1, b: 1 };
}

/**
 * Draws subtle dashed-style corner tick cutting guides around a placed rectangle.
 */
export function drawCutGuides(
  page: any,
  rgbFn: (r: number, g: number, b: number) => any,
  rect: PlacedRect,
  tickLen = 8,
): void {
  const color = rgbFn(0.55, 0.58, 0.65);
  const { x, y, width: w, height: h } = rect;
  const opts = { thickness: 0.5, color };
  const corners: Array<[number, number, number, number]> = [
    [x, y, 1, 1],
    [x + w, y, -1, 1],
    [x, y + h, 1, -1],
    [x + w, y + h, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    page.drawLine({ start: { x: cx, y: cy }, end: { x: cx + dx * tickLen, y: cy }, ...opts });
    page.drawLine({ start: { x: cx, y: cy }, end: { x: cx, y: cy + dy * tickLen }, ...opts });
  }
}

/**
 * Computes source crop rect for `cover` (crop) mode without stretching.
 */
export function computeCoverCrop(
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
): { sx: number; sy: number; sw: number; sh: number } {
  const srcRatio = srcW / Math.max(1, srcH);
  const tgtRatio = targetW / Math.max(1, targetH);
  if (Math.abs(srcRatio - tgtRatio) < 0.001) {
    return { sx: 0, sy: 0, sw: srcW, sh: srcH };
  }
  if (srcRatio > tgtRatio) {
    const sw = srcH * tgtRatio;
    return { sx: (srcW - sw) * 0.5, sy: 0, sw, sh: srcH };
  }
  const sh = srcW / tgtRatio;
  return { sx: 0, sy: (srcH - sh) * 0.5, sw: srcW, sh };
}

/**
 * Parses a human-friendly page range string (e.g. `"1-3, 5, 7-9"`) against `maxPage`.
 * Throws if invalid or out of bounds.
 */
export function parsePageRangeList(input: string, maxPage: number): number[] {
  const trimmed = input.trim();
  if (!trimmed) {
    return Array.from({ length: maxPage }, (_, i) => i + 1);
  }
  const out: number[] = [];
  const parts = trimmed.split(',');
  for (const rawPart of parts) {
    const p = rawPart.trim();
    if (!p) continue;
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(p);
    if (!match) {
      throw new Error(`Invalid page range entry: "${p}". Use numbers like "1-3, 5".`);
    }
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (start < 1 || end < 1 || start > maxPage || end > maxPage || start > end) {
      throw new Error(`Page range "${p}" is out of bounds (1–${maxPage}).`);
    }
    for (let n = start; n <= end; n++) out.push(n);
  }
  if (out.length === 0) {
    throw new Error('No pages selected.');
  }
  return out;
}
