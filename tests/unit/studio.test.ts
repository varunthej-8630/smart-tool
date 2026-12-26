import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  analyzePdfForOptimization,
  buildIdCopyPdf,
  buildPhotoCollagePdf,
  computeCoverCrop,
  extractPdfRange,
  fitRectCentered,
  getCollageGrid,
  imagesToPdf,
  inspectPdfPages,
  mergePdfBytes,
  optimizePdfBytes,
  parsePageRangeList,
  rebuildPdfFromPlan,
  resolvePageDimensions,
  splitPdfByRanges,
  STUDIO_PAPER_SIZES_PT,
  validatePdfSignatures,
} from '../../src/studio/index.js';

// Minimal valid 1x1 white PNG
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
  0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54,
  0x08, 0xd7, 0x63, 0xf8, 0xff, 0xff, 0x3f, 0x00,
  0x05, 0xfe, 0x02, 0xfe, 0xdc, 0xcc, 0x59, 0xe7,
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
  0xae, 0x42, 0x60, 0x82,
]);

function derLen(len: number): Uint8Array {
  if (len < 0x80) return Uint8Array.of(len);
  const bytes: number[] = [];
  let v = len;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v >>= 8;
  }
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

function derConcat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function derTlv(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const body = derConcat(...parts);
  return derConcat(Uint8Array.of(tag), derLen(body.length), body);
}

function derOid(oid: string): Uint8Array {
  const arcs = oid.split('.').map(Number);
  const body: number[] = [arcs[0]! * 40 + arcs[1]!];
  for (let i = 2; i < arcs.length; i++) {
    let n = arcs[i]!;
    const enc: number[] = [n & 0x7f];
    n >>= 7;
    while (n > 0) {
      enc.unshift(0x80 | (n & 0x7f));
      n >>= 7;
    }
    body.push(...enc);
  }
  return derTlv(0x06, Uint8Array.from(body));
}

function toHex(buf: Uint8Array): string {
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function createSamplePdf(pageCount: number, size: [number, number] = [595.28, 841.89]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    const p = doc.addPage(size);
    p.drawText(`DocPrep Studio Test Page ${i + 1}`, { x: 72, y: size[1] - 72, size: 18 });
  }
  return doc.save({ useObjectStreams: false });
}

/**
 * Builds a minimal genuinely signed PDF (RSA-2048 + SHA-256 CMS SignedData)
 * using Web Crypto so we can test real ByteRange verification offline.
 */
