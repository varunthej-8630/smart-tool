import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import JsBarcode from 'jsbarcode';
import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  MultiFormatReader,
  RGBLuminanceSource,
} from '@zxing/library';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const assetsDir = path.join(root, 'assets');
const reportOut = path.join(root, '.tmp', 'm4-visual-report.html');

const executablePath = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

if (!executablePath) throw new Error('No local Chrome/Chromium executable found.');

// Generate REAL standards-compliant QR matrix and Code128 binary bars in Node (devDependencies only!)
const QR_PAYLOAD = 'PRINTHUB-M4-QR-VERIFY-2026:OK';
const qr = QRCode.create(QR_PAYLOAD, { errorCorrectionLevel: 'M' });
const qrMatrix = {
  size: qr.modules.size,
  data: Array.from(qr.modules.data),
};

const BARCODE_PAYLOAD = 'PH-2026-847291';
const bcObj = {};
JsBarcode(bcObj, BARCODE_PAYLOAD, { format: 'CODE128', displayValue: false });
const barcodeBits = bcObj.encodings.map((e) => e.data).join('');

function decodeQrFromRgba(rgba, width, height) {
  const res = jsQR(new Uint8ClampedArray(rgba), width, height);
  return res ? res.data : null;
}

function decodeBarcodeFromRgba(rgba, width, height) {
  const luminances = new Uint8ClampedArray(width * height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    luminances[i] = Math.round(0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2]);
  }
  const source = new RGBLuminanceSource(luminances, width, height);
  const bitmap = new BinaryBitmap(new HybridBinarizer(source));
  const reader = new MultiFormatReader();
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  try {
    return reader.decode(bitmap, hints).getText();
  } catch {
    return null;
  }
}

const STRICT_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' blob: data:;";

const TEST_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>M4 Safe Enhancement Test</title></head>
<body><script type="module" src="/test-m4.js"></script></body></html>`;

const TEST_JS = `
import { createBoundaryWorkerClient } from '/dist/index.js';

function drawPaper(ctx, q, fill = '#f8f7f3') {
  ctx.beginPath();
  ctx.moveTo(q[0].x, q[0].y);
  for (let i = 1; i < 4; i++) ctx.lineTo(q[i].x, q[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawTextLines(ctx, x, y, w, count, color = '#1e293b', lw = 4, gap = 28) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  for (let i = 0; i < count; i++) {
    ctx.beginPath();
    ctx.moveTo(x, y + i * gap);
    ctx.lineTo(x + w * (i % 3 === 0 ? 0.72 : 1), y + i * gap);
    ctx.stroke();
  }
}

function drawQrCode(ctx, qrMatrix, x, y, modulePx, fg = '#000000', bg = '#ffffff') {
  const quiet = 4;
  const total = (qrMatrix.size + quiet * 2) * modulePx;
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, total, total);
  ctx.fillStyle = fg;
  for (let r = 0; r < qrMatrix.size; r++) {
    for (let c = 0; c < qrMatrix.size; c++) {
      if (qrMatrix.data[r * qrMatrix.size + c]) {
        ctx.fillRect(x + (c + quiet) * modulePx, y + (r + quiet) * modulePx, modulePx, modulePx);
      }
    }
  }
}

function drawBarcode(ctx, bits, x, y, barW, barH, fg = '#000000', bg = '#ffffff') {
  const quiet = 12 * barW;
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, bits.length * barW + quiet * 2, barH + 20);
  ctx.fillStyle = fg;
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === '1') {
      ctx.fillRect(x + quiet + i * barW, y + 10, barW, barH);
    }
  }
}

function makeFixture(name, group, w, h, drawFn, extra = {}) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  drawFn(ctx, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  c.width = 0; c.height = 0;
  return { name, group, width: w, height: h, rgba: id.data, ...extra };
}

