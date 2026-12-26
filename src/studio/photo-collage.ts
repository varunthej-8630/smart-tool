import { PDFDocument, rgb } from 'pdf-lib';
import {
  computeCoverCrop,
  drawCutGuides,
  fitRectCentered,
  getCollageGrid,
  hexToRgbUnit,
  resolvePageDimensions,
} from './print-layout.js';
import type { CollageOptions, CollagePhotoInput, PlacedRect } from './types.js';

export interface CollageBuildResult {
  pdfBytes: Uint8Array;
  pdfBlob: Blob;
  pageCount: number;
  widthPt: number;
  heightPt: number;
  cols: number;
  rows: number;
}

async function cropImageToBlob(
  photo: CollagePhotoInput,
  cellW: number,
  cellH: number,
): Promise<{ bytes: Uint8Array; isPng: boolean }> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return { bytes: new Uint8Array(await photo.blob.arrayBuffer()), isPng: photo.mimeType === 'image/png' };
  }
  let bmp: ImageBitmap | null = null;
  const canvas = document.createElement('canvas');
  try {
    bmp = await createImageBitmap(photo.blob);
    const crop = computeCoverCrop(bmp.width, bmp.height, cellW, cellH);
    const outLong = 1400;
    const scale = Math.min(1, outLong / Math.max(crop.sw, crop.sh));
    canvas.width = Math.max(1, Math.round(crop.sw * scale));
    canvas.height = Math.max(1, Math.round(crop.sh * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(bmp, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Failed to encode collage tile'))), 'image/jpeg', 0.88),
    );
    return { bytes: new Uint8Array(await blob.arrayBuffer()), isPng: false };
  } finally {
    if (bmp) bmp.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function normalizeToJpegOrPng(photo: CollagePhotoInput): Promise<{ bytes: Uint8Array; isPng: boolean }> {
  if (photo.mimeType === 'image/jpeg' || photo.mimeType === 'image/png') {
    return { bytes: new Uint8Array(await photo.blob.arrayBuffer()), isPng: photo.mimeType === 'image/png' };
  }
  // Convert WebP/other browser-decodable image safely to JPEG for PDF embedding
  let bmp: ImageBitmap | null = null;
  const canvas = document.createElement('canvas');
  try {
    bmp = await createImageBitmap(photo.blob);
    canvas.width = bmp.width;
    canvas.height = bmp.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Failed to convert image'))), 'image/jpeg', 0.88),
    );
    return { bytes: new Uint8Array(await blob.arrayBuffer()), isPng: false };
  } finally {
    if (bmp) bmp.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Builds a multi-page print-ready Photo Collage PDF (`2, 4, 6, 8, 9, 12` photos/sheet).
 * Never stretches photos; supports `fit` (no crop) and `crop` (cover-centered) modes.
 */
export async function buildPhotoCollagePdf(
  photos: readonly CollagePhotoInput[],
  options: CollageOptions,
): Promise<CollageBuildResult> {
  if (photos.length === 0) {
    throw new Error('Add at least one photo to create a print sheet.');
  }

  const doc = await PDFDocument.create();
  doc.setCreator('Smart Document & Print Preparation Studio');
  doc.setProducer('Smart Document & Print Preparation Studio');

  const pageDims = resolvePageDimensions(
    options.paperSize ?? 'A4',
    options.orientation ?? 'portrait',
    { customWidthMm: options.customWidthMm, customHeightMm: options.customHeightMm },
  );
  const isLandscape = pageDims.widthPt > pageDims.heightPt;
  const { cols, rows } = getCollageGrid(options.preset, isLandscape);
  const perPage = cols * rows;
  const margin = Math.max(8, options.marginPt ?? 20);
  const spacing = Math.max(4, options.spacingPt ?? 12);
  const bg = hexToRgbUnit(options.backgroundHex);

  const cellW = (pageDims.widthPt - margin * 2 - spacing * (cols - 1)) / cols;
  const cellH = (pageDims.heightPt - margin * 2 - spacing * (rows - 1)) / rows;
  const pageCount = Math.ceil(photos.length / perPage);

  for (let pIdx = 0; pIdx < pageCount; pIdx++) {
    const page = doc.addPage([pageDims.widthPt, pageDims.heightPt]);
    if (options.backgroundHex && options.backgroundHex.toLowerCase() !== '#ffffff') {
      page.drawRectangle({ x: 0, y: 0, width: pageDims.widthPt, height: pageDims.heightPt, color: rgb(bg.r, bg.g, bg.b) });
    }

    const slice = photos.slice(pIdx * perPage, (pIdx + 1) * perPage);
    for (let i = 0; i < slice.length; i++) {
      const photo = slice[i]!;
      const col = i % cols;
      const row = Math.floor(i / cols);
      const cellX = margin + col * (cellW + spacing);
      const cellY = pageDims.heightPt - margin - (row + 1) * cellH - row * spacing;
      const cellBox: PlacedRect = { x: cellX, y: cellY, width: cellW, height: cellH };

      let drawRect: PlacedRect = cellBox;
      let embedded;
      if (options.fitMode === 'crop') {
        const cropped = await cropImageToBlob(photo, cellW, cellH);
        embedded = cropped.isPng ? await doc.embedPng(cropped.bytes) : await doc.embedJpg(cropped.bytes);
      } else {
        const norm = await normalizeToJpegOrPng(photo);
        embedded = norm.isPng ? await doc.embedPng(norm.bytes) : await doc.embedJpg(norm.bytes);
        drawRect = fitRectCentered(embedded.width, embedded.height, cellBox);
      }

      page.drawImage(embedded, {
        x: drawRect.x,
        y: drawRect.y,
        width: drawRect.width,
        height: drawRect.height,
      });

      if (options.showBorder) {
        page.drawRectangle({
          x: drawRect.x,
          y: drawRect.y,
          width: drawRect.width,
          height: drawRect.height,
          borderColor: rgb(0.75, 0.78, 0.84),
          borderWidth: 0.75,
        });
      }
      if (options.showCutGuides) {
        drawCutGuides(page, rgb, drawRect);
      }
    }
  }

  const pdfBytes = await doc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    pdfBlob: new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }),
    pageCount,
    widthPt: pageDims.widthPt,
    heightPt: pageDims.heightPt,
    cols,
    rows,
  };
}
