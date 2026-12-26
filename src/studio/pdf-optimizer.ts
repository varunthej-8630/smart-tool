import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from 'pdf-lib';
import type { PdfAnalysisReport, PdfImageInspection, PdfOptimizeProfile, PdfOptimizeResult } from './types.js';

const PROFILE_SETTINGS: Record<PdfOptimizeProfile, { maxEdge: number; jpegQuality: number; minBytesToTouch: number }> = {
  small: { maxEdge: 1100, jpegQuality: 0.62, minBytesToTouch: 20_000 },
  balanced: { maxEdge: 1650, jpegQuality: 0.76, minBytesToTouch: 30_000 },
  print: { maxEdge: 2350, jpegQuality: 0.86, minBytesToTouch: 50_000 },
};

function readFilterName(dict: PDFDict): string {
  const f = dict.get(PDFName.of('Filter'));
  if (!f) return 'None';
  return f.toString().replace(/^\//, '');
}

function readNum(dict: PDFDict, key: string): number {
  const v = dict.get(PDFName.of(key));
  return v instanceof PDFNumber ? v.asNumber() : 0;
}

/**
 * Inspects a PDF locally without rasterizing pages or modifying input bytes.
 */
export async function analyzePdfForOptimization(
  pdfBytes: Uint8Array,
  fileName = 'document.pdf',
): Promise<PdfAnalysisReport> {
  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: true, updateMetadata: false });
  const pages = doc.getPages().map((p, idx) => {
    const { width, height } = p.getSize();
    return {
      pageNumber: idx + 1,
      widthPt: Number(width.toFixed(2)),
      heightPt: Number(height.toFixed(2)),
      rotation: p.getRotation().angle,
    };
  });

  // Check signature presence (strictly read-only regex scan over raw PDF bytes)
  const latin1 = new TextDecoder('latin1').decode(pdfBytes);
  const sigMatches = latin1.match(/\/ByteRange\s*\[\s*\d+\s+\d+\s+\d+\s+\d+\s*\]/g) ?? [];
  const hasSignatures = sigMatches.length > 0;

  const images: PdfImageInspection[] = [];
  let totalImageBytes = 0;

  const objects = doc.context.enumerateIndirectObjects();
  for (const [ref, obj] of objects) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    const subtype = dict.get(PDFName.of('Subtype'));
    if (subtype?.toString() !== '/Image') continue;
    const width = readNum(dict, 'Width');
    const height = readNum(dict, 'Height');
    const bytes = obj.getContentsSize();
    const filter = readFilterName(dict);
    const cs = dict.get(PDFName.of('ColorSpace'))?.toString().replace(/^\//, '') ?? 'Unknown';
    totalImageBytes += bytes;
    const refPage = pages[0];
    const estDpi =
      refPage && width > 0
        ? Math.round((width / Math.max(1, refPage.widthPt / 72)) * 10) / 10
        : null;
    images.push({
      refKey: ref.toString(),
      pageNumbers: [],
      width,
      height,
      bytes,
      filter,
      colorSpace: cs,
      estimatedDpi: estDpi,
    });
  }

  const notes: string[] = [];
  if (hasSignatures) {
    notes.push('This PDF contains digital signatures. Optimizing creates a derivative copy and can invalidate original signatures.');
  }
  const hasLargeJpegs = images.some((i) => i.filter === 'DCTDecode' && i.bytes >= 25_000);
  const canOptimizeMeaningfully = hasLargeJpegs || pdfBytes.byteLength > 120_000;
  if (images.length === 0) {
    notes.push('No embedded raster images found; optimization only compacts PDF object structure (vectors & text preserved intact).');
  } else if (!hasLargeJpegs) {
    notes.push('Embedded images are already compact or lossless; text and vectors will be preserved without forced rasterization.');
  }

  return {
    fileName,
    fileSizeBytes: pdfBytes.byteLength,
    pageCount: pages.length,
    pages,
    imageCount: images.length,
    totalImageBytes,
    images,
    hasSignatures,
    signatureFieldCount: sigMatches.length,
    canOptimizeMeaningfully,
    notes,
  };
}