async function createSyntheticSignedPdf(): Promise<Uint8Array> {
  const kp = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', kp.publicKey));
  const cn = (val: string) =>
    derTlv(0x30, derTlv(0x31, derTlv(0x30, derOid('2.5.4.3'), derTlv(0x0c, new TextEncoder().encode(val)))));
  const validity = derTlv(
    0x30,
    derTlv(0x17, new TextEncoder().encode('250101000000Z')),
    derTlv(0x17, new TextEncoder().encode('300101000000Z')),
  );
  const rsaSha256Alg = derTlv(0x30, derOid('1.2.840.113549.1.1.11'), derTlv(0x05));
  const sha256Alg = derTlv(0x30, derOid('2.16.840.1.101.3.4.2.1'), derTlv(0x05));
  const tbs = derTlv(
    0x30,
    derTlv(0xa0, derTlv(0x02, Uint8Array.of(2))),
    derTlv(0x02, Uint8Array.of(1)),
    rsaSha256Alg,
    cn('DocPrep Test CA'),
    validity,
    cn('Synthetic Signer'),
    spki,
  );
  const certSig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, tbs));
  const cert = derTlv(0x30, tbs, rsaSha256Alg, derTlv(0x03, Uint8Array.of(0), certSig));

  const enc = new TextEncoder();
  const placeholderLen = 4096; // hex chars
  const baseHeader =
    '%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n' +
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n' +
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\n' +
    '4 0 obj << /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached ' +
    '/Name (Synthetic Signer) /Reason (Unit test) /Location (Local) ' +
    '/ByteRange [0000000000 0000000000 0000000000 0000000000] /Contents <';
  const suffix = '> >> endobj\n%%EOF\n';
  const fullPlaceholder = baseHeader + '0'.repeat(placeholderLen) + suffix;
  const pdfBytes = enc.encode(fullPlaceholder);

  const contentsLtIdx = baseHeader.length - 1;
  const contentsGtIdx = contentsLtIdx + 1 + placeholderLen;
  const br0 = 0;
  const br1 = contentsLtIdx;
  const br2 = contentsGtIdx + 1;
  const br3 = pdfBytes.length - br2;

  const brStr = `[${String(br0).padStart(10, '0')} ${String(br1).padStart(10, '0')} ${String(br2).padStart(10, '0')} ${String(br3).padStart(10, '0')}]`;
  const brPos = fullPlaceholder.indexOf('[0000000000');
  pdfBytes.set(enc.encode(brStr), brPos);

  // Hash bytes covered by ByteRange
  const signedBytes = derConcat(pdfBytes.subarray(br0, br0 + br1), pdfBytes.subarray(br2, br2 + br3));
  const msgDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', signedBytes));

  const signedAttrs = derTlv(
    0x31,
    derTlv(0x30, derOid('1.2.840.113549.1.9.3'), derTlv(0x31, derOid('1.2.840.113549.1.7.1'))),
    derTlv(0x30, derOid('1.2.840.113549.1.9.4'), derTlv(0x31, derTlv(0x04, msgDigest))),
  );
  // Signature over signedAttrs (tag 0x31)
  const cmsSig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, signedAttrs));
  const signerInfo = derTlv(
    0x30,
    derTlv(0x02, Uint8Array.of(1)),
    derTlv(0x30, cn('DocPrep Test CA'), derTlv(0x02, Uint8Array.of(1))),
    sha256Alg,
    derTlv(0xa0, ...derConcat(signedAttrs.subarray(signedAttrs[1]! < 0x80 ? 2 : 2 + (signedAttrs[1]! & 0x7f))) ? [signedAttrs.subarray(signedAttrs[1]! < 0x80 ? 2 : 2 + (signedAttrs[1]! & 0x7f))] : []),
    rsaSha256Alg,
    derTlv(0x04, cmsSig),
  );
  const signedData = derTlv(
    0x30,
    derTlv(0x02, Uint8Array.of(1)),
    derTlv(0x31, sha256Alg),
    derTlv(0x30, derOid('1.2.840.113549.1.7.1')),
    derTlv(0xa0, cert),
    derTlv(0x31, signerInfo),
  );
  const contentInfo = derTlv(0x30, derOid('1.2.840.113549.1.7.2'), derTlv(0xa0, signedData));
  const hex = toHex(contentInfo).padEnd(placeholderLen, '0');
  expect(hex.length).toBe(placeholderLen);
  pdfBytes.set(enc.encode(hex), contentsLtIdx + 1);
  return pdfBytes;
}

