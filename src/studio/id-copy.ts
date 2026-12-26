import { PDFDocument, rgb } from 'pdf-lib';
import { drawCutGuides, fitRectCentered, hexToRgbUnit, resolvePageDimensions } from './print-layout.js';
import type { IdCopyExportOptions, PlacedRect } from './types.js';

export interface IdCardSideInput {
  blob: Blob;
  mimeType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}

export interface IdCopyBuildResult {
  pdfBytes: Uint8Array;
  pdfBlob: Blob;
  pageCount: number;
  widthPt: number;
  heightPt: number;
}

async function embedImage(doc: PDFDocument, side: IdCardSideInput) {
  const bytes = new Uint8Array(await side.blob.arrayBuffer());
  return side.mimeType === 'image/png' ? doc.embedPng(bytes) : doc.embedJpg(bytes);
}

/**
 * Generates an aspect-ratio-preserving ID Copy print sheet PDF.
 * - Never stretches or clips cards.
 * - Supports side-by-side, vertical, front-only, and back-only layouts.
 * - Optional multiple copies per sheet (`1–4` pairs/cards).
 * - Never infers physical ID dimensions blindly from pixel ratios.
 */
export async function buildIdCopyPdf(
  front: IdCardSideInput | null,
  back: IdCardSideInput | null,
  options: IdCopyExportOptions,
): Promise<IdCopyBuildResult> {
  if ((options.layout === 'front-only' && !front) || (options.layout === 'back-only' && !back)) {
    throw new Error('Please upload the required side for the selected layout.');
  }
  if ((options.layout === 'side-by-side' || options.layout === 'vertical') && (!front || !back)) {
    throw new Error('Please upload both front and back sides for a two-sided layout.');
  }

  const doc = await PDFDocument.create();
  doc.setCreator('Smart Document & Print Preparation Studio');
  doc.setProducer('Smart Document & Print Preparation Studio');

  const pageDims = resolvePageDimensions(
    options.paperSize ?? 'A4',
    options.orientation ?? 'portrait',
    { customWidthMm: options.customWidthMm, customHeightMm: options.customHeightMm },
  );

  const margin = Math.max(8, options.marginPt ?? 24);
  const spacing = Math.max(4, options.spacingPt ?? 16);
  const copies = Math.max(1, Math.min(4, Math.round(options.copies ?? 1)));
  const bg = hexToRgbUnit(options.backgroundHex);

  const page = doc.addPage([pageDims.widthPt, pageDims.heightPt]);
  if (options.backgroundHex && options.backgroundHex.toLowerCase() !== '#ffffff') {
    page.drawRectangle({ x: 0, y: 0, width: pageDims.widthPt, height: pageDims.heightPt, color: rgb(bg.r, bg.g, bg.b) });
  }

  const frontImg = front ? await embedImage(doc, front) : null;
  const backImg = back ? await embedImage(doc, back) : null;

  const usableW = pageDims.widthPt - margin * 2;
  const usableH = pageDims.heightPt - margin * 2;
  const bandH = (usableH - spacing * (copies - 1)) / copies;

  const placeCard = (img: any, side: IdCardSideInput, slot: PlacedRect) => {
    const fitted = fitRectCentered(side.width, side.height, slot);
    page.drawImage(img, {
      x: fitted.x,
      y: fitted.y,
      width: fitted.width,
      height: fitted.height,
    });
    if (options.showBorder) {
      page.drawRectangle({
        x: fitted.x,
        y: fitted.y,
        width: fitted.width,
        height: fitted.height,
        borderColor: rgb(0.75, 0.78, 0.84),
        borderWidth: 0.75,
      });
    }
    if (options.showCutGuides) {
      drawCutGuides(page, rgb, fitted);
    }
  };

  for (let c = 0; c < copies; c++) {
    const bandY = pageDims.heightPt - margin - (c + 1) * bandH - c * spacing;
    const bandBox: PlacedRect = { x: margin, y: bandY, width: usableW, height: bandH };

    if (options.layout === 'front-only' && front && frontImg) {
      placeCard(frontImg, front, bandBox);
    } else if (options.layout === 'back-only' && back && backImg) {
      placeCard(backImg, back, bandBox);
    } else if (options.layout === 'side-by-side' && front && frontImg && back && backImg) {
      const slotW = (usableW - spacing) * 0.5;
      placeCard(frontImg, front, { x: margin, y: bandY, width: slotW, height: bandH });
      placeCard(backImg, back, { x: margin + slotW + spacing, y: bandY, width: slotW, height: bandH });
    } else if (options.layout === 'vertical' && front && frontImg && back && backImg) {
      const slotH = (bandH - spacing) * 0.5;
      placeCard(frontImg, front, { x: margin, y: bandY + slotH + spacing, width: usableW, height: slotH });
      placeCard(backImg, back, { x: margin, y: bandY, width: usableW, height: slotH });
    }
  }

  const pdfBytes = await doc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    pdfBlob: new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }),
    pageCount: 1,
    widthPt: pageDims.widthPt,
    heightPt: pageDims.heightPt,
  };
}
