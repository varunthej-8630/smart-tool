import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const assetsDir = path.join(root, 'assets');

const executablePath = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

if (!executablePath) throw new Error('No local Chrome/Chromium executable found.');

const STRICT_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' blob: data:;";

const TEST_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>M4.1 Cropping Safety Suite</title></head><body><script type="module" src="/test-m4-1.js"></script></body></html>`;

const TEST_JS = `
import { createBoundaryWorkerClient } from '/dist/index.js';

function textLines(ctx, x, y, w, count, color = '#1e293b', lw = 4, gap = 26) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  for (let i = 0; i < count; i++) {
    ctx.beginPath();
    ctx.moveTo(x, y + i * gap);
    ctx.lineTo(x + w * (i % 3 === 0 ? 0.72 : 1), y + i * gap);
    ctx.stroke();
  }
}

function makeFx(name, w, h, fn, expectNoInternalCrop, expectedOutcome) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  fn(ctx, w, h);
  const id = ctx.getImageData(0, 0, w, h);
  c.width = 0; c.height = 0;
  return { name, width: w, height: h, rgba: id.data, expectNoInternalCrop, expectedOutcome };
}

function buildSafetyFixtures() {
  const W = 800, H = 600;
  const out = [];

  // 1. Barcode box inside cream full-frame document (exact defect class from V2)
  out.push(makeFx('01_barcode_box_inside_doc', W, H, (ctx) => {
    ctx.fillStyle = '#dddad2'; ctx.fillRect(0, 0, W, H);
    textLines(ctx, 80, 60, 620, 7, '#334155', 4, 30);
    textLines(ctx, 80, 290, 380, 2, '#78716c', 3, 26);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(110, 385, 580, 150);
    ctx.fillStyle = '#000000';
    for (let x = 155; x < 645; x += 11) ctx.fillRect(x, 405, (x % 3 === 0 ? 6 : 3), 110);
  }, true, ['no_crop_full_frame', 'no_crop_aligned', 'fallback_original']));

  // 2. QR code inside a large white rectangle on a slightly tinted page
  out.push(makeFx('02_qr_white_box_inside_doc', W, H, (ctx) => {
    ctx.fillStyle = '#e5e2d9'; ctx.fillRect(0, 0, W, H);
    textLines(ctx, 70, 70, 340, 12, '#1f2937', 4, 34);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(435, 130, 305, 320);
    ctx.fillStyle = '#111827';
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if ((r + c) % 2 === 0 || (r < 3 && c < 3) || (r < 3 && c > 5) || (r > 5 && c < 3)) {
          ctx.fillRect(468 + c * 26, 165 + r * 26, 22, 22);
        }
      }
    }
  }, true, ['no_crop_full_frame', 'no_crop_aligned', 'fallback_original']));

  // 3. Hall-ticket-style rectangular sections inside A4 page
  out.push(makeFx('03_hall_ticket_sections', W, H, (ctx) => {
    ctx.fillStyle = '#f3f4f6'; ctx.fillRect(0, 0, W, H);
    textLines(ctx, 70, 42, 660, 2, '#111827', 5, 24);
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#1f2937'; ctx.lineWidth = 3;
    ctx.fillRect(60, 100, 680, 200); ctx.strokeRect(60, 100, 680, 200);
    textLines(ctx, 90, 135, 580, 5, '#334155', 4, 28);
    ctx.fillRect(60, 330, 680, 210); ctx.strokeRect(60, 330, 680, 210);
    textLines(ctx, 90, 365, 580, 5, '#334155', 4, 28);
  }, true, ['no_crop_full_frame', 'no_crop_aligned', 'fallback_original']));

  // 4. Certificate decorative border on dark desk (must select OUTER page, NOT inner border!)
  out.push(makeFx('04_certificate_decorative_border', W, H, (ctx) => {
    ctx.fillStyle = '#1f2937'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#fefce8'; ctx.fillRect(105, 60, 590, 480);
    ctx.strokeStyle = '#7c2d12'; ctx.lineWidth = 9; ctx.strokeRect(160, 115, 480, 370);
    ctx.strokeStyle = '#b45309'; ctx.lineWidth = 3; ctx.strokeRect(178, 133, 444, 334);
    textLines(ctx, 215, 195, 370, 7, '#292524', 4, 32);
  }, false, ['warped']));

  // 5. Passport-photo-style rectangle inside application form
  out.push(makeFx('05_passport_photo_inside_form', W, H, (ctx) => {
    ctx.fillStyle = '#f8fafc'; ctx.fillRect(0, 0, W, H);
    textLines(ctx, 70, 65, 380, 14, '#0f172a', 4, 32);
    // Bright blue/skin-toned passport photo box on right side
    ctx.fillStyle = '#38bdf8'; ctx.fillRect(490, 90, 230, 285);
    ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 3; ctx.strokeRect(490, 90, 230, 285);
    ctx.fillStyle = '#e2b191'; ctx.beginPath(); ctx.arc(605, 200, 46, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1e3a8a'; ctx.fillRect(545, 260, 120, 115);
    textLines(ctx, 490, 415, 230, 4, '#334155', 4, 28);
  }, true, ['no_crop_full_frame', 'no_crop_aligned', 'fallback_original']));

  // 6. ID-card image printed within an A4 document
  out.push(makeFx('06_id_card_printed_on_a4', W, H, (ctx) => {
    ctx.fillStyle = '#f7f7f5'; ctx.fillRect(0, 0, W, H);
    textLines(ctx, 80, 60, 640, 3, '#1e293b', 4, 26);
    // Colored printed ID rectangle inside white page
    ctx.fillStyle = '#dbeafe'; ctx.fillRect(180, 165, 440, 270);
    ctx.strokeStyle = '#1e3a8a'; ctx.lineWidth = 4; ctx.strokeRect(180, 165, 440, 270);
    ctx.fillStyle = '#1e40af'; ctx.fillRect(180, 165, 440, 46);
    textLines(ctx, 210, 245, 250, 5, '#0f172a', 4, 30);
    ctx.fillStyle = '#60a5fa'; ctx.fillRect(490, 240, 100, 120);
    textLines(ctx, 80, 475, 640, 3, '#1e293b', 4, 26);
  }, true, ['no_crop_full_frame', 'no_crop_aligned', 'fallback_original']));

  // 7. Tables and invoice boxes inside white page
  out.push(makeFx('07_invoice_table_inside_doc', W, H, (ctx) => {
    ctx.fillStyle = '#f8f8f8'; ctx.fillRect(0, 0, W, H);
    textLines(ctx, 70, 55, 660, 3, '#111827', 5, 26);
    ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 3;
    ctx.fillRect(70, 155, 660, 320); ctx.strokeRect(70, 155, 660, 320);
    for (let r = 1; r < 6; r++) {
      ctx.beginPath(); ctx.moveTo(70, 155 + r * 53); ctx.lineTo(730, 155 + r * 53); ctx.stroke();
    }
    for (const x of [240, 480, 610]) {
      ctx.beginPath(); ctx.moveTo(x, 155); ctx.lineTo(x, 475); ctx.stroke();
    }
    textLines(ctx, 70, 515, 400, 2, '#1f2937', 4, 24);
  }, true, ['no_crop_full_frame', 'no_crop_aligned', 'fallback_original']));

  // 8. Legitimate standalone narrow receipt on dark desk (MUST still detect & warp cleanly!)
  out.push(makeFx('08_standalone_narrow_receipt', W, H, (ctx) => {
    ctx.fillStyle = '#27272a'; ctx.fillRect(0, 0, W, H);
    ctx.beginPath();
    ctx.moveTo(300, 48); ctx.lineTo(500, 55); ctx.lineTo(510, 548); ctx.lineTo(290, 542);
    ctx.closePath();
    ctx.fillStyle = '#fafafa'; ctx.fill();
    textLines(ctx, 322, 95, 156, 13, '#18181b', 3.5, 32);
  }, false, ['warped']));

  return out;
}