async function recompressJpegBytes(
  rawJpeg: Uint8Array,
  maxEdge: number,
  quality: number,
): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
    return null;
  }
  const blob = new Blob([rawJpeg as BlobPart], { type: 'image/jpeg' });
  let bmp: ImageBitmap | null = null;
  const canvas = document.createElement('canvas');
  try {
    bmp = await createImageBitmap(blob);
    const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
    const tw = Math.max(1, Math.round(bmp.width * scale));
    const th = Math.max(1, Math.round(bmp.height * scale));
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(bmp, 0, 0, tw, th);
    const outBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!outBlob) return null;
    return {
      bytes: new Uint8Array(await outBlob.arrayBuffer()),
      width: tw,
      height: th,
    };
  } catch {
    return null;
  } finally {
    if (bmp) bmp.close();
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Safely optimizes a PDF in-browser WITHOUT rasterizing entire pages.
 * - Preserves all vector graphics, selectable text, fonts, page sizes, and metadata.
 * - Recompresses/downsamples only embedded JPEG (`/DCTDecode`) image XObjects where
 *   the new stream is genuinely smaller.
 * - Never alters the input `pdfBytes` buffer.
 */
export async function optimizePdfBytes(
  pdfBytes: Uint8Array,
  profile: PdfOptimizeProfile,
  options?: { allowSignedDerivative?: boolean },
): Promise<PdfOptimizeResult> {
  const t0 = performance.now();
  const cfg = PROFILE_SETTINGS[profile];
  const warnings: string[] = [];

  const latin1 = new TextDecoder('latin1').decode(pdfBytes);
  const wasSigned = /\/ByteRange\s*\[\s*\d+\s+\d+\s+\d+\s+\d+\s*\]/.test(latin1);
  if (wasSigned && !options?.allowSignedDerivative) {
    throw new Error('This PDF is digitally signed. Confirm creating a derivative copy before optimizing.');
  }
  if (wasSigned) {
    warnings.push('Original PDF was digitally signed; this output is a derivative copy and original signatures may no longer validate.');
  }

  const doc = await PDFDocument.load(pdfBytes, { ignoreEncryption: false, updateMetadata: false });

  let imagesInspected = 0;
  let imagesRecompressed = 0;
  let imagesSkipped = 0;

  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    if (dict.get(PDFName.of('Subtype'))?.toString() !== '/Image') continue;
    imagesInspected++;

    const filter = readFilterName(dict);
    const origSize = obj.getContentsSize();
    // Only touch JPEG streams without soft-mask complications above minimum size
    if (filter !== 'DCTDecode' || origSize < cfg.minBytesToTouch || dict.has(PDFName.of('SMask')) || dict.has(PDFName.of('DecodeParms'))) {
      imagesSkipped++;
      continue;
    }

    const recompressed = await recompressJpegBytes(obj.contents, cfg.maxEdge, cfg.jpegQuality);
    if (!recompressed || recompressed.bytes.byteLength >= origSize * 0.96) {
      imagesSkipped++;
      continue;
    }

    // Preserve exact dictionary keys except updated dimensions & length
    const newDict = dict.clone(doc.context);
    newDict.set(PDFName.of('Width'), PDFNumber.of(recompressed.width));
    newDict.set(PDFName.of('Height'), PDFNumber.of(recompressed.height));
    newDict.set(PDFName.of('Length'), PDFNumber.of(recompressed.bytes.byteLength));
    newDict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
    const newStream = PDFRawStream.of(newDict, recompressed.bytes);
    doc.context.assign(ref, newStream);
    imagesRecompressed++;
  }

  const candidateBytes = await doc.save({ useObjectStreams: true, addDefaultPage: false });
  const originalBytes = pdfBytes.byteLength;
  const outputBytes = candidateBytes.byteLength;

  if (outputBytes >= originalBytes) {
    warnings.push('No meaningful size reduction was possible without lowering readability; output is kept compact at original size.');
  }

  const finalBytes = outputBytes < originalBytes ? candidateBytes : pdfBytes.slice();
  const savedBytes = Math.max(0, originalBytes - finalBytes.byteLength);
  const reductionPct = originalBytes > 0 ? Number(((savedBytes / originalBytes) * 100).toFixed(1)) : 0;

  return {
    pdfBytes: finalBytes,
    pdfBlob: new Blob([finalBytes as BlobPart], { type: 'application/pdf' }),
    profile,
    originalBytes,
    outputBytes: finalBytes.byteLength,
    savedBytes,
    reductionPct,
    pageCount: doc.getPageCount(),
    imagesInspected,
    imagesRecompressed,
    imagesSkipped,
    wasSigned,
    isDerivativeCopy: wasSigned,
    warnings,
    durationMs: Number((performance.now() - t0).toFixed(2)),
  };
}
