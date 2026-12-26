import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const assetsDir = path.join(root, 'assets');
const reportOut = path.join(root, '.tmp', 'm3-visual-report.html');

const executablePath = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

if (!executablePath) throw new Error('No local Chrome/Chromium executable found.');

const STRICT_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' blob: data:;";

const TEST_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>M3 Boundary Detection & Perspective Test</title></head>
<body><script type="module" src="/test-m3.js"></script></body>
</html>`;

const TEST_JS = `
import {
  createBoundaryWorkerClient,
  computeQuadCornerRmse,
  computeQuadBboxIoU,
  prepareImageForProcessing,
  injectExifOrientationIntoJpeg,
  resetBrowserExifProbeCache,
  isSmartToolsError,
} from '/dist/index.js';

function drawSyntheticDocContents(ctx, q, opts = {}) {
  // Draw printed lines, header, optional seal, signature, QR-like pattern, barcode, decorative border.
  const [tl, tr, br, bl] = q;
  function lerpPt(u, v) {
    const topX = tl.x + (tr.x - tl.x) * u;
    const topY = tl.y + (tr.y - tl.y) * u;
    const botX = bl.x + (br.x - bl.x) * u;
    const botY = bl.y + (br.y - bl.y) * u;
    return { x: topX + (botX - topX) * v, y: topY + (botY - topY) * v };
  }
  function poly(pts, fill, stroke, lineWidth = 2) {
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
  }

  // Optional decorative inner certificate border
  if (opts.decorativeBorder) {
    poly([lerpPt(0.08, 0.08), lerpPt(0.92, 0.08), lerpPt(0.92, 0.92), lerpPt(0.08, 0.92)], null, '#7c2d12', 8);
    poly([lerpPt(0.11, 0.11), lerpPt(0.89, 0.11), lerpPt(0.89, 0.89), lerpPt(0.11, 0.89)], null, '#b45309', 3);
  }

  // Header bar + text lines
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 4;
  for (let row = 0; row < 6; row++) {
    const v = 0.22 + row * 0.08;
    const p1 = lerpPt(0.16, v);
    const p2 = lerpPt(row === 0 ? 0.65 : 0.84, v);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }

  // Mock colored seal & blue ink signature
  if (opts.sealAndSignature) {
    const sc = lerpPt(0.26, 0.78);
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, 26, 0, Math.PI * 2);
    ctx.strokeStyle = '#dc2626';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(sc.x, sc.y, 17, 0, Math.PI * 2);
    ctx.strokeStyle = '#9333ea';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    const s0 = lerpPt(0.58, 0.80);
    ctx.moveTo(s0.x, s0.y);
    for (let k = 1; k <= 5; k++) {
      const sp = lerpPt(0.58 + k * 0.055, k % 2 === 0 ? 0.82 : 0.74);
      ctx.lineTo(sp.x, sp.y);
    }
    ctx.strokeStyle = '#1d4ed8';
    ctx.lineWidth = 3.5;
    ctx.stroke();
  }

  // Mock QR code & 1D barcode
  if (opts.qrAndBarcode) {
    for (const [u, v] of [[0.70, 0.68], [0.80, 0.68], [0.70, 0.78]]) {
      poly([lerpPt(u, v), lerpPt(u + 0.06, v), lerpPt(u + 0.06, v + 0.06), lerpPt(u, v + 0.06)], '#111827', null);
      poly([lerpPt(u + 0.015, v + 0.015), lerpPt(u + 0.045, v + 0.015), lerpPt(u + 0.045, v + 0.045), lerpPt(u + 0.015, v + 0.045)], '#ffffff', null);
      poly([lerpPt(u + 0.024, v + 0.024), lerpPt(u + 0.036, v + 0.024), lerpPt(u + 0.036, v + 0.036), lerpPt(u + 0.024, v + 0.036)], '#111827', null);
    }
    for (let b = 0; b < 14; b++) {
      const u = 0.16 + b * 0.024;
      const bw = b % 3 === 0 ? 0.012 : 0.007;
      poly([lerpPt(u, 0.72), lerpPt(u + bw, 0.72), lerpPt(u + bw, 0.86), lerpPt(u, 0.86)], '#000000', null);
    }
  }
}

