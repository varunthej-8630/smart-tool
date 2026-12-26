import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { build as viteBuild } from 'vite';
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
const harnessDir = path.join(root, '.tmp', 'm5-harness');
const samplesDir = path.join(root, '.tmp', 'samples');
const reportOut = path.join(root, '.tmp', 'm5-visual-report.html');
const assetsDir = path.join(root, 'assets');
const distDir = path.join(root, 'dist');

const executablePath = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

if (!executablePath) throw new Error('No local Chrome/Chromium executable found.');

// Build a tiny isolated browser harness via Vite (proves real bundler lazy chunking of pdf-lib!)
fs.mkdirSync(harnessDir, { recursive: true });
fs.mkdirSync(samplesDir, { recursive: true });

fs.writeFileSync(
  path.join(harnessDir, 'index.html'),
  `<!doctype html><html><head><meta charset="utf-8"><title>M5 PDF & Engine Test</title></head><body><script type="module" src="./main.js"></script></body></html>`,
);

fs.writeFileSync(
  path.join(harnessDir, 'main.js'),
  `
import { createSmartToolsEngine, isSmartToolsError } from '${path.join(root, 'src', 'index.ts').replace(/\\/g, '/')}';

function drawTextLines(ctx, x, y, w, count, color = '#111827', lw = 4, gap = 28) {
  ctx.strokeStyle = color; ctx.lineWidth = lw;
  for (let i = 0; i < count; i++) {
    ctx.beginPath(); ctx.moveTo(x, y + i * gap);
    ctx.lineTo(x + w * (i % 3 === 0 ? 0.7 : 1), y + i * gap); ctx.stroke();
  }
}

function drawQr(ctx, qrMatrix, x, y, m) {
  const q = 4;
  const t = (qrMatrix.size + q * 2) * m;
  ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y, t, t);
  ctx.fillStyle = '#000000';
  for (let r = 0; r < qrMatrix.size; r++) {
    for (let c = 0; c < qrMatrix.size; c++) {
      if (qrMatrix.data[r * qrMatrix.size + c]) ctx.fillRect(x + (c + q) * m, y + (r + q) * m, m, m);
    }
  }
}

function drawBarcode(ctx, bits, x, y, bw, bh) {
  const q = 12 * bw;
  ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y, bits.length * bw + q * 2, bh + 20);
  ctx.fillStyle = '#000000';
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === '1') ctx.fillRect(x + q + i * bw, y + 10, bw, bh);
  }
}

async function canvasToFile(canvas, name, mime, quality) {
  const blob = await canvas.convertToBlob({ type: mime, quality });
  canvas.width = 0; canvas.height = 0;
  return new File([blob], name, { type: mime });
}

async function blobToBase64(blob) {
  const u8 = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function blobToThumb(blob) {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, 280 / Math.max(bmp.width, bmp.height));
  const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const out = await c.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  c.width = 0; c.height = 0;
  return 'data:image/jpeg;base64,' + (await blobToBase64(out));
}

window.__runM5Tests = async function (qrMatrix, barcodeBits) {
  const cspViolations = [];
  window.addEventListener('securitypolicyviolation', (e) => {
    cspViolations.push(e.effectiveDirective + ': ' + e.blockedURI);
  });

  const engine = createSmartToolsEngine({
    assets: {
      opencvJsUrl: '/smart-tools/opencv.js',
      workerUrl: '/smart-tools/geometry.worker.js',
    },
    idleTerminateMs: 350,
    timeoutMs: 30_000,
  });

  const lazyBefore = engine.isWorkerActive();
  const heapStart = performance.memory ? performance.memory.usedJSHeapSize : null;
  const cases = [];

  async function runCase(label, file, options, saveAs) {
    const res = await engine.improveDocument(file, options);
    const origThumb = await blobToThumb(file);
    const finalThumb = await blobToThumb(res.previewBlob);
    const pdfB64 = res.pdfBlob ? await blobToBase64(res.pdfBlob) : null;
    cases.push({
      label,
      saveAs,
      status: res.status,
      inputBytes: file.size,
      previewBytes: res.previewBlob.size,
      previewMime: res.previewMimeType,
      previewDims: [res.previewWidth, res.previewHeight],
      pdfBytes: res.pdfBlob ? res.pdfBlob.size : null,
      pdfPageCount: res.pdfPageCount,
      pdfMeta: res.pdfMeta,
      warnings: res.warnings.map((w) => w.code),
      timingsMs: res.timingsMs,
      origThumb,
      finalThumb,
      pdfB64,
    });
    return res;
  }

  // 1. Tilted shadowed invoice with real QR code (A4 default)
  {
    const c = new OffscreenCanvas(900, 1200);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#1f2937'; ctx.fillRect(0, 0, 900, 1200);
    ctx.beginPath();
    ctx.moveTo(100, 80); ctx.lineTo(800, 100); ctx.lineTo(820, 1110); ctx.lineTo(85, 1090);
    ctx.closePath(); ctx.fillStyle = '#fbfaf6'; ctx.fill();
    drawTextLines(ctx, 145, 175, 580, 12, '#0f172a', 5, 42);
    drawQr(ctx, qrMatrix, 480, 740, 7);
    ctx.beginPath(); ctx.arc(240, 860, 56, 0, Math.PI * 2);
    ctx.strokeStyle = '#dc2626'; ctx.lineWidth = 7; ctx.stroke();
    const g = ctx.createLinearGradient(0, 0, 900, 0);
    g.addColorStop(0, 'rgba(0,0,0,0.34)'); g.addColorStop(0.55, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 900, 1200);
    const file = await canvasToFile(c, 'invoice-qr.jpg', 'image/jpeg', 0.90);
    await runCase('01_shadowed_qr_invoice_a4', file, { pdf: { pageMode: 'A4' } }, '01_shadowed_qr_invoice_a4.pdf');
  }

  // 2. Landscape certificate with host paper size override (Letter overrides A4!)
  {
    const c = new OffscreenCanvas(1200, 850);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#27272a'; ctx.fillRect(0, 0, 1200, 850);
    ctx.fillStyle = '#fefce8'; ctx.fillRect(90, 70, 1020, 710);
    ctx.strokeStyle = '#7c2d12'; ctx.lineWidth = 10; ctx.strokeRect(130, 110, 940, 630);
    drawTextLines(ctx, 210, 220, 780, 9, '#1e293b', 5, 48);
    const file = await canvasToFile(c, 'certificate.jpg', 'image/jpeg', 0.90);
    await runCase('02_landscape_cert_host_letter', file, { pdf: { pageMode: 'A4', hostPaperSize: 'Letter' } }, '02_landscape_cert_host_letter.pdf');
  }

  // 3. Full-frame shadowed Code128 barcode document (auto mode -> A4)
  {
    const c = new OffscreenCanvas(850, 1150);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#f4f4f0'; ctx.fillRect(0, 0, 850, 1150);
    drawTextLines(ctx, 90, 110, 660, 12, '#111827', 5, 42);
    drawBarcode(ctx, barcodeBits, 140, 760, 3, 140);
    const g = ctx.createLinearGradient(0, 0, 850, 1150);
    g.addColorStop(0, 'rgba(0,0,0,0.32)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 850, 1150);
    const file = await canvasToFile(c, 'barcode-doc.jpg', 'image/jpeg', 0.92);
    await runCase('03_shadowed_barcode_auto', file, { pdf: { pageMode: 'auto' } }, '03_shadowed_barcode_auto.pdf');
  }

  // 4. Already clean JPEG (passthrough PDF without re-encoding!)
  {
    const c = new OffscreenCanvas(840, 1188);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 840, 1188);
    drawTextLines(ctx, 80, 100, 680, 18, '#0f172a', 5, 48);
    const file = await canvasToFile(c, 'clean.jpg', 'image/jpeg', 0.88);
    await runCase('04_already_good_passthrough', file, { pdf: { pageMode: 'A4' } }, '04_already_good_passthrough.pdf');
  }

  // 5. Fallback non-document photo (generatePdfOnFallback: false default -> pdfBlob null!)
  {
    const c = new OffscreenCanvas(800, 600);
    const ctx = c.getContext('2d');
    const sky = ctx.createLinearGradient(0, 0, 0, 360);
    sky.addColorStop(0, '#0284c7'); sky.addColorStop(1, '#bae6fd');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, 800, 600);
    ctx.fillStyle = '#15803d'; ctx.fillRect(0, 360, 800, 240);
    const file = await canvasToFile(c, 'photo.jpg', 'image/jpeg', 0.88);
    await runCase('05_fallback_no_pdf', file, { pdf: { pageMode: 'A4' } }, null);
  }

  // 6. Transparent PNG input -> white background + valid PDF
  {
    const c = new OffscreenCanvas(600, 800);
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 600, 800);
    drawTextLines(ctx, 70, 90, 460, 14, '#0f172a', 5, 42);
    const file = await canvasToFile(c, 'transparent.png', 'image/png');
    await runCase('06_transparent_png', file, { pdf: { pageMode: 'A4' } }, '06_transparent_png.pdf');
  }

  // 7. Very small low-res image (must NOT upscale onto full A4!)
  {
    const c = new OffscreenCanvas(200, 150);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 200, 150);
    drawTextLines(ctx, 20, 25, 160, 4, '#000000', 3, 24);
    const file = await canvasToFile(c, 'tiny.png', 'image/png');
    await runCase('07_low_res_no_upscale', file, { pdf: { pageMode: 'A4' } }, '07_low_res_no_upscale.pdf');
  }

  // 8. Soft compression target exceeded cleanly (never drops below 0.70!)
  {
    const c = new OffscreenCanvas(1200, 1600);
    const ctx = c.getContext('2d');
    const id = ctx.createImageData(1200, 1600);
    let seed = 42;
    for (let i = 0; i < id.data.length; i += 4) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      id.data[i] = (seed >>> 24) & 255;
      id.data[i + 1] = ((seed >>> 16) ^ 0x55) & 255;
      id.data[i + 2] = ((seed >>> 8) ^ 0xaa) & 255;
      id.data[i + 3] = 255;
    }
    ctx.putImageData(id, 0, 0);
    const file = await canvasToFile(c, 'dense-photo.jpg', 'image/jpeg', 0.90);
    // Use generatePdfOnFallback: true here purely to exercise soft-target PDF encoding path on noisy image.
    await runCase('08_soft_target_exceeded', file, { pdf: { pageMode: 'A4', targetMaxBytes: 25_000, generatePdfOnFallback: true } }, '08_soft_target_exceeded.pdf');
  }

  // 9. Engine lifecycle: idle auto-termination + re-init + dispose + invalid input + abort
  const activeAfterCalls = engine.isWorkerActive();
  await new Promise((r) => setTimeout(r, 550)); // Wait past idleTerminateMs (350ms)
  const activeAfterIdle = engine.isWorkerActive();

  // Reinitialize after idle termination!
  const reinitC = new OffscreenCanvas(400, 500);
  const rctx = reinitC.getContext('2d');
  rctx.fillStyle = '#ffffff'; rctx.fillRect(0, 0, 400, 500);
  drawTextLines(rctx, 40, 50, 320, 8, '#000000', 4, 42);
  const reinitFile = await canvasToFile(reinitC, 'reinit.jpg', 'image/jpeg', 0.9);
  const reinitRes = await engine.improveDocument(reinitFile, { pdf: { enabled: false } });
  const activeAfterReinit = engine.isWorkerActive();

  // Invalid input test
  let invalidErr = null;
  try {
    await engine.improveDocument(new File([new TextEncoder().encode('fake')], 'fake.jpg', { type: 'image/jpeg' }));
  } catch (e) { invalidErr = isSmartToolsError(e) ? { code: e.code, category: e.category } : String(e); }

  // Abort test
  const ac = new AbortController();
  ac.abort();
  let abortErr = null;
  try {
    await engine.improveDocument(reinitFile, { signal: ac.signal });
  } catch (e) { abortErr = isSmartToolsError(e) ? { code: e.code, category: e.category } : String(e); }

  // Explicit dispose test
  engine.dispose();
  const activeAfterDispose = engine.isWorkerActive();
  let disposedErr = null;
  try {
    await engine.improveDocument(reinitFile);
  } catch (e) { disposedErr = isSmartToolsError(e) ? { code: e.code, category: e.category } : String(e); }

  const heapEnd = performance.memory ? performance.memory.usedJSHeapSize : null;

  return {
    lazyBefore,
    heapStart,
    heapEnd,
    cspViolations,
    lifecycle: {
      activeAfterCalls,
      activeAfterIdle,
      reinitStatus: reinitRes.status,
      activeAfterReinit,
      activeAfterDispose,
      invalidErr,
      abortErr,
      disposedErr,
    },
    cases,
  };
};
`,
);