describe('Studio print-layout helpers', () => {
  it('resolves standard, custom, and auto paper dimensions', () => {
    const a4p = resolvePageDimensions('A4', 'portrait');
    expect(a4p.widthPt).toBeCloseTo(STUDIO_PAPER_SIZES_PT.A4.widthPt, 2);
    expect(a4p.heightPt).toBeCloseTo(STUDIO_PAPER_SIZES_PT.A4.heightPt, 2);

    const a3l = resolvePageDimensions('A3', 'landscape');
    expect(a3l.widthPt).toBeGreaterThan(a3l.heightPt);

    const letter = resolvePageDimensions('Letter', 'portrait');
    expect(letter.widthPt).toBe(612);
    expect(letter.heightPt).toBe(792);

    const autoWide = resolvePageDimensions('Legal', 'auto', { contentAspectRatio: 1.5 });
    expect(autoWide.widthPt).toBe(1008);
    expect(autoWide.heightPt).toBe(612);

    const custom = resolvePageDimensions('Custom', 'portrait', { customWidthMm: 100, customHeightMm: 150 });
    expect(custom.widthPt).toBeCloseTo((100 * 72) / 25.4, 1);
    expect(custom.heightPt).toBeCloseTo((150 * 72) / 25.4, 1);
  });

  it('fits content preserving aspect ratio and optionally preventing upscale', () => {
    const box = { x: 10, y: 20, width: 400, height: 200 };
    const fit = fitRectCentered(200, 200, box);
    expect(fit.width).toBeCloseTo(200, 2);
    expect(fit.height).toBeCloseTo(200, 2);
    expect(fit.x).toBeCloseTo(110, 2);

    const noUp = fitRectCentered(100, 100, box, { preventUpscale: true, maxPxToPtScale: 0.75 });
    expect(noUp.width).toBeCloseTo(75, 2);
    expect(noUp.height).toBeCloseTo(75, 2);
  });

  it('computes collage grids for all presets in portrait and landscape', () => {
    expect(getCollageGrid(2, false)).toEqual({ cols: 1, rows: 2 });
    expect(getCollageGrid(2, true)).toEqual({ cols: 2, rows: 1 });
    expect(getCollageGrid(4, false)).toEqual({ cols: 2, rows: 2 });
    expect(getCollageGrid(6, true)).toEqual({ cols: 3, rows: 2 });
    expect(getCollageGrid(8, false)).toEqual({ cols: 2, rows: 4 });
    expect(getCollageGrid(9, false)).toEqual({ cols: 3, rows: 3 });
    expect(getCollageGrid(12, true)).toEqual({ cols: 4, rows: 3 });
  });

  it('computes centered cover-crop rects without distortion', () => {
    const cropWide = computeCoverCrop(1600, 800, 100, 100);
    expect(cropWide).toEqual({ sx: 400, sy: 0, sw: 800, sh: 800 });

    const cropTall = computeCoverCrop(800, 1600, 100, 100);
    expect(cropTall).toEqual({ sx: 0, sy: 400, sw: 800, sh: 800 });
  });

  it('parses page ranges and rejects invalid or out-of-bounds ranges', () => {
    expect(parsePageRangeList('', 4)).toEqual([1, 2, 3, 4]);
    expect(parsePageRangeList('1-3, 5, 4', 5)).toEqual([1, 2, 3, 5, 4]);
    expect(() => parsePageRangeList('0-2', 5)).toThrow(/out of bounds/);
    expect(() => parsePageRangeList('3-1', 5)).toThrow(/out of bounds/);
    expect(() => parsePageRangeList('1-9', 5)).toThrow(/out of bounds/);
    expect(() => parsePageRangeList('abc', 5)).toThrow(/Invalid page range/);
  });
});