window.__runM41 = async function () {
  const client = createBoundaryWorkerClient({
    opencvJsUrl: '/smart-tools/opencv.js',
    workerUrl: '/dist/geometry.worker.js',
    timeoutMs: 30_000,
  });
  const results = [];
  for (const fx of buildSafetyFixtures()) {
    const res = await client.detectAndWarp(
      { width: fx.width, height: fx.height, rgba: fx.rgba },
      { width: fx.width, height: fx.height, rgba: fx.rgba },
      { confidenceThreshold: 0.65, workingMaxEdge: 2480, insetPx: 0 },
    );
    const warpedArea = res.warped ? res.warped.width * res.warped.height : null;
    const okOutcome = fx.expectedOutcome.includes(res.outcome);
    const notCroppedInternally = fx.expectNoInternalCrop ? res.outcome !== 'warped' : true;
    const outerCertOk = fx.name !== '04_certificate_decorative_border' || (res.warped && res.warped.width >= 575 && res.warped.height >= 465);
    results.push({
      name: fx.name,
      outcome: res.outcome,
      expectedOutcome: fx.expectedOutcome,
      warpedDims: res.warped ? [res.warped.width, res.warped.height] : null,
      warpedArea,
      areaRatio: res.selection.areaRatio,
      warnings: res.selection.warnings.map((w) => w.code),
      passed: okOutcome && notCroppedInternally && outerCertOk,
      leakedHandles: res.diagnostics.leakedHandles,
    });
  }
  client.terminate();
  return results;
};
`;

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
  if (p === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Content-Security-Policy', STRICT_CSP); res.end(TEST_HTML); return; }
  if (p === '/test-m4-1.js') { res.setHeader('Content-Type', 'application/javascript; charset=utf-8'); res.setHeader('Content-Security-Policy', STRICT_CSP); res.end(TEST_JS); return; }
  if (p.startsWith('/dist/')) {
    const f = path.join(distDir, path.basename(p));
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8'); res.setHeader('Content-Security-Policy', STRICT_CSP); fs.createReadStream(f).pipe(res); return;
  }
  if (p.startsWith('/smart-tools/')) {
    const f = path.join(assetsDir, path.basename(p));
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8'); res.setHeader('Content-Security-Policy', STRICT_CSP); fs.createReadStream(f).pipe(res); return;
  }
  res.statusCode = 404; res.end('Not found');
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'networkidle' });
  const results = await page.evaluate(() => window.__runM41());
  console.log(JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.passed || r.leakedHandles !== 0);
  if (failed.length > 0) {
    console.error('M4.1 SAFETY SUITE FAILED:', failed);
    process.exitCode = 1;
  } else {
    console.log(`M4.1 CROPPING SAFETY SUITE PASSED (${results.length}/${results.length}).`);
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