await viteBuild({
  root: harnessDir,
  base: './',
  logLevel: 'silent',
  build: {
    outDir: path.join(harnessDir, 'dist'),
    emptyOutDir: true,
    target: ['chrome108', 'safari16.4'],
  },
});

const builtAssets = fs.readdirSync(path.join(harnessDir, 'dist', 'assets'));
const mainJsChunk = builtAssets.find((f) => f.startsWith('index-') && f.endsWith('.js'));
const mainJsContent = fs.readFileSync(path.join(harnessDir, 'dist', 'assets', mainJsChunk), 'utf8');
const pdfLibInMainChunk = mainJsContent.includes('PDFDocument') || mainJsContent.includes('pdf-lib');

const outHarnessDist = path.join(harnessDir, 'dist');
const STRICT_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' blob: data:;";

// Generate REAL QR matrix & Code128 barcode
const QR_PAYLOAD = 'PRINTHUB-M5-PDF-QR-2026:OK';
const qr = QRCode.create(QR_PAYLOAD, { errorCorrectionLevel: 'M' });
const qrMatrix = { size: qr.modules.size, data: Array.from(qr.modules.data) };

const BARCODE_PAYLOAD = 'PH-2026-551904';
const bcObj = {};
JsBarcode(bcObj, BARCODE_PAYLOAD, { format: 'CODE128', displayValue: false });
const barcodeBits = bcObj.encodings.map((e) => e.data).join('');