describe('Studio PDF utilities', () => {
  it('merges, inspects, extracts, splits, and rebuilds PDFs with reorder/rotate/delete', async () => {
    const a = await createSamplePdf(2);
    const b = await createSamplePdf(3, [612, 792]);

    const pagesA = await inspectPdfPages(a);
    expect(pagesA).toHaveLength(2);
    expect(pagesA[0]!.pageNumber).toBe(1);

    const merged = await mergePdfBytes([a, b]);
    expect(merged.pageCount).toBe(5);

    const extracted = await extractPdfRange(merged.pdfBytes, '2, 4-5');
    expect(extracted.pageCount).toBe(3);

    const splits = await splitPdfByRanges(merged.pdfBytes, '1-2, 3-5');
    expect(splits).toHaveLength(2);
    expect(splits[0]!.label).toBe('pages-1-2');
    expect(splits[0]!.result.pageCount).toBe(2);
    expect(splits[1]!.label).toBe('pages-3-5');
    expect(splits[1]!.result.pageCount).toBe(3);

    const rebuilt = await rebuildPdfFromPlan([a, b], [
      { sourceIndex: 1, pageNumber: 3, extraRotationDeg: 90 },
      { sourceIndex: 0, pageNumber: 1, extraRotationDeg: 180 },
    ]);
    expect(rebuilt.pageCount).toBe(2);
    const inspected = await inspectPdfPages(rebuilt.pdfBytes);
    expect(inspected[0]!.rotationDeg).toBe(90);
    expect(inspected[1]!.rotationDeg).toBe(180);
  });

  it('converts images to multi-page PDF preserving aspect ratio', async () => {
    const res = await imagesToPdf(
      [
        { bytes: TINY_PNG, mimeType: 'image/png', width: 800, height: 1200 },
        { bytes: TINY_PNG, mimeType: 'image/png', width: 1200, height: 800 },
      ],
      { paperSize: 'A4', orientation: 'auto', marginPt: 18 },
    );
    expect(res.pageCount).toBe(2);
    const pages = await inspectPdfPages(res.pdfBytes);
    expect(pages[0]!.heightPt).toBeGreaterThan(pages[0]!.widthPt);
    expect(pages[1]!.widthPt).toBeGreaterThan(pages[1]!.heightPt);
  });
});

describe('Studio ID Copy & Photo Collage PDF builders', () => {
  const side = {
    blob: new Blob([TINY_PNG], { type: 'image/png' }),
    mimeType: 'image/png' as const,
    width: 1000,
    height: 630,
  };

  it('builds side-by-side, vertical, front-only, back-only, and multi-copy ID sheets', async () => {
    const sbs = await buildIdCopyPdf(side, side, { layout: 'side-by-side', copies: 2, showCutGuides: true, showBorder: true });
    expect(sbs.pageCount).toBe(1);
    expect(sbs.pdfBytes.byteLength).toBeGreaterThan(500);

    const vert = await buildIdCopyPdf(side, side, { layout: 'vertical', copies: 1 });
    expect(vert.pageCount).toBe(1);

    const frontOnly = await buildIdCopyPdf(side, null, { layout: 'front-only', copies: 1 });
    expect(frontOnly.pageCount).toBe(1);

    const backOnly = await buildIdCopyPdf(null, side, { layout: 'back-only', copies: 3 });
    expect(backOnly.pageCount).toBe(1);

    await expect(buildIdCopyPdf(side, null, { layout: 'side-by-side', copies: 1 })).rejects.toThrow(/both front and back/);
  });

  it('builds multi-page photo collage PDFs across presets without distortion', async () => {
    const photos = Array.from({ length: 5 }, (_, i) => ({
      id: `p-${i}`,
      name: `photo-${i}.png`,
      blob: new Blob([TINY_PNG], { type: 'image/png' }),
      mimeType: 'image/png',
      width: 1000,
      height: 750,
    }));

    const sheet4 = await buildPhotoCollagePdf(photos, { preset: 4, fitMode: 'fit', showBorder: true, showCutGuides: true });
    expect(sheet4.pageCount).toBe(2);
    expect(sheet4.cols).toBe(2);
    expect(sheet4.rows).toBe(2);

    const sheet12 = await buildPhotoCollagePdf(photos, { preset: 12, fitMode: 'fit', orientation: 'landscape' });
    expect(sheet12.pageCount).toBe(1);
    expect(sheet12.cols).toBe(4);
    expect(sheet12.rows).toBe(3);

    await expect(buildPhotoCollagePdf([], { preset: 4, fitMode: 'fit' })).rejects.toThrow(/at least one photo/);
  });
});