async function rgbaToDataUrl(rgba, w, h) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
  const scale = Math.min(1, 320 / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * scale));
  const th = Math.max(1, Math.round(h * scale));
  const tc = new OffscreenCanvas(tw, th);
  const tctx = tc.getContext('2d');
  tctx.drawImage(c, 0, 0, tw, th);
  c.width = 0; c.height = 0;
  const blob = await tc.convertToBlob({ type: 'image/jpeg', quality: 0.84 });
  tc.width = 0; tc.height = 0;
  return await new Promise((resolve) => {
    const r = new FileReader();
    r.onloadend = () => resolve(r.result);
    r.readAsDataURL(blob);
  });
}

function buildFixtures(qrMatrix, barcodeBits) {
  const W = 800, H = 600;
  const fullQ = [{ x: 4, y: 4 }, { x: W - 5, y: 4 }, { x: W - 5, y: H - 5 }, { x: 4, y: H - 5 }];
  const tiltedQ = [{ x: 130, y: 60 }, { x: 680, y: 78 }, { x: 700, y: 535 }, { x: 110, y: 515 }];
  const list = [];

  // 1. Already clean document -> must be already_good (unmodified!)
  list.push(makeFixture('01_already_clean', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#fafafa'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 620, 14, '#111827', 5, 32);
  }));

  // 2. Uneven illumination (dark left -> bright right)
  list.push(makeFixture('02_uneven_illumination', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#f8f8f6'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 620, 14, '#1e293b', 5, 32);
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, 'rgba(0,0,0,0.42)'); g.addColorStop(1, 'rgba(0,0,0,0.0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }));

  // 3. Strong shadows across tilted page
  list.push(makeFixture('03_strong_shadows', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#27272a'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, tiltedQ, '#f8fafc');
    drawTextLines(ctx, 180, 130, 440, 10, '#0f172a', 5, 36);
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, 'rgba(0,0,0,0.46)'); g.addColorStop(0.5, 'rgba(0,0,0,0.38)'); g.addColorStop(0.55, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }));

  // 4. Low contrast faded receipt
  list.push(makeFixture('04_low_contrast', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#d4d4d4'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 620, 14, '#7d7d7d', 5, 32);
  }));

  // 5. Faint grey text (must not be erased!)
  list.push(makeFixture('05_faint_grey_text', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#ededeb'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 620, 12, '#a3a3a3', 4, 34);
  }));

  // 6. Coloured paper (pastel blue — light-paper whitening gate must stay OFF)
  list.push(makeFixture('06_coloured_paper', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#bfdbfe'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 620, 13, '#1e3a8a', 5, 34);
  }));

  // 7. Blue and red stamps
  list.push(makeFixture('07_blue_red_stamps', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#e5e5e3'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 600, 9, '#1f2937', 4, 34);
    ctx.beginPath(); ctx.arc(240, 460, 62, 0, Math.PI * 2);
    ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 8; ctx.stroke();
    ctx.beginPath(); ctx.arc(540, 460, 56, 0, Math.PI * 2);
    ctx.strokeStyle = '#1d4ed8'; ctx.lineWidth = 7; ctx.stroke();
  }));

  // 8. Handwritten signature (blue ballpoint curve)
  list.push(makeFixture('08_handwritten_signature', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#dcdcd8'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 620, 9, '#1f2937', 4, 32);
    ctx.strokeStyle = '#1e40af'; ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(140, 470);
    ctx.bezierCurveTo(200, 390, 240, 520, 310, 445);
    ctx.bezierCurveTo(360, 395, 420, 510, 520, 460);
    ctx.bezierCurveTo(560, 440, 600, 470, 650, 455);
    ctx.stroke();
  }));

  // 9. Pencil marks (subtle warm-grey diagonal notes)
  list.push(makeFixture('09_pencil_marks', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#e6e4de'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 620, 8, '#1f2937', 4, 34);
    drawTextLines(ctx, 100, 400, 400, 4, '#94948f', 2.5, 28);
  }));

  // 10. Decorative certificate
  list.push(makeFixture('10_decorative_certificate', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#1f2937'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, tiltedQ, '#fefce8');
    ctx.strokeStyle = '#7c2d12'; ctx.lineWidth = 8; ctx.strokeRect(160, 105, 480, 390);
    ctx.strokeStyle = '#b45309'; ctx.lineWidth = 3; ctx.strokeRect(176, 121, 448, 358);
    drawTextLines(ctx, 210, 175, 380, 8, '#292524', 4, 34);
  }));

  // 11. Security-pattern-like background (subtle crosshatch guilloche)
  list.push(makeFixture('11_security_pattern', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#eef2f6'; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 1;
    for (let x = -H; x < W + H; x += 14) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + H, H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + H, 0); ctx.stroke();
    }
    drawTextLines(ctx, 80, 100, 620, 10, '#0f172a', 5, 36);
  }));

  // 12. Overexposed document
  list.push(makeFixture('12_overexposed', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 120, 620, 8, '#e5e5e5', 3, 40);
  }));

  // 13. Blurry document (smooth smeared gradients)
  list.push(makeFixture('13_blurry_document', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#cbd5e1'; ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(400, 300, 20, 400, 300, 360);
    g.addColorStop(0, '#94a3b8'); g.addColorStop(1, '#e2e8f0');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }));

  // 14. Glare patch on document
  list.push(makeFixture('14_glare_document', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#e2e8f0'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 620, 13, '#1e293b', 4, 34);
    const rg = ctx.createRadialGradient(440, 280, 40, 440, 280, 280);
    rg.addColorStop(0, 'rgba(255,255,255,1)'); rg.addColorStop(0.65, 'rgba(255,255,255,0.92)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
  }));

  // 15. Noisy JPEG-like image (deterministic pseudo-random speckle)
  list.push(makeFixture('15_noisy_document', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#dcdcdc'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 620, 12, '#262626', 4, 34);
    const id = ctx.getImageData(0, 0, W, H);
    let seed = 1337;
    for (let i = 0; i < id.data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      const noise = ((seed >>> 24) % 46) - 23;
      id.data[i] = Math.max(0, Math.min(255, id.data[i] + noise));
      id.data[i + 1] = Math.max(0, Math.min(255, id.data[i + 1] + noise));
      id.data[i + 2] = Math.max(0, Math.min(255, id.data[i + 2] + noise));
    }
    ctx.putImageData(id, 0, 0);
  }));

  // 16. Normal landscape photograph (must fallback_original)
  list.push(makeFixture('16_normal_photo', 'primary', W, H, (ctx) => {
    const sky = ctx.createLinearGradient(0, 0, 0, H * 0.6);
    sky.addColorStop(0, '#0284c7'); sky.addColorStop(1, '#bae6fd');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#15803d'; ctx.fillRect(0, H * 0.58, W, H * 0.42);
    ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.arc(620, 120, 58, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#475569'; ctx.beginPath(); ctx.moveTo(0, 380); ctx.lineTo(240, 180); ctx.lineTo(480, 380); ctx.fill();
  }));

  // 17. REAL machine-decodable QR code on tilted shadowed document
  list.push(makeFixture('17_real_qr_code', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#1e293b'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, tiltedQ, '#f8fafc');
    drawTextLines(ctx, 165, 130, 260, 8, '#1e293b', 4, 34);
    drawQrCode(ctx, qrMatrix, 430, 185, 6);
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, 'rgba(0,0,0,0.32)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }, { checkQr: true }));

  // 18. REAL machine-decodable Code128 barcode on shadowed full-frame document
  list.push(makeFixture('18_real_barcode_code128', 'primary', W, H, (ctx) => {
    ctx.fillStyle = '#f4f4f0'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 90, 95, 600, 7, '#111827', 4, 32);
    drawBarcode(ctx, barcodeBits, 140, 360, 3, 120);
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, 'rgba(0,0,0,0.30)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }, { checkBarcode: true }));

  // --- Separate validation fixtures (NOT used to tune thresholds) ---
  // V1. Invoice with shadow, blue ink, red seal, AND real QR code
  list.push(makeFixture('V1_validation_invoice_qr', 'validation', W, H, (ctx) => {
    ctx.fillStyle = '#292524'; ctx.fillRect(0, 0, W, H);
    const q = [{ x: 110, y: 55 }, { x: 690, y: 72 }, { x: 705, y: 545 }, { x: 95, y: 525 }];
    drawPaper(ctx, q, '#fcfbf7');
    drawTextLines(ctx, 150, 120, 320, 7, '#0f172a', 4, 30);
    drawQrCode(ctx, qrMatrix, 450, 160, 5);
    ctx.beginPath(); ctx.arc(215, 430, 42, 0, Math.PI * 2);
    ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 6; ctx.stroke();
    ctx.strokeStyle = '#1d4ed8'; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(310, 445); ctx.quadraticCurveTo(380, 390, 450, 445); ctx.stroke();
    const g = ctx.createLinearGradient(0, 0, W, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.35)'); g.addColorStop(0.55, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }, { checkQr: true }));

  // V2. Dim cream document with Code128 barcode & faint pencil note
  list.push(makeFixture('V2_validation_dim_barcode', 'validation', W, H, (ctx) => {
    ctx.fillStyle = '#dddad2'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 80, 90, 620, 6, '#334155', 4, 32);
    drawTextLines(ctx, 80, 310, 360, 2, '#9a968e', 2.5, 26);
    drawBarcode(ctx, barcodeBits, 140, 390, 3, 110);
  }, { checkBarcode: true }));

  // V3. Clean full-frame high-contrast document (must be already_good!)
  list.push(makeFixture('V3_validation_clean_doc', 'validation', W, H, (ctx) => {
    ctx.fillStyle = '#f9fafb'; ctx.fillRect(0, 0, W, H);
    drawTextLines(ctx, 90, 100, 600, 12, '#0f172a', 5, 34);
  }));

  // Draw tiny outer frame on blank/full-frame docs? No — keep full-frame natural.
  void fullQ;
  return list;
}

window.__runM4Tests = async function (qrMatrix, barcodeBits) {
  const cspViolations = [];
  window.addEventListener('securitypolicyviolation', (e) => {
    cspViolations.push(e.effectiveDirective + ': ' + e.blockedURI);
  });

  const client = createBoundaryWorkerClient({
    opencvJsUrl: '/smart-tools/opencv.js',
    workerUrl: '/dist/geometry.worker.js',
    timeoutMs: 30_000,
  });

  const fixtures = buildFixtures(qrMatrix, barcodeBits);
  const rows = [];
  const codeBuffers = [];
  const heapStart = performance.memory ? performance.memory.usedJSHeapSize : null;

  for (const fx of fixtures) {
    const origSnap = fx.rgba.slice();
    const res = await client.processDocument(
      { width: fx.width, height: fx.height, rgba: fx.rgba },
      { width: fx.width, height: fx.height, rgba: fx.rgba },
      { retainCandidate: true, confidenceThreshold: 0.65, workingMaxEdge: 2480, insetPx: 0 },
    );

    const bytesIntact = origSnap.every((v, i) => v === fx.rgba[i]);
    const origThumb = await rgbaToDataUrl(fx.rgba, fx.width, fx.height);
    const warpedThumb = res.warped ? await rgbaToDataUrl(res.warped.rgba, res.warped.width, res.warped.height) : origThumb;
    const candThumb = res.candidateEnhanced
      ? await rgbaToDataUrl(res.candidateEnhanced.rgba, res.candidateEnhanced.width, res.candidateEnhanced.height)
      : (res.enhancement?.enhancementApplied && res.finalImage ? await rgbaToDataUrl(res.finalImage.rgba, res.finalImage.width, res.finalImage.height) : null);
    const finalThumb = res.finalImage
      ? await rgbaToDataUrl(res.finalImage.rgba, res.finalImage.width, res.finalImage.height)
      : origThumb;

    if (fx.checkQr || fx.checkBarcode) {
      const targetFinal = res.finalImage ?? { width: fx.width, height: fx.height, rgba: fx.rgba };
      codeBuffers.push({
        name: fx.name,
        checkQr: Boolean(fx.checkQr),
        checkBarcode: Boolean(fx.checkBarcode),
        before: { width: fx.width, height: fx.height, rgba: fx.rgba },
        warped: res.warped ? { width: res.warped.width, height: res.warped.height, rgba: res.warped.rgba } : null,
        after: { width: targetFinal.width, height: targetFinal.height, rgba: targetFinal.rgba },
      });
    }

    rows.push({
      name: fx.name,
      group: fx.group,
      status: res.status,
      modified: res.modified,
      boundaryOutcome: res.boundary.outcome,
      enhancementApplied: res.enhancement?.enhancementApplied ?? false,
      revertedByGuard: res.enhancement?.revertedByGuard ?? false,
      appliedSteps: res.enhancement?.appliedSteps ?? [],
      planReasons: res.enhancement?.plan.reasons ?? [],
      skipReason: res.enhancement?.plan.skipReason ?? null,
      guardViolations: res.enhancement?.guardResult?.violations.map((v) => v.code) ?? [],
      chromaDeltaMean: res.enhancement?.guardResult?.chromaDeltaMean ?? null,
      faintStrokeRetentionPct: res.enhancement?.guardResult?.faintStrokeRetentionPct ?? null,
      warnings: res.warnings.map((w) => w.code),
      metricsBefore: res.enhancement?.metricsBefore ?? null,
      metricsFinal: res.enhancement?.metricsFinal ?? null,
      timingsMs: res.timingsMs,
      loadMs: res.loadMs,
      leakedHandles: res.leakedHandles,
      cspWarnings: res.cspWarnings,
      bytesIntact,
      origThumb,
      warpedThumb,
      candThumb,
      finalThumb,
    });
  }

  // Sequential 10-run memory stability test on uneven-illumination fixture
  const seqFx = fixtures[1];
  const seqHeapSamples = [];
  let seqMaxLeaked = 0;
  for (let i = 0; i < 10; i++) {
    const r = await client.processDocument(
      { width: seqFx.width, height: seqFx.height, rgba: seqFx.rgba },
      { width: seqFx.width, height: seqFx.height, rgba: seqFx.rgba },
    );
    seqMaxLeaked = Math.max(seqMaxLeaked, r.leakedHandles);
    if (performance.memory) seqHeapSamples.push(performance.memory.usedJSHeapSize);
  }

  const heapEnd = performance.memory ? performance.memory.usedJSHeapSize : null;
  client.terminate();
  const results = [];
  window.__codeBuffers = codeBuffers;
  return {
    rows,
    codeBufferCount: codeBuffers.length,
    heapStart,
    heapEnd,
    seqHeapSamples,
    seqMaxLeaked,
    workerActiveAfterTerminate: client.isWorkerActive(),
    cspViolations,
  };
};
window.__readCodeBufferBase64 = function (idx) {
  const cb = window.__codeBuffers[idx];
  const enc = (img) => {
    if (!img) return null;
    const u8 = new Uint8Array(img.rgba.buffer, img.rgba.byteOffset, img.rgba.byteLength);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return { width: img.width, height: img.height, b64: btoa(bin) };
  };
  return { name: cb.name, checkQr: cb.checkQr, checkBarcode: cb.checkBarcode, before: enc(cb.before), warped: enc(cb.warped), after: enc(cb.after) };
};
`;

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
  if (p === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Content-Security-Policy', STRICT_CSP); res.end(TEST_HTML); return; }
  if (p === '/test-m4.js') { res.setHeader('Content-Type', 'application/javascript; charset=utf-8'); res.setHeader('Content-Security-Policy', STRICT_CSP); res.end(TEST_JS); return; }
  if (p.startsWith('/dist/')) {
    const f = path.join(distDir, path.basename(p));
    if (!fs.existsSync(f)) { res.statusCode = 404; res.end('missing'); return; }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8'); res.setHeader('Content-Security-Policy', STRICT_CSP); fs.createReadStream(f).pipe(res); return;
  }
  if (p.startsWith('/smart-tools/')) {
    const f = path.join(assetsDir, path.basename(p));
    if (!fs.existsSync(f)) { res.statusCode = 404; res.end('missing'); return; }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8'); res.setHeader('Content-Security-Policy', STRICT_CSP); fs.createReadStream(f).pipe(res); return;
  }
  res.statusCode = 404; res.end('Not found');
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });

try {
  const page = await browser.newPage();
  const externalRequests = [];
  const consoleErrors = [];
  const pageErrors = [];
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(url) && !u.startsWith('blob:') && !u.startsWith('data:')) externalRequests.push(u);
  });
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(url, { waitUntil: 'networkidle' });
  const data = await page.evaluate(
    ([q, b]) => window.__runM4Tests(q, b),
    [qrMatrix, barcodeBits],
  );

  // Decode REAL QR codes & Code128 barcodes BEFORE, AFTER WARP, and AFTER FINAL (fetched 1 at a time)!
  const codeVerification = [];
  for (let i = 0; i < data.codeBufferCount; i++) {
    const cb = await page.evaluate((idx) => window.__readCodeBufferBase64(idx), i);
    const decode = (img) => {
      if (!img) return null;
      const bytes = Buffer.from(img.b64, 'base64');
      return cb.checkQr
        ? decodeQrFromRgba(bytes, img.width, img.height)
        : decodeBarcodeFromRgba(bytes, img.width, img.height);
    };
    const expected = cb.checkQr ? QR_PAYLOAD : BARCODE_PAYLOAD;
    const beforeDecoded = decode(cb.before);
    const warpedDecoded = decode(cb.warped);
    const afterDecoded = decode(cb.after);
    codeVerification.push({
      name: cb.name,
      type: cb.checkQr ? 'QR' : 'CODE_128',
      expected,
      beforeDecoded,
      warpedDecoded,
      afterDecoded,
      survived: afterDecoded === expected,
    });
  }

  // Build HTML visual report at .tmp/m4-visual-report.html
  fs.mkdirSync(path.dirname(reportOut), { recursive: true });
  const cards = data.rows.map((r) => {
    const codeLine = codeVerification.find((c) => c.name === r.name);
    const mb = r.metricsBefore;
    const mf = r.metricsFinal;
    const metricsLine = mb && mf
      ? `bright ${mb.meanBrightness}→${mf.meanBrightness} | contrast ${mb.contrastSpread}→${mf.contrastSpread} | uneven ${mb.unevenIllumination}→${mf.unevenIllumination} | sharp ${mb.sharpnessVariance}→${mf.sharpnessVariance} | hlClip ${mb.highlightClipPct}%→${mf.highlightClipPct}% | color=${mb.colorfulnessScore} | lightBg=${mb.isLightPaperBackground}`
      : 'quality assessment skipped (boundary fallback)';
    return `
      <div style="border:1px solid ${r.revertedByGuard ? '#d97706' : '#cbd5e1'};border-radius:8px;padding:12px;margin:14px 0;background:#fff;">
        <h3 style="margin:0 0 6px;">[${r.group}] ${r.name} — <code>${r.status}</code> ${r.revertedByGuard ? '<span style="color:#b45309;">(REVERTED BY GUARD)</span>' : ''}</h3>
        <div style="font-size:12px;color:#334155;margin-bottom:4px;">
          boundary=${r.boundaryOutcome} | steps=[${r.appliedSteps.join(', ') || 'none'}] | warnings=[${r.warnings.join(', ') || 'none'}] | guardViolations=[${r.guardViolations.join(', ') || 'none'}] | chromaΔ=${r.chromaDeltaMean ?? 'n/a'} | faintRet=${r.faintStrokeRetentionPct ?? 'n/a'}%
        </div>
        <div style="font-size:12px;color:#475569;margin-bottom:6px;">${metricsLine}</div>
        ${codeLine ? `<div style="font-size:12px;margin-bottom:6px;color:${codeLine.survived ? '#15803d' : '#b91c1c'};"><strong>${codeLine.type}:</strong> before=${codeLine.beforeDecoded} | warped=${codeLine.warpedDecoded} | after=${codeLine.afterDecoded} | survived=${codeLine.survived}</div>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <div><div style="font-size:11px;font-weight:600;">Original</div><img src="${r.origThumb}" style="max-width:220px;border:1px solid #cbd5e1;"/></div>
          <div><div style="font-size:11px;font-weight:600;">Perspective-Corrected</div><img src="${r.warpedThumb}" style="max-width:220px;border:1px solid #cbd5e1;"/></div>
          ${r.candThumb ? `<div><div style="font-size:11px;font-weight:600;">Enhanced Candidate</div><img src="${r.candThumb}" style="max-width:220px;border:1px solid #cbd5e1;"/></div>` : ''}
          <div><div style="font-size:11px;font-weight:600;">Final Selected (${r.status})</div><img src="${r.finalThumb}" style="max-width:220px;border:1px solid #cbd5e1;"/></div>
        </div>
      </div>`;
  }).join('\n');

  fs.writeFileSync(reportOut, `<!doctype html><html><head><meta charset="utf-8"><title>M4 Visual Verification Report</title></head><body style="font-family:system-ui,sans-serif;background:#f1f5f9;padding:20px;"><h1>PrintHub Smart Tools — M4 Safe Enhancement Visual Report</h1><p>Synthetic fixtures only (including real generated QR &amp; Code128 payloads).</p>${cards}</body></html>`);

  const summaryRows = data.rows.map(({ origThumb, warpedThumb, candThumb, finalThumb, ...rest }) => rest);
  console.log(JSON.stringify({
    chromeVersion: browser.version(),
    visualReportPath: reportOut,
    heapStartBytes: data.heapStart,
    heapEndBytes: data.heapEnd,
    seqHeapSamplesBytes: data.seqHeapSamples,
    seqMaxLeakedHandles: data.seqMaxLeaked,
    workerActiveAfterTerminate: data.workerActiveAfterTerminate,
    externalRequests,
    consoleErrors,
    pageErrors,
    cspViolations: data.cspViolations,
    codeVerification,
    fixtures: summaryRows,
  }, null, 2));

  const badCodes = codeVerification.filter((c) => !c.survived);
  const hardFail =
    externalRequests.length > 0 ||
    consoleErrors.length > 0 ||
    pageErrors.length > 0 ||
    data.cspViolations.length > 0 ||
    data.seqMaxLeaked !== 0 ||
    data.workerActiveAfterTerminate ||
    summaryRows.some((r) => r.leakedHandles !== 0 || !r.bytesIntact || r.cspWarnings.length > 0) ||
    badCodes.length > 0;

  if (hardFail) {
    console.error('M4 VERIFICATION FAILED', { badCodes, cspViolations: data.cspViolations, consoleErrors, pageErrors });
    process.exitCode = 1;
  } else {
    console.log(`M4 BROWSER VERIFICATION PASSED (${summaryRows.length} fixtures, ${codeVerification.length}/${codeVerification.length} QR/barcode payloads intact, 0 leaks, 0 CSP warnings).`);
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
