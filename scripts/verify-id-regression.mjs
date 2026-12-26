import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import QRCode from 'qrcode';
import { chromium } from 'playwright-core';
import { buildPrintReadyPdf } from '../dist/pdf/index.js';

const ROOT = process.cwd();
const QR_PAYLOAD = 'PRINTHUB-SYNTHETIC-LAMINATED-ID-2026:OK';
const pdfjsLibPath = path.join(ROOT, 'node_modules', 'pdfjs-dist', 'build', 'pdf.mjs');
const pdfjsWorkerPath = path.join(ROOT, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.mjs');

const qrDataUrl = await QRCode.toDataURL(QR_PAYLOAD, { margin: 2, width: 220, errorCorrectionLevel: 'M' });

const server = http.createServer((req, res) => {
  const u = (req.url || '/').split('?')[0];
  if (u === '/') {
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' data: blob:;",
    });
    res.end('<!doctype html><html><body></body></html>');
    return;
  }
  const files = {
    '/worker.js': ['dist/geometry.worker.js', 'application/javascript'],
    '/opencv.js': ['assets/opencv.js', 'application/javascript'],
    '/jsqr.js': ['node_modules/jsqr/dist/jsQR.js', 'application/javascript'],
    '/pdf.mjs': [pdfjsLibPath, 'application/javascript'],
    '/pdf.worker.mjs': [pdfjsWorkerPath, 'application/javascript'],
  };
  if (files[u] && fs.existsSync(files[u][0])) {
    res.writeHead(200, { 'Content-Type': files[u][1] });
    fs.createReadStream(files[u][0]).pipe(res);
    return;
  }
  if (u.startsWith('/pdf/')) {
    const fp = path.join(ROOT, '.tmp', path.basename(u));
    if (fs.existsSync(fp)) {
      res.writeHead(200, { 'Content-Type': 'application/pdf' });
      fs.createReadStream(fp).pipe(res);
      return;
    }
  }
  res.writeHead(404);
  res.end();
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({
  executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  headless: true,
});

try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.addScriptTag({ url: `http://127.0.0.1:${port}/jsqr.js` });

  const sizes = [
    [375, 529],
    [720, 1016],
    [1080, 1524],
  ];

  const results = [];
  for (const [W, H] of sizes) {
    const run = await page.evaluate(async ({ W, H, qrUrl }) => {
      const qrImg = new Image();
      qrImg.src = qrUrl;
      await new Promise((r, j) => { qrImg.onload = r; qrImg.onerror = j; });

      // Build a 100% SYNTHETIC sideways laminated ID card on textured fabric + white scanner footer bar.
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');

      // 1. Woven grey fabric background with dark shadow corner (like real bedsheet/cloth)
      ctx.fillStyle = '#8b8e92';
      ctx.fillRect(0, 0, W, H);
      for (let y = 0; y < H; y += 3) {
        ctx.fillStyle = y % 6 === 0 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.05)';
        ctx.fillRect(0, y, W, 1);
      }
      for (let x = 0; x < W; x += 4) {
        ctx.fillStyle = x % 8 === 0 ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.04)';
        ctx.fillRect(x, 0, 1, H);
      }
      const shadow = ctx.createRadialGradient(W * 0.12, H * 0.90, 10, W * 0.12, H * 0.90, W * 0.72);
      shadow.addColorStop(0, 'rgba(0,0,0,0.72)');
      shadow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = shadow;
      ctx.fillRect(0, 0, W, H);

      // 2. White scanner-app header/footer border bars (matches "Scanned with ..." app exports)
      const topBar = Math.round(H * 0.015);
      const botBar = Math.round(H * 0.045);
      ctx.fillStyle = '#fefefe';
      ctx.fillRect(0, 0, W, topBar);
      ctx.fillRect(0, H - botBar, W, botBar);
      ctx.fillStyle = '#2e7d32';
      ctx.font = `bold ${Math.max(9, Math.round(botBar * 0.45))}px sans-serif`;
      ctx.fillText('Scanned with Demo Scanner', Math.round(W * 0.48), H - Math.round(botBar * 0.35));

      // 3. Draw synthetic laminated ID card rotated 90 deg clockwise inside the frame
      const cardW = Math.round(H * 0.76);
      const cardH = Math.round(cardW / 1.586);
      const cx = W * 0.50;
      const cy = H * 0.48;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 2 + 0.035); // sideways 90° CW + slight tilt

      // Translucent glossy lamination pouch (outer rounded border with specular highlight)
      const pouchPad = Math.round(cardW * 0.055);
      ctx.fillStyle = 'rgba(225,228,232,0.45)';
      ctx.strokeStyle = 'rgba(255,255,255,0.65)';
      ctx.lineWidth = Math.max(2, Math.round(W * 0.004));
      ctx.beginPath();
      ctx.roundRect(-cardW / 2 - pouchPad, -cardH / 2 - pouchPad, cardW + pouchPad * 2, cardH + pouchPad * 2, Math.round(cardW * 0.045));
      ctx.fill();
      ctx.stroke();

      // White plastic ID card interior
      ctx.fillStyle = '#f8f9fa';
      ctx.beginPath();
      ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, Math.round(cardW * 0.025));
      ctx.fill();
      ctx.clip();

      // Tricolor header band (synthetic)
      ctx.fillStyle = '#f97316';
      ctx.fillRect(-cardW / 2, -cardH / 2, cardW, Math.round(cardH * 0.14));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-cardW / 2, -cardH / 2 + Math.round(cardH * 0.14), cardW, Math.round(cardH * 0.04));
      ctx.fillStyle = '#16a34a';
      ctx.fillRect(-cardW / 2, -cardH / 2 + Math.round(cardH * 0.18), cardW, Math.round(cardH * 0.06));
      ctx.fillStyle = '#111827';
      ctx.font = `bold ${Math.round(cardH * 0.08)}px sans-serif`;
      ctx.fillText('SAMPLE ID CARD', -cardW * 0.28, -cardH * 0.34);

      // Synthetic portrait photo (skin-tone rectangle + shoulders)
      const px = -cardW * 0.44;
      const py = -cardH * 0.20;
      const pw2 = cardW * 0.24;
      const ph2 = cardH * 0.46;
      ctx.fillStyle = '#eceff1';
      ctx.fillRect(px, py, pw2, ph2);
      ctx.fillStyle = '#c88d68'; // warm skin tone cluster
      ctx.beginPath();
      ctx.ellipse(px + pw2 * 0.5, py + ph2 * 0.38, pw2 * 0.26, ph2 * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2d3748';
      ctx.beginPath();
      ctx.ellipse(px + pw2 * 0.5, py + ph2 * 0.85, pw2 * 0.42, ph2 * 0.28, 0, 0, Math.PI * 2);
      ctx.fill();

      // Synthetic text lines (zero PII)
      ctx.fillStyle = '#1f2937';
      ctx.font = `bold ${Math.round(cardH * 0.065)}px sans-serif`;
      ctx.fillText('TEST HOLDER', -cardW * 0.15, -cardH * 0.10);
      ctx.font = `${Math.round(cardH * 0.05)}px sans-serif`;
      ctx.fillText('ID: 0000 1111 2222', -cardW * 0.15, cardH * 0.04);
      ctx.fillText('DOB: 01-01-1990', -cardW * 0.15, cardH * 0.16);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(-cardW * 0.46, cardH * 0.31, cardW * 0.92, Math.max(2, Math.round(cardH * 0.015)));
      ctx.fillStyle = '#111827';
      ctx.font = `bold ${Math.round(cardH * 0.07)}px sans-serif`;
      ctx.fillText('SAMPLE PRINT TEST', -cardW * 0.30, cardH * 0.43);

      // Real decodable QR code on right side (bottom-right when upright)
      const qrSize = Math.round(cardH * 0.42);
      ctx.drawImage(qrImg, cardW * 0.18, -cardH * 0.14, qrSize, qrSize);

      // Subtle glossy lamination reflection
      const sheen = ctx.createLinearGradient(-cardW / 2, -cardH / 2, cardW / 2, cardH / 2);
      sheen.addColorStop(0, 'rgba(255,255,255,0.22)');
      sheen.addColorStop(0.5, 'rgba(255,255,255,0)');
      sheen.addColorStop(1, 'rgba(255,255,255,0.16)');
      ctx.fillStyle = sheen;
      ctx.fillRect(-cardW / 2, -cardH / 2, cardW, cardH);

      ctx.restore();

      // Re-encode via JPEG q=0.78 to match WhatsApp compression
      const jpgBlob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.78));
      const bmp = await createImageBitmap(jpgBlob);
      const wc = document.createElement('canvas'); wc.width = W; wc.height = H;
      wc.getContext('2d').drawImage(bmp, 0, 0);
      const wId = wc.getContext('2d').getImageData(0, 0, W, H);
      const ps = Math.min(1, 1024 / Math.max(W, H));
      const pw = Math.round(W * ps), ph = Math.round(H * ps);
      const pc = document.createElement('canvas'); pc.width = pw; pc.height = ph;
      pc.getContext('2d').drawImage(bmp, 0, 0, pw, ph);
      const pId = pc.getContext('2d').getImageData(0, 0, pw, ph);

      const wk = new Worker('/worker.js');
      const res = await new Promise((resolve, reject) => {
        wk.onmessage = (e) => resolve(e.data);
        wk.onerror = reject;
        const b1 = pId.data.buffer.slice(0), b2 = wId.data.buffer.slice(0);
        wk.postMessage({
          type: 'PROCESS_DOCUMENT',
          requestId: 1,
          opencvJsUrl: '/opencv.js',
          proxyWidth: pw,
          proxyHeight: ph,
          proxyBuffer: b1,
          workingWidth: W,
          workingHeight: H,
          workingBuffer: b2,
        }, [b1, b2]);
      });
      wk.terminate();

      const decodeQr = (packed) => {
        if (!packed) return null;
        const r = window.jsQR(new Uint8ClampedArray(packed.buffer), packed.width, packed.height);
        return r ? r.data : null;
      };

      const toJpegB64 = async (packed) => {
        const c = document.createElement('canvas'); c.width = packed.width; c.height = packed.height;
        c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(packed.buffer), packed.width, packed.height), 0, 0);
        const bl = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
        const arr = new Uint8Array(await bl.arrayBuffer());
        let s = ''; for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
        return btoa(s);
      };

      const qrNormal = decodeQr(res.normalImage);
      const qrEnhanced = decodeQr(res.finalImage);
      const pdfB64 = res.finalImage ? await toJpegB64(res.finalImage) : null;
      bmp.close();

      return {
        label: `${W}x${H}_jpeg78`,
        status: res.status,
        boundary: res.boundary?.outcome,
        selectedPass: res.boundary?.selection?.selectedPass,
        heuristicConfidence: res.boundary?.selection?.heuristicConfidence,
        areaRatio: res.boundary?.selection?.areaRatio,
        orientation: res.orientation,
        profile: res.enhancement?.plan?.profile,
        finalDims: res.finalImage ? [res.finalImage.width, res.finalImage.height] : null,
        hasSeparateNormal: Boolean(res.normalImage),
        qrNormal,
        qrEnhanced,
        leakedHandles: res.leakedHandles,
        warnings: (res.warnings || []).map((x) => x.code),
        pdfB64,
      };
    }, { W, H, qrUrl: qrDataUrl });

    let qrPdf = null;
    if (run.pdfB64 && run.finalDims) {
      const pdfName = `synth-id-${W}x${H}.pdf`;
      const built = await buildPrintReadyPdf(
        new Uint8Array(Buffer.from(run.pdfB64, 'base64')),
        'image/jpeg',
        run.finalDims[0],
        run.finalDims[1],
        { paperSize: 'A4', marginPt: 18 },
      );
      fs.writeFileSync(path.join(ROOT, '.tmp', pdfName), built.pdfBytes);
      qrPdf = await page.evaluate(async (name) => {
        const pdfjs = await import('/pdf.mjs');
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
        const task = pdfjs.getDocument({ url: `/pdf/${name}` });
        const doc = await task.promise;
        const p1 = await doc.getPage(1);
        const vp = p1.getViewport({ scale: 2.0 });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const ctx = c.getContext('2d');
        await p1.render({ canvasContext: ctx, viewport: vp }).promise;
        const id = ctx.getImageData(0, 0, c.width, c.height);
        await task.destroy();
        const qr = window.jsQR(id.data, c.width, c.height);
        return { decoded: qr ? qr.data : null, landscape: vp.width > vp.height };
      }, pdfName);
    }

    const passed =
      run.boundary === 'warped' &&
      run.orientation?.applied === true &&
      run.orientation?.rotationDeg === 270 &&
      run.profile === 'id-safe' &&
      run.finalDims &&
      run.finalDims[0] > run.finalDims[1] &&
      run.leakedHandles === 0 &&
      (W < 600 || (run.qrNormal === QR_PAYLOAD && run.qrEnhanced === QR_PAYLOAD && qrPdf?.decoded === QR_PAYLOAD));

    results.push({ ...run, pdfB64: undefined, qrPdf, passed });
  }

  console.log(JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.passed);
  if (failed.length > 0) {
    console.error(`SYNTHETIC LAMINATED ID REGRESSION FAILED (${failed.length}/${results.length})`);
    process.exit(1);
  }
  console.log(`SYNTHETIC LAMINATED ID REGRESSION PASSED (${results.length}/${results.length} resolutions).`);
} finally {
  await browser.close();
  server.close();
}
