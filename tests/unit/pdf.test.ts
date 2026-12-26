import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { createSmartToolsEngine } from '../../src/index.js';
import {
  buildPrintReadyPdf,
  computePdfPageLayout,
  DEFAULT_PDF_MARGIN_PT,
  isLowColorLineArtRgba,
  PAPER_SIZES_PT,
  resolvePdfPageMode,
} from '../../src/pdf/index.js';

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

describe('PDF layout & paper-size precedence (M5)', () => {
  it('defaults to A4 portrait with 18 pt margins and computes real effective DPI', () => {
    const layout = computePdfPageLayout(1754, 2480);
    expect(layout.pageModeResolved).toBe('A4');
    expect(layout.orientation).toBe('portrait');
    expect(layout.pageWidthPt).toBeCloseTo(PAPER_SIZES_PT.A4.width, 2);
    expect(layout.pageHeightPt).toBeCloseTo(PAPER_SIZES_PT.A4.height, 2);
    expect(layout.marginPt).toBe(DEFAULT_PDF_MARGIN_PT);
    // 2480 px placed across (841.89 - 36) pt = 805.89 pt = 11.193 in -> ~221.6 DPI (NOT 300!)
    expect(layout.effectiveDpiY).toBeGreaterThan(215);
    expect(layout.effectiveDpiY).toBeLessThan(230);
    expect(layout.effectiveDpiX).toBeCloseTo(layout.effectiveDpiY, 0);
  });

  it('auto-rotates A4 to landscape for wide images without stretching', () => {
    const layout = computePdfPageLayout(2480, 1754);
    expect(layout.orientation).toBe('landscape');
    expect(layout.pageWidthPt).toBeCloseTo(PAPER_SIZES_PT.A4.height, 2);
    expect(layout.pageHeightPt).toBeCloseTo(PAPER_SIZES_PT.A4.width, 2);
    const srcAspect = 2480 / 1754;
    const placedAspect = layout.placedWidthPt / layout.placedHeightPt;
    expect(placedAspect).toBeCloseTo(srcAspect, 2);
  });

  it('gives hostPaperSize strict precedence over pageMode', () => {
    expect(resolvePdfPageMode({ pageMode: 'fit', hostPaperSize: 'Letter' })).toBe('Letter');
    const layout = computePdfPageLayout(1200, 1600, { pageMode: 'A4', hostPaperSize: 'Legal' });
    expect(layout.pageWidthPt).toBeCloseTo(PAPER_SIZES_PT.Legal.width, 2);
    expect(layout.pageHeightPt).toBeCloseTo(PAPER_SIZES_PT.Legal.height, 2);
  });

  it('handles auto mode (snaps near-A4 vs fits narrow receipt) without inferring ID card size', () => {
    const nearA4 = computePdfPageLayout(1200, 1700, { pageMode: 'auto' });
    expect(nearA4.paperSizeLabel).toBe('A4 (auto)');

    const receipt = computePdfPageLayout(300, 1200, { pageMode: 'auto' });
    expect(receipt.paperSizeLabel).toBe('fit (auto)');
    expect(receipt.pageHeightPt).toBeGreaterThan(receipt.pageWidthPt * 2.5);
  });

  it('prevents upscaling very low-resolution images onto full A4', () => {
    const tiny = computePdfPageLayout(200, 150, { pageMode: 'A4' });
    expect(tiny.upscalingPrevented).toBe(true);
    expect(tiny.effectiveDpiX).toBeCloseTo(96, 0);
    expect(tiny.placedWidthPt).toBeLessThan(200);
  });
});

describe('line-art heuristic & pdf-lib output (M5)', () => {
  it('distinguishes flat B/W line art from colorful gradient photos', () => {
    const flat = new Uint8ClampedArray(40 * 40 * 4).fill(255);
    for (let i = 0; i < 40; i++) {
      const idx = (i * 40 + i) * 4;
      flat[idx] = 0;
      flat[idx + 1] = 0;
      flat[idx + 2] = 0;
    }
    expect(isLowColorLineArtRgba(flat, 40, 40)).toBe(true);

    const photo = new Uint8ClampedArray(60 * 60 * 4);
    for (let y = 0; y < 60; y++) {
      for (let x = 0; x < 60; x++) {
        const i = (y * 60 + x) * 4;
        photo[i] = (x * 4) % 256;
        photo[i + 1] = (y * 4) % 256;
        photo[i + 2] = ((x + y) * 3) % 256;
        photo[i + 3] = 255;
      }
    }
    expect(isLowColorLineArtRgba(photo, 60, 60)).toBe(false);
  });

  it('builds a valid single-page PDF with clean metadata and soft-target warning', async () => {
    const built = await buildPrintReadyPdf(TINY_PNG, 'image/png', 1, 1, {
      pageMode: 'A4',
      marginPt: 18,
      targetMaxBytes: 10, // force soft target exceeded warning
    });
    expect(built.pageCount).toBe(1);
    expect(built.exceededSoftTarget).toBe(true);
    expect(built.warnings.map((w) => w.code)).toContain('PDF_SOFT_TARGET_EXCEEDED');
    expect(built.compressionMethod).toBe('passthrough-png');

    // Parse back with pdf-lib without mutating metadata on load
    const parsed = await PDFDocument.load(built.pdfBytes, { updateMetadata: false });
    expect(parsed.getPageCount()).toBe(1);
    expect(parsed.getCreator()).toBe('PrintHub Smart Tools');
    expect(parsed.getProducer()).toBe('PrintHub Smart Tools');
    expect(parsed.getTitle()).toBe('Document');
    const size = parsed.getPage(0).getSize();
    expect(size.width).toBeCloseTo(PAPER_SIZES_PT.A4.width, 1);
    expect(size.height).toBeCloseTo(PAPER_SIZES_PT.A4.height, 1);
  });
});

describe('createSmartToolsEngine lifecycle (M5)', () => {
  it('stays lazy on creation and rejects calls cleanly after dispose()', async () => {
    const engine = createSmartToolsEngine({
      assets: { opencvJsUrl: '/smart-tools/opencv.js', workerUrl: '/smart-tools/geometry.worker.js' },
    });
    expect(engine.isWorkerActive()).toBe(false);
    engine.dispose();
    expect(engine.isWorkerActive()).toBe(false);
    const blob = new Blob([TINY_PNG], { type: 'image/png' });
    await expect(engine.improveDocument(blob)).rejects.toMatchObject({
      code: 'ABORTED',
      category: 'cancelled',
    });
  });
});