const pdfjsDir = path.join(root, 'node_modules', 'pdfjs-dist', 'build');

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
  if (p.startsWith('/smart-tools/')) {
    const base = path.basename(p);
    const f = base === 'geometry.worker.js' ? path.join(distDir, base) : path.join(assetsDir, base);
    if (!fs.existsSync(f)) { res.statusCode = 404; res.end('missing'); return; }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Security-Policy', STRICT_CSP);
    fs.createReadStream(f).pipe(res);
    return;
  }
  if (p.startsWith('/pdfjs/')) {
    const f = path.join(pdfjsDir, path.basename(p));
    if (!fs.existsSync(f)) { res.statusCode = 404; res.end('missing'); return; }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Security-Policy', STRICT_CSP);
    fs.createReadStream(f).pipe(res);
    return;
  }
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const f = path.join(outHarnessDist, rel);
  if (!f.startsWith(outHarnessDist) || !fs.existsSync(f)) { res.statusCode = 404; res.end('missing'); return; }
  const mime = f.endsWith('.html') ? 'text/html; charset=utf-8' : f.endsWith('.js') ? 'application/javascript; charset=utf-8' : 'application/octet-stream';
  res.setHeader('Content-Type', mime);
  res.setHeader('Content-Security-Policy', STRICT_CSP);
  fs.createReadStream(f).pipe(res);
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
  const data = await page.evaluate(([q, b]) => window.__runM5Tests(q, b), [qrMatrix, barcodeBits]);

  // Save sample PDFs & independently parse + render each PDF via pdfjs-dist inside Chrome!
  const pdfVerifyResults = [];
  for (const c of data.cases) {
    if (!c.pdfB64) continue;
    const pdfBuf = Buffer.from(c.pdfB64, 'base64');
    if (c.saveAs) fs.writeFileSync(path.join(samplesDir, c.saveAs), pdfBuf);

    // Render PDF page #1 using independent pdfjs-dist library!
    const rendered = await page.evaluate(async ({ b64, label }) => {
      const pdfjs = await import('/pdfjs/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.mjs';
      const raw = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
      const loadingTask = pdfjs.getDocument({ data: raw });
      const doc = await loadingTask.promise;
      const pageObj = await doc.getPage(1);
      const vp1 = pageObj.getViewport({ scale: 1 });
      // Render at scale 2.0 for crisp QR/barcode verification from rendered PDF pixels!
      const vp = pageObj.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d');
      await pageObj.render({ canvasContext: ctx, viewport: vp }).promise;
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

      // Build compact thumbnail
      const scaleT = Math.min(1, 280 / Math.max(canvas.width, canvas.height));
      const tc = document.createElement('canvas');
      tc.width = Math.max(1, Math.round(canvas.width * scaleT));
      tc.height = Math.max(1, Math.round(canvas.height * scaleT));
      tc.getContext('2d').drawImage(canvas, 0, 0, tc.width, tc.height);
      const thumb = tc.toDataURL('image/jpeg', 0.82);

      // Only pass full rendered buffer for QR/barcode cases
      let rgbaB64 = null;
      if (label.includes('qr') || label.includes('barcode')) {
        const u8 = new Uint8Array(imgData.data.buffer);
        let bin = '';
        for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
        rgbaB64 = btoa(bin);
      }

      const meta = await doc.getMetadata();
      const numPages = doc.numPages;
      await loadingTask.destroy();
      canvas.width = 0; canvas.height = 0; tc.width = 0; tc.height = 0;
      return {
        numPages,
        pageWidthPt: Number(vp1.width.toFixed(2)),
        pageHeightPt: Number(vp1.height.toFixed(2)),
        creator: meta?.info?.Creator || null,
        producer: meta?.info?.Producer || null,
        renderedWidth: imgData.width,
        renderedHeight: imgData.height,
        thumb,
        rgbaB64,
      };
    }, { b64: c.pdfB64, label: c.label });

    let codeCheck = null;
    if (rendered.rgbaB64) {
      const rgba = Buffer.from(rendered.rgbaB64, 'base64');
      if (c.label.includes('qr')) {
        const dec = jsQR(new Uint8ClampedArray(rgba), rendered.renderedWidth, rendered.renderedHeight);
        codeCheck = { type: 'QR', expected: QR_PAYLOAD, decodedFromRenderedPdf: dec ? dec.data : null, survived: dec?.data === QR_PAYLOAD };
      } else {
        const lum = new Uint8ClampedArray(rendered.renderedWidth * rendered.renderedHeight);
        for (let i = 0; i < lum.length; i++) {
          lum[i] = Math.round(0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]);
        }
        const reader = new MultiFormatReader();
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.CODE_128]);
        hints.set(DecodeHintType.TRY_HARDER, true);
        let decoded = null;
        try {
          decoded = reader.decode(new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(lum, rendered.renderedWidth, rendered.renderedHeight))), hints).getText();
        } catch {
          decoded = null;
        }
        codeCheck = { type: 'CODE_128', expected: BARCODE_PAYLOAD, decodedFromRenderedPdf: decoded, survived: decoded === BARCODE_PAYLOAD };
      }
    }

    pdfVerifyResults.push({
      label: c.label,
      numPages: rendered.numPages,
      pageWidthPt: rendered.pageWidthPt,
      pageHeightPt: rendered.pageHeightPt,
      creator: rendered.creator,
      producer: rendered.producer,
      pdfThumb: rendered.thumb,
      codeCheck,
    });
  }

  // Write local visual report at .tmp/m5-visual-report.html
  const cardsHtml = data.cases.map((c) => {
    const pv = pdfVerifyResults.find((p) => p.label === c.label);
    const pm = c.pdfMeta;
    return `
      <div style="border:1px solid #cbd5e1;border-radius:8px;padding:12px;margin:14px 0;background:#fff;">
        <h3 style="margin:0 0 6px;">${c.label} — <code>${c.status}</code></h3>
        <div style="font-size:12px;color:#334155;margin-bottom:6px;">
          in=${c.inputBytes}B | preview=${c.previewBytes}B (${c.previewMime}, ${c.previewDims[0]}x${c.previewDims[1]}) |
          pdf=${c.pdfBytes ?? 'null'}B | time=${c.timingsMs.total}ms | warnings=[${c.warnings.join(', ') || 'none'}]
        </div>
        ${pm ? `<div style="font-size:12px;color:#475569;margin-bottom:6px;">paper=${pm.paperSizeLabel} (${pm.orientation}, ${pm.pageWidthPt}x${pm.pageHeightPt}pt) | margin=${pm.marginPt}pt | placed=${pm.placedWidthPt}x${pm.placedHeightPt}pt | effectiveDPI=${pm.effectiveDpiX}x${pm.effectiveDpiY} | method=${pm.compressionMethod} (q=${pm.jpegQualityUsed ?? 'n/a'}) | upscalingPrevented=${pm.upscalingPrevented}</div>` : ''}
        ${pv?.codeCheck ? `<div style="font-size:12px;margin-bottom:6px;color:${pv.codeCheck.survived ? '#15803d' : '#b91c1c'};"><strong>${pv.codeCheck.type} decoded from rendered PDF:</strong> ${pv.codeCheck.decodedFromRenderedPdf} (survived=${pv.codeCheck.survived})</div>` : ''}
        <div style="display:flex;gap:10px;flex-wrap:wrap;">
          <div><div style="font-size:11px;font-weight:600;">Original</div><img src="${c.origThumb}" style="max-width:220px;border:1px solid #cbd5e1;"/></div>
          <div><div style="font-size:11px;font-weight:600;">Final Processed Preview</div><img src="${c.finalThumb}" style="max-width:220px;border:1px solid #cbd5e1;"/></div>
          ${pv ? `<div><div style="font-size:11px;font-weight:600;">Rendered PDF (pdfjs-dist)</div><img src="${pv.pdfThumb}" style="max-width:220px;border:1px solid #cbd5e1;background:#fff;"/></div>` : ''}
        </div>
      </div>`;
  }).join('\n');

  fs.writeFileSync(reportOut, `<!doctype html><html><head><meta charset="utf-8"><title>M5 Visual Verification Report</title></head><body style="font-family:system-ui,sans-serif;background:#f1f5f9;padding:20px;"><h1>PrintHub Smart Tools — M5 PDF &amp; Engine Visual Report</h1><p>Independently parsed &amp; rendered via <code>pdfjs-dist</code>. Sample PDFs saved under <code>.tmp/samples/</code>.</p>${cardsHtml}</body></html>`);

  const summaryCases = data.cases.map(({ origThumb, finalThumb, pdfB64, ...rest }) => rest);
  const summaryPdf = pdfVerifyResults.map(({ pdfThumb, ...rest }) => rest);
  console.log(JSON.stringify({
    chromeVersion: browser.version(),
    builtAssets,
    pdfLibInMainChunk,
    lazyBefore: data.lazyBefore,
    heapStartBytes: data.heapStart,
    heapEndBytes: data.heapEnd,
    lifecycle: data.lifecycle,
    externalRequests,
    consoleErrors,
    pageErrors,
    cspViolations: data.cspViolations,
    visualReportPath: reportOut,
    samplesDir,
    cases: summaryCases,
    independentPdfVerification: summaryPdf,
  }, null, 2));

  const badCodes = summaryPdf.filter((p) => p.codeCheck && !p.codeCheck.survived);
  const lc = data.lifecycle;
  const hardFail =
    pdfLibInMainChunk ||
    data.lazyBefore !== false ||
    lc.activeAfterIdle !== false ||
    lc.activeAfterDispose !== true && lc.activeAfterDispose !== false ||
    lc.activeAfterDispose !== false ||
    lc.invalidErr?.code !== 'UNSUPPORTED_FORMAT' ||
    lc.abortErr?.code !== 'ABORTED' ||
    lc.disposedErr?.code !== 'ABORTED' ||
    externalRequests.length > 0 ||
    consoleErrors.length > 0 ||
    pageErrors.length > 0 ||
    data.cspViolations.length > 0 ||
    badCodes.length > 0;

  if (hardFail) {
    console.error('M5 VERIFICATION FAILED', { badCodes, pdfLibInMainChunk, lifecycle: lc, cspViolations: data.cspViolations, consoleErrors, pageErrors });
    process.exitCode = 1;
  } else {
    console.log(`M5 BROWSER VERIFICATION PASSED (${summaryCases.length} cases, ${summaryPdf.length} PDFs parsed/rendered by pdfjs-dist, QR/barcode decoded from rendered PDF pixels).`);
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