describe('Studio PDF Optimizer', () => {
  it('analyzes vector-only PDFs safely without altering input bytes', async () => {
    const pdf = await createSamplePdf(2);
    const copy = pdf.slice();
    const report = await analyzePdfForOptimization(pdf, 'vector.pdf');
    expect(report.pageCount).toBe(2);
    expect(report.imageCount).toBe(0);
    expect(report.hasSignatures).toBe(false);
    expect(pdf).toEqual(copy);

    const res = await optimizePdfBytes(pdf, 'balanced');
    expect(res.pageCount).toBe(2);
    expect(res.imagesRecompressed).toBe(0);
    expect(res.outputBytes).toBeLessThanOrEqual(res.originalBytes);
  });

  it('protects signed PDFs unless derivative copy is explicitly allowed', async () => {
    const signedPdf = await createSyntheticSignedPdf();
    const analysis = await analyzePdfForOptimization(signedPdf, 'signed.pdf');
    expect(analysis.hasSignatures).toBe(true);
    expect(analysis.signatureFieldCount).toBe(1);

    await expect(optimizePdfBytes(signedPdf, 'balanced')).rejects.toThrow(/digitally signed/);

    const derivative = await optimizePdfBytes(signedPdf, 'balanced', { allowSignedDerivative: true });
    expect(derivative.wasSigned).toBe(true);
    expect(derivative.isDerivativeCopy).toBe(true);
    expect(derivative.warnings.some((w) => /derivative copy/i.test(w))).toBe(true);
  });
});

describe('Studio Signature Validator', () => {
  it('reports no_signatures for ordinary unsigned PDFs', async () => {
    const pdf = await createSamplePdf(1);
    const report = await validatePdfSignatures(pdf, 'unsigned.pdf');
    expect(report.overallStatus).toBe('no_signatures');
    expect(report.signatureCount).toBe(0);
  });

  it('reports unable_to_verify honestly for malformed ByteRange/Contents payloads', async () => {
    const malformed = new TextEncoder().encode(
      '%PDF-1.4\n1 0 obj << /ByteRange [0 10 20 5] /Contents <DEADBEEF> >> endobj\n%%EOF',
    );
    const report = await validatePdfSignatures(malformed, 'malformed.pdf');
    expect(report.signatureCount).toBe(1);
    expect(report.overallStatus).toBe('unable_to_verify');
    expect(report.signatures[0]!.trustEstablished).toBe(false);
  });

  it('verifies genuine RSA-SHA256 CMS signature as valid_untrusted (never faking trusted)', async () => {
    const signedPdf = await createSyntheticSignedPdf();
    const report = await validatePdfSignatures(signedPdf, 'signed.pdf');
    expect(report.signatureCount).toBe(1);
    expect(report.signatures[0]!.cryptographicallyValid).toBe(true);
    expect(report.signatures[0]!.trustEstablished).toBe(false);
    expect(report.signatures[0]!.signerName).toBe('Synthetic Signer');
    expect(report.signatures[0]!.digestAlgorithm).toBe('SHA-256');
    expect(report.overallStatus).toBe('valid_untrusted');
  });

  it('detects trailing modification after signing as modified', async () => {
    const signedPdf = await createSyntheticSignedPdf();
    const appended = derConcat(signedPdf, new TextEncoder().encode('% tampered trailing comment\n'));
    const report = await validatePdfSignatures(appended, 'modified.pdf');
    expect(report.overallStatus).toBe('modified');
    expect(report.signatures[0]!.coversWholeDocument).toBe(false);
  });

  it('detects in-place tampering inside the signed ByteRange as modified or invalid', async () => {
    const signedPdf = await createSyntheticSignedPdf();
    const tampered = signedPdf.slice();
    const idx = new TextDecoder('latin1').decode(tampered).indexOf('Unit test');
    expect(idx).toBeGreaterThan(0);
    tampered[idx] = 'X'.charCodeAt(0);
    const report = await validatePdfSignatures(tampered, 'tampered.pdf');
    expect(['modified', 'invalid']).toContain(report.overallStatus);
    expect(report.signatures[0]!.trustEstablished).toBe(false);
  });
});