function drawPaper(ctx, q, fill = '#f8f7f3', stroke = null) {
  ctx.beginPath();
  ctx.moveTo(q[0].x, q[0].y);
  for (let i = 1; i < 4; i++) ctx.lineTo(q[i].x, q[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function rotQuad(cx, cy, w, h, deg) {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const hw = w / 2;
  const hh = h / 2;
  return [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([x, y]) => ({
    x: Math.round(cx + x * c - y * s),
    y: Math.round(cy + x * s + y * c),
  }));
}

function makeFixture(name, w, h, drawFn, expectedOutcome, gtQuad = null) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  drawFn(ctx, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  c.width = 0; c.height = 0;
  return { name, width: w, height: h, rgba: id.data, expectedOutcome, gtQuad };
}

async function rgbaToDataUrl(rgba, w, h, overlayQuad = null) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
  if (overlayQuad) {
    ctx.strokeStyle = '#16a34a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(overlayQuad[0].x, overlayQuad[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(overlayQuad[i].x, overlayQuad[i].y);
    ctx.closePath();
    ctx.stroke();
    const labels = ['TL', 'TR', 'BR', 'BL'];
    ctx.font = 'bold 18px sans-serif';
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = '#dc2626';
      ctx.beginPath();
      ctx.arc(overlayQuad[i].x, overlayQuad[i].y, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#16a34a';
      ctx.fillText(labels[i], overlayQuad[i].x + 10, overlayQuad[i].y + 6);
    }
  }
  // Downscale thumbnails cleanly to keep HTML report compact.
  const scale = Math.min(1, 360 / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * scale));
  const th = Math.max(1, Math.round(h * scale));
  const tc = new OffscreenCanvas(tw, th);
  const tctx = tc.getContext('2d');
  tctx.drawImage(c, 0, 0, tw, th);
  c.width = 0; c.height = 0;
  const blob = await tc.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  tc.width = 0; tc.height = 0;
  return await new Promise((resolve) => {
    const r = new FileReader();
    r.onloadend = () => resolve(r.result);
    r.readAsDataURL(blob);
  });
}

function buildFixtures() {
  const W = 800;
  const H = 600;
  const fixtures = [];

  // 1. Clean document (tilted slight 6° on dark desk)
  const q1 = rotQuad(400, 300, 420, 500, 6);
  fixtures.push(makeFixture('01_clean_document', W, H, (ctx) => {
    ctx.fillStyle = '#2f3640'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q1); drawSyntheticDocContents(ctx, q1);
  }, 'warped', q1));

  // 2. Rotated document (22°)
  const q2 = rotQuad(400, 300, 360, 440, 22);
  fixtures.push(makeFixture('02_rotated_document', W, H, (ctx) => {
    ctx.fillStyle = '#3b2f2f'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q2); drawSyntheticDocContents(ctx, q2);
  }, 'warped', q2));

  // 3. Perspective-distorted document
  const q3 = [{ x: 200, y: 90 }, { x: 620, y: 65 }, { x: 700, y: 520 }, { x: 110, y: 500 }];
  fixtures.push(makeFixture('03_perspective_distorted', W, H, (ctx) => {
    ctx.fillStyle = '#334155'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q3); drawSyntheticDocContents(ctx, q3);
  }, 'warped', q3));

  // 4. White document on dark background
  const q4 = [{ x: 170, y: 60 }, { x: 630, y: 75 }, { x: 645, y: 540 }, { x: 155, y: 525 }];
  fixtures.push(makeFixture('04_white_on_dark', W, H, (ctx) => {
    ctx.fillStyle = '#18181b'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q4, '#ffffff'); drawSyntheticDocContents(ctx, q4);
  }, 'warped', q4));

  // 5. White document on light background (subtle contrast)
  const q5 = [{ x: 175, y: 70 }, { x: 625, y: 80 }, { x: 635, y: 530 }, { x: 165, y: 520 }];
  fixtures.push(makeFixture('05_white_on_light', W, H, (ctx) => {
    ctx.fillStyle = '#d4d4d8'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q5, '#fcfcfa'); drawSyntheticDocContents(ctx, q5);
  }, 'warped', q5));

  // 6. Document with strong diagonal shadow
  const q6 = [{ x: 185, y: 75 }, { x: 620, y: 90 }, { x: 640, y: 530 }, { x: 160, y: 515 }];
  fixtures.push(makeFixture('06_strong_shadow', W, H, (ctx) => {
    ctx.fillStyle = '#475569'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q6, '#f8fafc'); drawSyntheticDocContents(ctx, q6);
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, 'rgba(0,0,0,0.50)');
    grad.addColorStop(0.48, 'rgba(0,0,0,0.45)');
    grad.addColorStop(0.54, 'rgba(0,0,0,0.0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.0)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  }, 'warped', q6));

  // 7. Decorative certificate border (must detect OUTER page, NOT inner brown frame!)
  const q7 = [{ x: 120, y: 65 }, { x: 680, y: 80 }, { x: 695, y: 535 }, { x: 105, y: 520 }];
  fixtures.push(makeFixture('07_decorative_certificate', W, H, (ctx) => {
    ctx.fillStyle = '#1f2937'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q7, '#fefce8');
    drawSyntheticDocContents(ctx, q7, { decorativeBorder: true });
  }, 'warped', q7));

  // 8. Mock colored seals & blue signature
  const q8 = [{ x: 160, y: 70 }, { x: 640, y: 82 }, { x: 655, y: 535 }, { x: 145, y: 520 }];
  fixtures.push(makeFixture('08_seals_and_signature', W, H, (ctx) => {
    ctx.fillStyle = '#3f3f46'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q8, '#fafaf9');
    drawSyntheticDocContents(ctx, q8, { sealAndSignature: true });
  }, 'warped', q8));

  // 9. Synthetic QR code and 1D barcode
  const q9 = [{ x: 170, y: 75 }, { x: 635, y: 88 }, { x: 648, y: 528 }, { x: 155, y: 515 }];
  fixtures.push(makeFixture('09_qr_and_barcode', W, H, (ctx) => {
    ctx.fillStyle = '#27272a'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q9, '#ffffff');
    drawSyntheticDocContents(ctx, q9, { qrAndBarcode: true });
  }, 'warped', q9));

  // 10. Multiple documents (must fall back safely!)
  const q10a = [{ x: 45, y: 100 }, { x: 355, y: 95 }, { x: 365, y: 510 }, { x: 55, y: 505 }];
  const q10b = [{ x: 440, y: 110 }, { x: 755, y: 105 }, { x: 745, y: 520 }, { x: 430, y: 515 }];
  fixtures.push(makeFixture('10_multiple_documents', W, H, (ctx) => {
    ctx.fillStyle = '#1e293b'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q10a); drawSyntheticDocContents(ctx, q10a);
    drawPaper(ctx, q10b); drawSyntheticDocContents(ctx, q10b);
  }, 'fallback_original', null));

  // 11. Partial / cut-off document touching right edge
  const q11 = [{ x: 380, y: 90 }, { x: 850, y: 90 }, { x: 850, y: 510 }, { x: 380, y: 510 }];
  fixtures.push(makeFixture('11_partial_document', W, H, (ctx) => {
    ctx.fillStyle = '#1e293b'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q11); drawSyntheticDocContents(ctx, q11);
  }, 'fallback_original', null));

  // 12. Non-document photograph (colorful landscape/shapes)
  fixtures.push(makeFixture('12_non_document_photo', W, H, (ctx) => {
    const sky = ctx.createLinearGradient(0, 0, 0, H * 0.6);
    sky.addColorStop(0, '#0284c7'); sky.addColorStop(1, '#bae6fd');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#15803d'; ctx.fillRect(0, H * 0.58, W, H * 0.42);
    ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.arc(620, 120, 58, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#475569'; ctx.beginPath(); ctx.moveTo(0, 380); ctx.lineTo(240, 180); ctx.lineTo(480, 380); ctx.fill();
    ctx.fillStyle = '#334155'; ctx.beginPath(); ctx.moveTo(280, 380); ctx.lineTo(540, 200); ctx.lineTo(800, 380); ctx.fill();
  }, 'fallback_original', null));

  // 13. Full-frame document
  const q13 = [{ x: 4, y: 4 }, { x: 795, y: 4 }, { x: 795, y: 595 }, { x: 4, y: 595 }];
  fixtures.push(makeFixture('13_full_frame_document', W, H, (ctx) => {
    ctx.fillStyle = '#111827'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q13, '#ffffff'); drawSyntheticDocContents(ctx, q13);
  }, 'no_crop_full_frame', q13));

  // 14. Tiny document (~6% area)
  const q14 = [{ x: 320, y: 210 }, { x: 480, y: 210 }, { x: 480, y: 390 }, { x: 320, y: 390 }];
  fixtures.push(makeFixture('14_tiny_document', W, H, (ctx) => {
    ctx.fillStyle = '#1e293b'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q14); drawSyntheticDocContents(ctx, q14);
  }, 'fallback_original', null));

  // 15. Extreme perspective (sharp thin wedge trapezoid)
  const q15 = [{ x: 340, y: 60 }, { x: 460, y: 60 }, { x: 760, y: 540 }, { x: 40, y: 540 }];
  fixtures.push(makeFixture('15_extreme_perspective', W, H, (ctx) => {
    ctx.fillStyle = '#1e293b'; ctx.fillRect(0, 0, W, H);
    drawPaper(ctx, q15); drawSyntheticDocContents(ctx, q15);
  }, 'fallback_original', null));

  // 16. Blank / flat gray (severe blur safety gate)
  fixtures.push(makeFixture('16_blank_flat_scene', W, H, (ctx) => {
    ctx.fillStyle = '#cbd5e1'; ctx.fillRect(0, 0, W, H);
  }, 'fallback_original', null));

  return fixtures;
}

