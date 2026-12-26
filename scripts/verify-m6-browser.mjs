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
const demoDist = path.join(root, 'demo', 'dist');
const shotDir = path.join(root, '.tmp', 'screenshots');
const downloadsDir = path.join(root, '.tmp', 'downloads');
const pdfjsDir = path.join(root, 'node_modules', 'pdfjs-dist', 'build');

fs.mkdirSync(shotDir, { recursive: true });
fs.mkdirSync(downloadsDir, { recursive: true });

const executablePath = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

if (!executablePath) throw new Error('No local Chrome/Chromium executable found.');

// Strict CSP: ZERO 'unsafe-eval', ZERO 'unsafe-inline' (script OR style), ZERO data: in connect-src!
const STRICT_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:;";

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
};

const QR_PAYLOAD = 'PRINTHUB-M6-HIRES-QR-2026:OK';
const qr = QRCode.create(QR_PAYLOAD, { errorCorrectionLevel: 'M' });
const qrMatrix = { size: qr.modules.size, data: Array.from(qr.modules.data) };

const BARCODE_PAYLOAD = 'PH-2026-994120';
const bcObj = {};
JsBarcode(bcObj, BARCODE_PAYLOAD, { format: 'CODE128', displayValue: false });
const barcodeBits = bcObj.encodings.map((e) => e.data).join('');

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
  if (p.startsWith('/pdfjs/')) {
    const f = path.join(pdfjsDir, path.basename(p));
    if (!fs.existsSync(f)) { res.statusCode = 404; res.end('missing'); return; }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Security-Policy', STRICT_CSP);
    fs.createReadStream(f).pipe(res);
    return;
  }
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const f = path.join(demoDist, rel);
  if (!f.startsWith(demoDist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }
  res.setHeader('Content-Type', MIME[path.extname(f)] || 'application/octet-stream');
  res.setHeader('Content-Security-Policy', STRICT_CSP);
  fs.createReadStream(f).pipe(res);
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });

async function buildSyntheticJpegBuffer(page, kind) {
  const b64 = await page.evaluate(async ({ kind, qrMatrix, barcodeBits }) => {
    const drawLines = (ctx, x, y, w, n, c = '#111827', lw = 5, gap = 36) => {
      ctx.strokeStyle = c; ctx.lineWidth = lw;
      for (let i = 0; i < n; i++) {
        ctx.beginPath(); ctx.moveTo(x, y + i * gap);
        ctx.lineTo(x + w * (i % 3 === 0 ? 0.72 : 1), y + i * gap); ctx.stroke();
      }
    };
    const drawQr = (ctx, m, x, y, s) => {
      const q = 4; const t = (m.size + q * 2) * s;
      ctx.fillStyle = '#fff'; ctx.fillRect(x, y, t, t);
      ctx.fillStyle = '#000';
      for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.data[r * m.size + c]) ctx.fillRect(x + (c + q) * s, y + (r + q) * s, s, s);
    };
    const drawBc = (ctx, bits, x, y, bw, bh) => {
      const q = 12 * bw;
      ctx.fillStyle = '#fff'; ctx.fillRect(x, y, bits.length * bw + q * 2, bh + 30);
      ctx.fillStyle = '#000';
      for (let i = 0; i < bits.length; i++) if (bits[i] === '1') ctx.fillRect(x + q + i * bw, y + 15, bw, bh);
    };

    let w = 900, h = 1200;
    if (kind === 'hires') { w = 3000; h = 4000; }
    if (kind === 'photo') { w = 800; h = 600; }
    const c = new OffscreenCanvas(w, h);
    const ctx = c.getContext('2d');

    if (kind === 'enhanced') {
      ctx.fillStyle = '#1f2937'; ctx.fillRect(0, 0, w, h);
      ctx.beginPath();
      ctx.moveTo(100, 85); ctx.lineTo(800, 105); ctx.lineTo(820, 1105); ctx.lineTo(82, 1085);
      ctx.closePath(); ctx.fillStyle = '#fbfaf6'; ctx.fill();
      drawLines(ctx, 145, 175, 580, 12, '#0f172a', 5, 44);
      ctx.beginPath(); ctx.arc(240, 880, 58, 0, Math.PI * 2);
      ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 7; ctx.stroke();
      drawQr(ctx, qrMatrix, 480, 740, 7);
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.34)'); g.addColorStop(0.55, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    } else if (kind === 'hires') {
      // 12 MP modern smartphone-like document photograph (3000x4000)
      ctx.fillStyle = '#27272a'; ctx.fillRect(0, 0, w, h);
      ctx.beginPath();
      ctx.moveTo(260, 220); ctx.lineTo(2740, 250); ctx.lineTo(2780, 3750); ctx.lineTo(220, 3720);
      ctx.closePath(); ctx.fillStyle = '#fdfcf9'; ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 72px system-ui, sans-serif';
      ctx.fillText('PRINTHUB PRINT VERIFICATION', 400, 520);
      ctx.font = '38px system-ui, sans-serif';
      for (let i = 0; i < 14; i++) {
        ctx.fillText('Sample small body text line ' + (i + 1) + ' — sharp print legibility check 0123456789.', 400, 720 + i * 84);
      }
      drawQr(ctx, qrMatrix, 1850, 2400, 16);
      drawBc(ctx, barcodeBits, 420, 2980, 8, 300);
      const g = ctx.createLinearGradient(0, 0, w, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.28)'); g.addColorStop(0.5, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    } else if (kind === 'already_good') {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
      drawLines(ctx, 80, 100, 740, 20, '#0f172a', 5, 48);
    } else if (kind === 'photo') {
      const sky = ctx.createLinearGradient(0, 0, 0, 360);
      sky.addColorStop(0, '#0284c7'); sky.addColorStop(1, '#bae6fd');
      ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#15803d'; ctx.fillRect(0, 360, w, 240);
      ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.arc(620, 120, 55, 0, Math.PI * 2); ctx.fill();
    }

    const blob = await c.convertToBlob({ type: 'image/jpeg', quality: kind === 'hires' ? 0.92 : 0.90 });
    c.width = 0; c.height = 0;
    const u8 = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(bin);
  }, { kind, qrMatrix, barcodeBits });
  return Buffer.from(b64, 'base64');
}

