import { degrees, PDFDocument } from 'pdf-lib';
import { fitRectCentered, parsePageRangeList, resolvePageDimensions } from './print-layout.js';
import type { PdfPageDescriptor, StudioOrientation, StudioPaperSize } from './types.js';

export interface PdfMergeResult {
  pdfBytes: Uint8Array;
  pdfBlob: Blob;
  pageCount: number;
}

/**
 * Inspects page count & dimensions of a PDF cleanly without modifying input bytes.
 */
export async function inspectPdfPages(pdfBytes: Uint8Array, sourceIndex = 0): Promise<PdfPageDescriptor[]> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: false, updateMetadata: false });
  return doc.getPages().map((p, idx) => {
    const { width, height } = p.getSize();
    return {
      sourceIndex,
      pageNumber: idx + 1,
      rotationDeg: p.getRotation().angle,
      widthPt: Number(width.toFixed(2)),
      heightPt: Number(height.toFixed(2)),
    };
  });
}

/**
 * Merges multiple PDFs in the exact supplied order, preserving vectors/text/page sizes.
 */
export async function mergePdfBytes(sources: readonly Uint8Array[]): Promise<PdfMergeResult> {
  if (sources.length === 0) throw new Error('Select at least one PDF to merge.');
  const out = await PDFDocument.create();
  out.setCreator('Smart Document & Print Preparation Studio');
  out.setProducer('Smart Document & Print Preparation Studio');

  for (const bytes of sources) {
    const src = await PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false });
    const copied = await out.copyPages(src, src.getPageIndices());
    for (const page of copied) out.addPage(page);
  }

  const pdfBytes = await out.save({ useObjectStreams: true });
  return {
    pdfBytes,
    pdfBlob: new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }),
    pageCount: out.getPageCount(),
  };
}

/**
 * Assembles a new PDF from an arbitrary page plan (supports extract, reorder, rotate, delete).
 */
export async function rebuildPdfFromPlan(
  sources: readonly Uint8Array[],
  plan: ReadonlyArray<{ sourceIndex: number; pageNumber: number; extraRotationDeg?: number }>,
): Promise<PdfMergeResult> {
  if (plan.length === 0) throw new Error('At least one page must remain in the output PDF.');
  const loaded = await Promise.all(
    sources.map((bytes) => PDFDocument.load(bytes, { ignoreEncryption: false, updateMetadata: false })),
  );
  const out = await PDFDocument.create();
  out.setCreator('Smart Document & Print Preparation Studio');
  out.setProducer('Smart Document & Print Preparation Studio');

  for (const item of plan) {
    const src = loaded[item.sourceIndex];
    if (!src) throw new Error(`Invalid source PDF index: ${item.sourceIndex}`);
    const pageIdx = item.pageNumber - 1;
    const [copied] = await out.copyPages(src, [pageIdx]);
    if (!copied) throw new Error(`Page ${item.pageNumber} does not exist.`);
    if (item.extraRotationDeg) {
      const nextAngle = (copied.getRotation().angle + item.extraRotationDeg) % 360;
      copied.setRotation(degrees(nextAngle < 0 ? nextAngle + 360 : nextAngle));
    }
    out.addPage(copied);
  }

  const pdfBytes = await out.save({ useObjectStreams: true });
  return {
    pdfBytes,
    pdfBlob: new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }),
    pageCount: out.getPageCount(),
  };
}

/**
 * Splits a PDF into an extracted PDF using a range expression (e.g., `"1-3, 5"`).
 */
export async function extractPdfRange(pdfBytes: Uint8Array, rangeText: string): Promise<PdfMergeResult> {
  const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: false, updateMetadata: false });
  const pages = parsePageRangeList(rangeText, src.getPageCount());
  return rebuildPdfFromPlan(
    [pdfBytes],
    pages.map((pageNumber) => ({ sourceIndex: 0, pageNumber })),
  );
}

/**
 * Splits a PDF into separate single-range PDFs (one per comma-separated segment or every page).
 */
export async function splitPdfByRanges(
  pdfBytes: Uint8Array,
  rangeText: string,
): Promise<Array<{ label: string; result: PdfMergeResult }>> {
  const src = await PDFDocument.load(pdfBytes, { ignoreEncryption: false, updateMetadata: false });
  const total = src.getPageCount();
  const segments = rangeText.trim()
    ? rangeText.split(',').map((s) => s.trim()).filter(Boolean)
    : Array.from({ length: total }, (_, i) => String(i + 1));

  const outputs: Array<{ label: string; result: PdfMergeResult }> = [];
  for (const seg of segments) {
    const pages = parsePageRangeList(seg, total);
    const res = await rebuildPdfFromPlan(
      [pdfBytes],
      pages.map((pageNumber) => ({ sourceIndex: 0, pageNumber })),
    );
    outputs.push({ label: `pages-${seg.replace(/\s+/g, '')}`, result: res });
  }
  return outputs;
}

/**
 * Converts one or more JPEG/PNG/WebP images directly into a multi-page PDF without upscaling.
 */
export async function imagesToPdf(
  images: ReadonlyArray<{ bytes: Uint8Array; mimeType: string; width: number; height: number }>,
  options?: { paperSize?: StudioPaperSize; orientation?: StudioOrientation; marginPt?: number },
): Promise<PdfMergeResult> {
  if (images.length === 0) throw new Error('Select at least one image.');
  const doc = await PDFDocument.create();
  doc.setCreator('Smart Document & Print Preparation Studio');
  doc.setProducer('Smart Document & Print Preparation Studio');

  const margin = Math.max(0, options?.marginPt ?? 18);
  for (const img of images) {
    const dims = resolvePageDimensions(
      options?.paperSize ?? 'A4',
      options?.orientation ?? 'auto',
      { contentAspectRatio: img.width / Math.max(1, img.height) },
    );
    const page = doc.addPage([dims.widthPt, dims.heightPt]);
    const embedded =
      img.mimeType === 'image/png' ? await doc.embedPng(img.bytes) : await doc.embedJpg(img.bytes);
    const placed = fitRectCentered(
      embedded.width,
      embedded.height,
      { x: margin, y: margin, width: dims.widthPt - margin * 2, height: dims.heightPt - margin * 2 },
      { preventUpscale: true },
    );
    page.drawImage(embedded, {
      x: placed.x,
      y: placed.y,
      width: placed.width,
      height: placed.height,
    });
  }

  const pdfBytes = await doc.save({ useObjectStreams: true });
  return {
    pdfBytes,
    pdfBlob: new Blob([pdfBytes as BlobPart], { type: 'application/pdf' }),
    pageCount: doc.getPageCount(),
  };
}