window.__runM3Tests = async function () {
  const cspViolations = [];
  window.addEventListener('securitypolicyviolation', (e) => {
    cspViolations.push(e.effectiveDirective + ': ' + e.blockedURI);
  });

  const client = createBoundaryWorkerClient({
    opencvJsUrl: '/smart-tools/opencv.js',
    workerUrl: '/dist/geometry.worker.js',
    timeoutMs: 30_000,
  });

  // Verify lazy load before calling detectAndWarp
  const workerActiveBefore = client.isWorkerActive();
  const heapBefore = performance.memory ? performance.memory.usedJSHeapSize : null;

  const fixtures = buildFixtures();
  const rows = [];
  for (const fx of fixtures) {
    const origSnap = fx.rgba.slice();
    const res = await client.detectAndWarp(
      { width: fx.width, height: fx.height, rgba: fx.rgba },
      { width: fx.width, height: fx.height, rgba: fx.rgba },
      { confidenceThreshold: 0.65, workingMaxEdge: 2480, insetPx: 0 },
    );

    const bytesIntact = origSnap.every((v, i) => v === fx.rgba[i]);
    let cornerRmse = null;
    let bboxIoU = null;
    if (fx.gtQuad && res.workingQuad) {
      cornerRmse = Number(computeQuadCornerRmse(res.workingQuad, fx.gtQuad).toFixed(2));
      bboxIoU = Number(computeQuadBboxIoU(res.workingQuad, fx.gtQuad).toFixed(4));
    }

    const origThumb = await rgbaToDataUrl(fx.rgba, fx.width, fx.height);
    const overlayThumb = await rgbaToDataUrl(fx.rgba, fx.width, fx.height, res.workingQuad);
    const outThumb = res.warped
      ? await rgbaToDataUrl(res.warped.rgba, res.warped.width, res.warped.height)
      : origThumb;

    rows.push({
      name: fx.name,
      expectedOutcome: fx.expectedOutcome,
      actualOutcome: res.outcome,
      passedOutcome: res.outcome === fx.expectedOutcome,
      heuristicConfidence: res.selection.heuristicConfidence,
      selectedPass: res.selection.selectedPass,
      areaRatio: res.selection.areaRatio,
      warnings: res.selection.warnings.map((w) => w.code),
      cornerRmse,
      bboxIoU,
      warpedDims: res.warped ? [res.warped.width, res.warped.height] : null,
      loadMs: res.loadMs,
      detectMs: res.timingsMs.detect,
      warpMs: res.timingsMs.warp,
      totalMs: res.timingsMs.total,
      leakedHandles: res.diagnostics.leakedHandles,
      sharpnessVariance: res.diagnostics.sharpnessVariance,
      rawCandidatesCount: res.diagnostics.rawCandidatesCount,
      passesExecuted: res.diagnostics.passesExecuted,
      cspWarnings: res.cspWarnings,
      bytesIntact,
      origThumb,
      overlayThumb,
      outThumb,
    });
  }

  // Test single-flight stale-request cancellation: fire #1 and immediately supersede with #2
  const f0 = fixtures[0];
  let firstErr = null;
  const p1 = client.detectAndWarp(
    { width: f0.width, height: f0.height, rgba: f0.rgba },
    { width: f0.width, height: f0.height, rgba: f0.rgba },
  ).catch((e) => { firstErr = isSmartToolsError(e) ? { code: e.code, category: e.category } : String(e); return null; });
  const p2 = client.detectAndWarp(
    { width: f0.width, height: f0.height, rgba: f0.rgba },
    { width: f0.width, height: f0.height, rgba: f0.rgba },
  );
  await p1;
  const secondRes = await p2;
  const staleCheck = { firstSupersededError: firstErr, secondSucceeded: secondRes.outcome === 'warped' };

  const heapAfter = performance.memory ? performance.memory.usedJSHeapSize : null;
  client.terminate();
  const workerActiveAfterTerminate = client.isWorkerActive();

  // Exercise pending M2 manual-from-raw EXIF decode branch (simulate a browser whose
  // createImageBitmap completely ignores APP1 EXIF by stripping the APP1 segment before decoding).
  function stripApp1ForSim(bytes) {
    if (bytes.length > 38 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff && bytes[3] === 0xe1) {
      const len = (bytes[4] << 8) | bytes[5];
      const out = new Uint8Array(bytes.length - (len + 2));
      out.set(bytes.subarray(0, 2), 0);
      out.set(bytes.subarray(4 + len), 2);
      return out;
    }
    return bytes;
  }
  const origCib = window.createImageBitmap;
  resetBrowserExifProbeCache();
  window.createImageBitmap = async (src) => {
    if (src instanceof Blob) {
      const raw = new Uint8Array(await src.arrayBuffer());
      const stripped = stripApp1ForSim(raw);
      return origCib(new Blob([stripped], { type: 'image/jpeg' }));
    }
    return origCib(src);
  };
  const mc = new OffscreenCanvas(64, 48);
  const mctx = mc.getContext('2d');
  mctx.fillStyle = '#ff0000'; mctx.fillRect(0, 0, 32, 24);
  mctx.fillStyle = '#00ff00'; mctx.fillRect(32, 0, 32, 24);
  mctx.fillStyle = '#0000ff'; mctx.fillRect(0, 24, 32, 24);
  mctx.fillStyle = '#ffffff'; mctx.fillRect(32, 24, 32, 24);
  const baseBlob = await mc.convertToBlob({ type: 'image/jpeg', quality: 0.98 });
  mc.width = 0; mc.height = 0;
  const baseJpgBytes = new Uint8Array(await baseBlob.arrayBuffer());
  function cls(r, g, b) {
    if (r > 170 && g < 90 && b < 90) return 'RED';
    if (g > 170 && r < 90 && b < 90) return 'GREEN';
    if (b > 170 && r < 90 && g < 110) return 'BLUE';
    if (r > 190 && g > 190 && b > 190) return 'WHITE';
    return 'OTHER';
  }
  const manualExp = {
    1: ['RED', 'GREEN', 'BLUE', 'WHITE', 64, 48],
    2: ['GREEN', 'RED', 'WHITE', 'BLUE', 64, 48],
    3: ['WHITE', 'BLUE', 'GREEN', 'RED', 64, 48],
    4: ['BLUE', 'WHITE', 'RED', 'GREEN', 64, 48],
    5: ['RED', 'BLUE', 'GREEN', 'WHITE', 48, 64],
    6: ['BLUE', 'RED', 'WHITE', 'GREEN', 48, 64],
    7: ['WHITE', 'GREEN', 'BLUE', 'RED', 48, 64],
    8: ['GREEN', 'WHITE', 'RED', 'BLUE', 48, 64],
  };
  const manualExifResults = [];
  try {
    for (let ori = 1; ori <= 8; ori++) {
      const jpg = injectExifOrientationIntoJpeg(baseJpgBytes, ori, 'big');
      const prep = await prepareImageForProcessing(new File([jpg], 'm-' + ori + '.jpg', { type: 'image/jpeg' }));
      const w = prep.working.width, h = prep.working.height;
      const px = Math.floor(w * 0.12), py = Math.floor(h * 0.12);
      const at = (x, y) => { const i = (y * w + x) * 4; return cls(prep.working.rgba[i], prep.working.rgba[i+1], prep.working.rgba[i+2]); };
      const c = [at(px, py), at(w-1-px, py), at(px, h-1-py), at(w-1-px, h-1-py), w, h];
      const e = manualExp[ori];
      const ok = c.every((v, idx) => v === e[idx]);
      manualExifResults.push({ ori, method: prep.orientationMethod, ok, got: c, exp: e });
    }
  } finally {
    window.createImageBitmap = origCib;
    resetBrowserExifProbeCache();
  }

  return {
    workerActiveBefore,
    workerActiveAfterTerminate,
    staleCheck,
    heapBefore,
    heapAfter,
    cspViolations,
    manualExifResults,
    rows,
  };
};
`;

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
  if (p === '/') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', STRICT_CSP);
    res.end(TEST_HTML);
    return;
  }
  if (p === '/test-m3.js') {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Security-Policy', STRICT_CSP);
    res.end(TEST_JS);
    return;
  }
  if (p.startsWith('/dist/')) {
    const f = path.join(distDir, path.basename(p));
    if (!fs.existsSync(f)) { res.statusCode = 404; res.end('missing'); return; }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Security-Policy', STRICT_CSP);
    fs.createReadStream(f).pipe(res);
    return;
  }
  if (p.startsWith('/smart-tools/')) {
    const f = path.join(assetsDir, path.basename(p));
    if (!fs.existsSync(f)) { res.statusCode = 404; res.end('missing'); return; }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Security-Policy', STRICT_CSP);
    fs.createReadStream(f).pipe(res);
    return;
  }
  res.statusCode = 404;
  res.end('Not found');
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
  const data = await page.evaluate(() => window.__runM3Tests());

  // Write local visual verification HTML report (gitignored under .tmp/)
  fs.mkdirSync(path.dirname(reportOut), { recursive: true });
  const cardsHtml = data.rows.map((r) => `
    <div style="border:1px solid ${r.passedOutcome ? '#16a34a' : '#dc2626'};border-radius:8px;padding:12px;margin:14px 0;background:#fff;">
      <h3 style="margin:0 0 6px;">${r.name} — <span style="color:${r.passedOutcome ? '#15803d' : '#b91c1c'}">${r.actualOutcome}</span> (expected: ${r.expectedOutcome})</h3>
      <div style="font-size:12px;color:#334155;margin-bottom:8px;">
        heuristic=${r.heuristicConfidence} | pass=${r.selectedPass || 'none'} | area=${r.areaRatio} | rmse=${r.cornerRmse ?? 'n/a'}px | IoU=${r.bboxIoU ?? 'n/a'} |
        detect=${r.detectMs}ms | warp=${r.warpMs}ms | warnings=[${r.warnings.join(', ')}] | leaked=${r.leakedHandles}
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <div><div style="font-size:11px;font-weight:600;">Original</div><img src="${r.origThumb}" style="max-width:260px;border:1px solid #cbd5e1;"/></div>
        <div><div style="font-size:11px;font-weight:600;">Detected Boundary Overlay (dev only)</div><img src="${r.overlayThumb}" style="max-width:260px;border:1px solid #cbd5e1;"/></div>
        <div><div style="font-size:11px;font-weight:600;">Output ${r.warpedDims ? '(' + r.warpedDims[0] + 'x' + r.warpedDims[1] + ')' : '(Original retained)'}</div><img src="${r.outThumb}" style="max-width:260px;border:1px solid #cbd5e1;"/></div>
      </div>
    </div>
  `).join('\n');

  fs.writeFileSync(reportOut, `<!doctype html><html><head><meta charset="utf-8"><title>M3 Visual Verification Report</title></head><body style="font-family:system-ui,sans-serif;background:#f1f5f9;padding:20px;"><h1>PrintHub Smart Tools — M3 Visual Verification Report (Synthetic Fixtures Only)</h1><p>Generated by scripts/verify-m3-browser.mjs. Overlay is for dev verification only.</p>${cardsHtml}</body></html>`);

  // Strip base64 thumbs for concise console summary
  const summaryRows = data.rows.map(({ origThumb, overlayThumb, outThumb, ...rest }) => rest);
  console.log(JSON.stringify({
    chromeVersion: browser.version(),
    visualReportPath: reportOut,
    workerActiveBefore: data.workerActiveBefore,
    workerActiveAfterTerminate: data.workerActiveAfterTerminate,
    staleCheck: data.staleCheck,
    heapBeforeBytes: data.heapBefore,
    heapAfterBytes: data.heapAfter,
    externalRequests,
    consoleErrors,
    pageErrors,
    cspViolations: data.cspViolations,
    manualExifResults: data.manualExifResults,
    fixtures: summaryRows,
  }, null, 2));

  const failedFixtures = summaryRows.filter((r) => !r.passedOutcome);
  const failedManualExif = data.manualExifResults.filter((r) => !r.ok || (r.ori !== 1 && r.method !== 'manual-from-raw'));
  if (failedManualExif.length > 0 || externalRequests.length > 0 || data.cspViolations.length > 0 || consoleErrors.length > 0 || pageErrors.length > 0 || !data.staleCheck.secondSucceeded || !data.staleCheck.firstSupersededError || summaryRows.some((r) => r.leakedHandles !== 0 || !r.bytesIntact || r.cspWarnings.length > 0)) {
    console.error('M3 VERIFICATION HARD FAILURES DETECTED');
    process.exitCode = 1;
  } else if (failedFixtures.length > 0) {
    console.error(`M3 FIXTURE MISMATCHES (${failedFixtures.length}/${summaryRows.length}):`, failedFixtures.map((f) => `${f.name}: got=${f.actualOutcome} exp=${f.expectedOutcome} warn=${f.warnings}`));
    process.exitCode = 2;
  } else {
    console.log(`M3 BROWSER VERIFICATION PASSED (${summaryRows.length}/${summaryRows.length} fixtures + manual-from-raw EXIF 8/8 + stale-request check + zero CSP warnings).`);
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