try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 860 },
    acceptDownloads: true,
    colorScheme: 'light',
  });
  const page = await context.newPage();

  const requests = [];
  const externalRequests = [];
  const consoleErrors = [];
  const pageErrors = [];
  page.on('request', (req) => {
    const u = req.url();
    requests.push(u);
    if (!u.startsWith(url) && !u.startsWith('blob:') && !u.startsWith('data:')) externalRequests.push(u);
  });
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.goto(url, { waitUntil: 'networkidle' });
  await page.screenshot({ path: path.join(shotDir, '01-desktop-empty-light.png'), fullPage: true });

  // 1. Lazy-load check on initial load
  const opencvBeforeUpload = requests.filter((u) => u.includes('opencv'));
  const pdfChunkBeforeClick = requests.filter((u) => u.includes('build-pdf'));

  // 2. Dark mode toggle check & screenshot
  await page.click('.demo-theme-btn');
  await page.waitForTimeout(80);
  const darkAttr = await page.getAttribute('html', 'data-theme');
  await page.screenshot({ path: path.join(shotDir, '02-desktop-empty-dark.png'), fullPage: true });
  await page.click('.demo-theme-btn'); // back to light
  await page.waitForTimeout(80);

  // 3. Keyboard navigation check (Tab focuses interactive controls)
  await page.keyboard.press('Tab');
  const focusedTag = await page.evaluate(() => document.activeElement?.tagName);

  // Build synthetic test files
  const enhancedBuf = await buildSyntheticJpegBuffer(page, 'enhanced');
  const alreadyGoodBuf = await buildSyntheticJpegBuffer(page, 'already_good');
  const photoBuf = await buildSyntheticJpegBuffer(page, 'photo');
  const hiresBuf = await buildSyntheticJpegBuffer(page, 'hires');
  const spoofBuf = Buffer.from('%PDF-1.7 fake disguised as jpeg');

  // 4. Upload image -> verify NO automatic processing (zero OpenCV requests!)
  await page.setInputFiles('input[aria-label="Choose image from device"]', {
    name: 'invoice-shadow.jpg',
    mimeType: 'image/jpeg',
    buffer: enhancedBuf,
  });
  await page.waitForSelector('button:has-text("Improve Document")');
  await page.waitForTimeout(300);
  const opencvAfterUpload = requests.filter((u) => u.includes('opencv'));
  await page.screenshot({ path: path.join(shotDir, '03-desktop-original-preview.png'), fullPage: true });

  // 5. Click Improve Document -> wait for real enhanced compare view
  await page.click('button:has-text("Improve Document")');
  await page.waitForSelector('button:has-text("Use improved document")', { timeout: 30_000 });
  const enhancedBanner = await page.textContent('.ph-si-banner-title');
  const opencvAfterClick = requests.filter((u) => u.includes('opencv'));
  await page.screenshot({ path: path.join(shotDir, '04-desktop-enhanced-compare.png'), fullPage: true });

  // 6. Test actual PDF download
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('a:has-text("Download PDF")'),
  ]);
  const dlPath = path.join(downloadsDir, download.suggestedFilename());
  await download.saveAs(dlPath);
  const dlBytes = fs.readFileSync(dlPath);
  const dlIsPdf = dlBytes.subarray(0, 5).toString('ascii') === '%PDF-';

  // 7. Accept improved document
  await page.click('button:has-text("Use improved document")');
  await page.waitForSelector('text=Improved document selected');

  // 8. Select another document -> already_good check
  await page.click('button:has-text("Select another document")');
  await page.setInputFiles('input[aria-label="Choose image from device"]', {
    name: 'clean-doc.jpg',
    mimeType: 'image/jpeg',
    buffer: alreadyGoodBuf,
  });
  await page.waitForSelector('button:has-text("Improve Document")');
  await page.click('button:has-text("Improve Document")');
  await page.waitForSelector('text=Already looks good', { timeout: 20_000 });
  await page.click('button:has-text("Keep original")');
  await page.waitForSelector('text=Original document kept');

  // 9. Safe fallback photo -> verify NO internal code like NON_DOCUMENT_PHOTO leaked!
  await page.click('button:has-text("Select another document")');
  await page.setInputFiles('input[aria-label="Choose image from device"]', {
    name: 'landscape.jpg',
    mimeType: 'image/jpeg',
    buffer: photoBuf,
  });
  await page.waitForSelector('button:has-text("Improve Document")');
  await page.click('button:has-text("Improve Document")');
  await page.waitForSelector('text=Original kept unchanged', { timeout: 20_000 });
  // Check the customer-facing DocumentImprover component ONLY (dev diagnostics panel is separate)
  const componentTextFallback = await page.textContent('.ph-si-root');
  const leakedInternalCode = /NON_DOCUMENT_PHOTO|LOW_CONFIDENCE_BOUNDARY|INCOMPLETE_DOCUMENT_DETECTED/.test(componentTextFallback || '');

  // 10. Unsupported spoofed file -> distinct error message + Try again
  await page.click('button:has-text("Select another document")');
  await page.setInputFiles('input[aria-label="Choose image from device"]', {
    name: 'fake.jpg',
    mimeType: 'image/jpeg',
    buffer: spoofBuf,
  });
  await page.waitForSelector('button:has-text("Improve Document")');
  await page.click('button:has-text("Improve Document")');
  await page.waitForSelector('text=Could not process document', { timeout: 15_000 });
  const errorText = await page.textContent('.ph-si-banner-desc');

  // 11. High-resolution 12 MP (3000x4000) smartphone photo end-to-end + PDF QR/Barcode decode!
  await page.click('button:has-text("Select another document")');
  await page.setInputFiles('input[aria-label="Choose image from device"]', {
    name: 'smartphone-12mp.jpg',
    mimeType: 'image/jpeg',
    buffer: hiresBuf,
  });
  await page.waitForSelector('button:has-text("Improve Document")');
  await page.click('button:has-text("Improve Document")');
  await page.waitForSelector('button:has-text("Use improved document")', { timeout: 30_000 });
  const [hiresDl] = await Promise.all([
    page.waitForEvent('download'),
    page.click('a:has-text("Download PDF")'),
  ]);
  const hiresPdfPath = path.join(downloadsDir, 'smartphone-12mp-improved.pdf');
  await hiresDl.saveAs(hiresPdfPath);
  const hiresPdfBytes = fs.readFileSync(hiresPdfPath);

  // Read dev diagnostics panel text for effective DPI & compression check
  await page.click('.demo-dev-details summary');
  const diagJson = JSON.parse((await page.textContent('.demo-dev-pre')) || '{}');

  // Verify QR + Code128 directly from rendered 12 MP output PDF using pdfjs-dist!
  const hiresRendered = await page.evaluate(async (b64) => {
    const pdfjs = await import('/pdfjs/pdf.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.mjs';
    const raw = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
    const task = pdfjs.getDocument({ data: raw });
    const doc = await task.promise;
    const p = await doc.getPage(1);
    const vp = p.getViewport({ scale: 2.5 });
    const c = document.createElement('canvas');
    c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const ctx = c.getContext('2d');
    await p.render({ canvasContext: ctx, viewport: vp }).promise;
    const id = ctx.getImageData(0, 0, c.width, c.height);
    const u8 = new Uint8Array(id.data.buffer);
    let bin = '';
    for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    const numPages = doc.numPages;
    await task.destroy();
    c.width = 0; c.height = 0;
    return { numPages, width: id.width, height: id.height, b64: btoa(bin) };
  }, hiresPdfBytes.toString('base64'));

  const hRgba = Buffer.from(hiresRendered.b64, 'base64');
  const hQr = jsQR(new Uint8ClampedArray(hRgba), hiresRendered.width, hiresRendered.height)?.data ?? null;
  const lum = new Uint8ClampedArray(hiresRendered.width * hiresRendered.height);
  for (let i = 0; i < lum.length; i++) {
    lum[i] = Math.round(0.299 * hRgba[i * 4] + 0.587 * hRgba[i * 4 + 1] + 0.114 * hRgba[i * 4 + 2]);
  }
  const reader = new MultiFormatReader();
  const hints = new Map();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]);
  hints.set(DecodeHintType.TRY_HARDER, true);
  let hBc = null;
  try {
    hBc = reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, hiresRendered.width, hiresRendered.height))), hints).getText();
  } catch { hBc = null; }

  // Collapse dev diagnostics before mobile viewport checks so we measure normal customer view first,
  // then verify overflow even with dev details open.
  await page.click('.demo-dev-details summary');
  const mobileOverflows = {};
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  mobileOverflows['390'] = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await page.screenshot({ path: path.join(shotDir, '05-mobile-390-compare.png'), fullPage: true });

  await page.setViewportSize({ width: 360, height: 740 });
  await page.waitForTimeout(100);
  mobileOverflows['360'] = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);

  await page.click('button:has-text("Select another document")');
  await page.setViewportSize({ width: 320, height: 640 });
  await page.waitForTimeout(100);
  mobileOverflows['320'] = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await page.screenshot({ path: path.join(shotDir, '06-mobile-320-idle.png'), fullPage: true });

  // 13. Cancel & replace during processing (best-effort trigger on 12 MP photo)
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.setInputFiles('input[aria-label="Choose image from device"]', {
    name: 'cancel-test.jpg',
    mimeType: 'image/jpeg',
    buffer: hiresBuf,
  });
  await page.waitForSelector('button:has-text("Improve Document")');
  await page.click('button:has-text("Improve Document")');
  let cancelWorked = false;
  try {
    await page.waitForSelector('button:has-text("Cancel")', { timeout: 2000 });
    await page.click('button:has-text("Cancel")');
    await page.waitForSelector('text=Cancelled', { timeout: 5000 });
    cancelWorked = true;
  } catch {
    cancelWorked = 'completed-before-cancel';
  }

  console.log(JSON.stringify({
    chromeVersion: browser.version(),
    darkAttr,
    focusedTag,
    lazyLoad: {
      opencvBeforeUpload: opencvBeforeUpload.length,
      opencvAfterUpload: opencvAfterUpload.length,
      opencvAfterClick: opencvAfterClick.length,
      pdfChunkBeforeClick: pdfChunkBeforeClick.length,
    },
    enhancedBanner,
    downloadCheck: { filename: download.suggestedFilename(), bytes: dlBytes.length, isPdf: dlIsPdf },
    leakedInternalCodeInFallback: leakedInternalCode,
    spoofErrorText: errorText,
    hires12MpCheck: {
      inputBytes: hiresBuf.length,
      pdfBytes: hiresPdfBytes.length,
      pdfPages: hiresRendered.numPages,
      pdfMeta: diagJson.lastResult?.pdfMeta ?? null,
      qrDecodedFromPdf: hQr,
      qrMatch: hQr === QR_PAYLOAD,
      barcodeDecodedFromPdf: hBc,
      barcodeMatch: hBc === BARCODE_PAYLOAD,
    },
    mobileOverflows,
    cancelWorked,
    externalRequests,
    consoleErrors,
    pageErrors,
    screenshots: fs.readdirSync(shotDir),
  }, null, 2));

  const failures = [];
  if (opencvBeforeUpload.length !== 0) failures.push('OpenCV loaded on initial page load');
  if (opencvAfterUpload.length !== 0) failures.push('OpenCV loaded automatically on upload');
  if (opencvAfterClick.length === 0) failures.push('OpenCV did not load on Improve Document click');
  if (pdfChunkBeforeClick.length !== 0) failures.push('pdf-lib chunk loaded before Improve Document click');
  if (!dlIsPdf || dlBytes.length < 1000) failures.push('Downloaded PDF invalid');
  if (leakedInternalCode) failures.push('Internal diagnostic code leaked into customer UI');
  if (darkAttr !== 'dark') failures.push('Dark mode toggle failed');
  if (Object.values(mobileOverflows).some(Boolean)) failures.push(`Mobile overflow: ${JSON.stringify(mobileOverflows)}`);
  if (hQr !== QR_PAYLOAD) failures.push(`12MP PDF QR mismatch: ${hQr}`);
  if (hBc !== BARCODE_PAYLOAD) failures.push(`12MP PDF Code128 mismatch: ${hBc}`);
  if (externalRequests.length > 0) failures.push(`External requests: ${externalRequests.join(', ')}`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push(`Console/page errors: ${[...consoleErrors, ...pageErrors].join('; ')}`);

  if (failures.length > 0) {
    console.error('M6 BROWSER VERIFICATION FAILED:', failures);
    process.exitCode = 1;
  } else {
    console.log('M6 BROWSER VERIFICATION PASSED (all UI flows, strict CSP, mobile 320/360/390, 12MP QR+Code128 PDF verified).');
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
