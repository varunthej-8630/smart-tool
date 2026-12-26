import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { buildPrintReadyPdf } from '../dist/pdf/index.js';

const ROOT = process.cwd();
const BENCH_DIR = path.join(ROOT, '.tmp', 'real-benchmark');
const TUNING_DIR = path.join(BENCH_DIR, 'tuning');
const PRIVATE_DIR = path.join(BENCH_DIR, 'private');
const HELD_OUT_DIR = path.join(BENCH_DIR, 'held-out');
const OUT_PDF_DIR = path.join(BENCH_DIR, 'pdfs');

const CATEGORIES = [
  '01-handwritten-notebooks',
  '02-printed-a4',
  '03-certificates',
  '04-hall-tickets',
  '05-receipts',
  '06-dummy-id-cards',
  '07-textured-backgrounds',
  '08-shadows',
  '09-whatsapp-compressed',
  '10-faint-handwriting',
  '11-coloured-ink-stamps',
];

function ensureDirs() {
  fs.mkdirSync(TUNING_DIR, { recursive: true });
  fs.mkdirSync(PRIVATE_DIR, { recursive: true });
  fs.mkdirSync(OUT_PDF_DIR, { recursive: true });
  for (const cat of CATEGORIES) {
    fs.mkdirSync(path.join(HELD_OUT_DIR, cat), { recursive: true });
  }
  const readmePath = path.join(BENCH_DIR, 'README.md');
  if (!fs.existsSync(readmePath)) {
    fs.writeFileSync(
      readmePath,
      [
        '# PrintHub Real-World Benchmark Dataset (GITIGNORED)',
        '',
        'Never commit private customer documents or real ID cards to Git.',
        '',
        '- `tuning/`: Images used during tuning (e.g. `real-notebook.jpg`). Do NOT count these as independent validation.',
        '- `held-out/<category>/`: Independent real or consented/dummy/redacted photos for visual validation.',
        '',
        'Run: `node scripts/run-real-benchmark.mjs`',
        'Output: `.tmp/real-benchmark/report.html` and `.tmp/real-benchmark/summary.json`',
        '',
      ].join('\n'),
    );
  }
  const srcNotebook = path.join(ROOT, '.tmp', 'real-notebook.jpg');
  const dstNotebook = path.join(TUNING_DIR, 'real-notebook.jpg');
  if (fs.existsSync(srcNotebook) && !fs.existsSync(dstNotebook)) {
    fs.copyFileSync(srcNotebook, dstNotebook);
  }
}

function collectImages(dir, split, relBase = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectImages(full, split, relBase));
    } else if (/\.(jpe?g|png)$/i.test(entry.name)) {
      results.push({
        split,
        category: path.relative(relBase, path.dirname(full)).replace(/\\/g, '/') || 'root',
        name: entry.name,
        fullPath: full,
        mime: /\.png$/i.test(entry.name) ? 'image/png' : 'image/jpeg',
      });
    }
  }
  return results;
}

function escHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function findChromeExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

ensureDirs();
const images = [
  ...collectImages(TUNING_DIR, 'tuning', TUNING_DIR),
  ...collectImages(HELD_OUT_DIR, 'held-out', HELD_OUT_DIR),
];
const rawPrivateId = path.join(PRIVATE_DIR, 'raw-whatsapp-id.jpg');
if (fs.existsSync(rawPrivateId)) {
  images.push({
    split: 'private-tuning',
    category: 'laminated-id',
    name: 'raw-whatsapp-id.jpg',
    fullPath: rawPrivateId,
    mime: 'image/jpeg',
  });
}

if (images.length === 0) {
  console.log('No benchmark images found under .tmp/real-benchmark/');
  process.exit(0);
}

const mimeMap = {
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.html': 'text/html',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
};

const pdfjsWorkerPath = path.join(ROOT, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.mjs');
const pdfjsLibPath = path.join(ROOT, 'node_modules', 'pdfjs-dist', 'build', 'pdf.mjs');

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
  if (u === '/worker.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    fs.createReadStream(path.join(ROOT, 'dist', 'geometry.worker.js')).pipe(res);
    return;
  }
  if (u === '/opencv.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    fs.createReadStream(path.join(ROOT, 'assets', 'opencv.js')).pipe(res);
    return;
  }
  if (u === '/pdf.mjs' && fs.existsSync(pdfjsLibPath)) {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    fs.createReadStream(pdfjsLibPath).pipe(res);
    return;
  }
  if (u === '/pdf.worker.mjs' && fs.existsSync(pdfjsWorkerPath)) {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    fs.createReadStream(pdfjsWorkerPath).pipe(res);
    return;
  }
  if (u.startsWith('/img/')) {
    const idx = Number(u.slice('/img/'.length));
    const item = images[idx];
    if (item && fs.existsSync(item.fullPath)) {
      res.writeHead(200, { 'Content-Type': item.mime });
      fs.createReadStream(item.fullPath).pipe(res);
      return;
    }
  }
  if (u.startsWith('/pdf/')) {
    const name = path.basename(u.slice('/pdf/'.length));
    const fp = path.join(OUT_PDF_DIR, name);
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
  executablePath: findChromeExecutable(),
  headless: true,
});

const records = [];
try {
  const page = await browser.newPage();
  const cspViolations = [];
  const externalRequests = [];
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith(`http://127.0.0.1:${port}`) && !url.startsWith('data:') && !url.startsWith('blob:')) {
      externalRequests.push(url);
    }
  });
  page.on('console', (m) => {
    if (m.type() === 'error' && m.text().includes('Content Security Policy')) {
      cspViolations.push(m.text());
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`);
  const heapBefore = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null));

  for (let i = 0; i < images.length; i++) {
    const item = images[i];
    const origBytes = fs.readFileSync(item.fullPath).byteLength;
    const processed = await page.evaluate(async ({ idx, imgMime }) => {
      const resp = await fetch(`/img/${idx}`);
      const blob = await resp.blob();
      const bmp = await createImageBitmap(blob);
      const origW = bmp.width;
      const origH = bmp.height;

      const maxWork = 2480;
      const wScale = Math.min(1, maxWork / Math.max(origW, origH));
      const ww = Math.max(1, Math.round(origW * wScale));
      const wh = Math.max(1, Math.round(origH * wScale));
      const wc = document.createElement('canvas');
      wc.width = ww;
      wc.height = wh;
      wc.getContext('2d').drawImage(bmp, 0, 0, ww, wh);
      const wId = wc.getContext('2d').getImageData(0, 0, ww, wh);

      const pScale = Math.min(1, 1024 / Math.max(origW, origH));
      const pw = Math.max(1, Math.round(origW * pScale));
      const ph = Math.max(1, Math.round(origH * pScale));
      const pc = document.createElement('canvas');
      pc.width = pw;
      pc.height = ph;
      pc.getContext('2d').drawImage(bmp, 0, 0, pw, ph);
      const pId = pc.getContext('2d').getImageData(0, 0, pw, ph);

      const worker = new Worker('/worker.js');
      const t0 = performance.now();
      const res = await new Promise((resolve, reject) => {
        worker.onmessage = (e) => resolve(e.data);
        worker.onerror = (err) => reject(err.message || err);
        const pBuf = pId.data.buffer.slice(0);
        const wBuf = wId.data.buffer.slice(0);
        worker.postMessage(
          {
            type: 'PROCESS_DOCUMENT',
            requestId: idx + 1,
            opencvJsUrl: '/opencv.js',
            proxyWidth: pw,
            proxyHeight: ph,
            proxyBuffer: pBuf,
            workingWidth: ww,
            workingHeight: wh,
            workingBuffer: wBuf,
            options: { retainCandidate: false },
          },
          [pBuf, wBuf],
        );
      });
      const wallMs = Number((performance.now() - t0).toFixed(1));
      worker.terminate();

      const scaleThumb = (canvas, maxEdge = 640) => {
        const s = Math.min(1, maxEdge / Math.max(canvas.width, canvas.height));
        const tc = document.createElement('canvas');
        tc.width = Math.max(1, Math.round(canvas.width * s));
        tc.height = Math.max(1, Math.round(canvas.height * s));
        tc.getContext('2d').drawImage(canvas, 0, 0, tc.width, tc.height);
        return tc.toDataURL('image/jpeg', 0.85);
      };

      const packedToCanvas = (packed) => {
        if (!packed) return null;
        const cc = document.createElement('canvas');
        cc.width = packed.width;
        cc.height = packed.height;
        cc.getContext('2d').putImageData(
          new ImageData(new Uint8ClampedArray(packed.buffer), packed.width, packed.height),
          0,
          0,
        );
        return cc;
      };

      // Panel 1: Original
      const origThumb = scaleThumb(wc);

      // Panel 2: Boundary Overlay
      const ov = document.createElement('canvas');
      ov.width = ww;
      ov.height = wh;
      const octx = ov.getContext('2d');
      octx.drawImage(wc, 0, 0);
      const q = res.boundary?.workingQuad;
      if (q) {
        octx.strokeStyle = '#FF5500';
        octx.lineWidth = Math.max(4, Math.round(Math.min(ww, wh) * 0.006));
        octx.beginPath();
        octx.moveTo(q[0].x, q[0].y);
        octx.lineTo(q[1].x, q[1].y);
        octx.lineTo(q[2].x, q[2].y);
        octx.lineTo(q[3].x, q[3].y);
        octx.closePath();
        octx.stroke();
        q.forEach((pt, pi) => {
          octx.fillStyle = '#16a34a';
          octx.beginPath();
          octx.arc(pt.x, pt.y, Math.max(8, Math.round(Math.min(ww, wh) * 0.012)), 0, Math.PI * 2);
          octx.fill();
        });
      }
      const overlayThumb = scaleThumb(ov);

      // Panel 3: Rectified Normal scan (post-warp + semantic orientation + dewarp, BEFORE enhancement)
      const normalC = packedToCanvas(res.normalImage || res.warped);
      const normalThumb = normalC ? scaleThumb(normalC) : null;

      // Panel 5: Final cleaned (JPEG blob for PDF + thumb)
      const finalC = packedToCanvas(res.finalImage) || wc;
      const finalThumb = scaleThumb(finalC);
      const finalBlob = await new Promise((resolve) =>
        finalC.toBlob(resolve, 'image/jpeg', 0.82),
      );
      const finalBytes = new Uint8Array(await finalBlob.arrayBuffer());
      let bin = '';
      for (let k = 0; k < finalBytes.length; k++) bin += String.fromCharCode(finalBytes[k]);
      const finalB64 = btoa(bin);

      bmp.close();
      return {
        origW,
        origH,
        workingDims: [ww, wh],
        finalDims: [finalC.width, finalC.height],
        wallMs,
        loadMs: res.loadMs,
        status: res.status,
        modified: res.modified,
        boundaryOutcome: res.boundary?.outcome,
        selectedPass: res.boundary?.selection?.selectedPass,
        heuristicConfidence: res.boundary?.selection?.heuristicConfidence,
        orientation: res.orientation,
        dewarp: res.dewarp,
        enhancement: res.enhancement
          ? {
              applied: res.enhancement.enhancementApplied,
              reverted: res.enhancement.revertedByGuard,
              profile: res.enhancement.plan?.profile,
              steps: res.enhancement.appliedSteps,
              metricsBefore: res.enhancement.metricsBefore,
              metricsFinal: res.enhancement.metricsFinal,
              guardResult: res.enhancement.guardResult,
              durationMs: res.enhancement.durationMs,
            }
          : null,
        warnings: (res.warnings || []).map((w) => w.code),
        timingsMs: res.timingsMs,
        leakedHandles: res.leakedHandles,
        cspWarnings: res.cspWarnings || [],
        origThumb,
        overlayThumb,
        warpedThumb: normalThumb,
        finalThumb,
        finalB64,
        finalMime: imgMime ? 'image/jpeg' : 'image/jpeg',
      };
    }, { idx: i, imgMime: item.mime });

    // Generate actual PDF using our real @printhub/smart-tools/pdf module
    const finalBuf = Buffer.from(processed.finalB64, 'base64');
    const pdfT0 = performance.now();
    const pdfRes = await buildPrintReadyPdf(
      new Uint8Array(finalBuf),
      'image/jpeg',
      processed.finalDims[0],
      processed.finalDims[1],
      { paperSize: 'A4', marginPt: 18, softTargetBytes: 1_500_000 },
    );
    const pdfMs = Number((performance.now() - pdfT0).toFixed(1));
    const pdfFileName = `${item.split}_${i}_${item.name.replace(/[^a-zA-Z0-9._-]/g, '_')}.pdf`;
    fs.writeFileSync(path.join(OUT_PDF_DIR, pdfFileName), pdfRes.pdfBytes);

    // Independently render page 1 via pdfjs-dist inside Chromium
    const pdfThumb = await page.evaluate(async (name) => {
      const pdfjs = await import('/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
      const task = pdfjs.getDocument({ url: `/pdf/${name}` });
      const doc = await task.promise;
      const p1 = await doc.getPage(1);
      const vp = p1.getViewport({ scale: 1.0 });
      const c = document.createElement('canvas');
      c.width = Math.round(vp.width);
      c.height = Math.round(vp.height);
      await p1.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      await task.destroy();
      return c.toDataURL('image/jpeg', 0.85);
    }, pdfFileName);

    records.push({
      split: item.split,
      category: item.category,
      name: item.name,
      origBytes,
      origDims: [processed.origW, processed.origH],
      finalDims: processed.finalDims,
      status: processed.status,
      boundaryOutcome: processed.boundaryOutcome,
      selectedPass: processed.selectedPass,
      heuristicConfidence: processed.heuristicConfidence,
      orientation: processed.orientation,
      dewarp: processed.dewarp,
      enhancement: processed.enhancement,
      warnings: processed.warnings,
      timingsMs: { ...processed.timingsMs, pdf: pdfMs, wall: processed.wallMs, load: processed.loadMs },
      leakedHandles: processed.leakedHandles,
      cspWarnings: processed.cspWarnings,
      pdf: {
        fileName: pdfFileName,
        bytes: pdfRes.pdfBytes.byteLength,
        compressionMethod: pdfRes.compressionMethod,
        jpegQualityUsed: pdfRes.jpegQualityUsed,
        effectiveDpiX: pdfRes.layout.effectiveDpiX,
        effectiveDpiY: pdfRes.layout.effectiveDpiY,
        exceededSoftTarget: pdfRes.exceededSoftTarget,
      },
      thumbs: {
        orig: processed.origThumb,
        overlay: processed.overlayThumb,
        warped: processed.warpedThumb,
        final: processed.finalThumb,
        pdf: pdfThumb,
      },
    });
  }

  const heapAfter = await page.evaluate(() => (performance.memory ? performance.memory.usedJSHeapSize : null));

  const summary = {
    generatedAt: new Date().toISOString(),
    totalImages: records.length,
    tuningCount: records.filter((r) => r.split === 'tuning').length,
    heldOutCount: records.filter((r) => r.split === 'held-out').length,
    countsByStatus: {
      enhanced: records.filter((r) => r.status === 'enhanced').length,
      enhanced_no_crop: records.filter((r) => r.status === 'enhanced_no_crop').length,
      already_good: records.filter((r) => r.status === 'already_good').length,
      fallback_original: records.filter((r) => r.status === 'fallback_original').length,
    },
    heapBeforeBytes: heapBefore,
    heapAfterBytes: heapAfter,
    externalRequests,
    cspViolations,
    records: records.map(({ thumbs, ...rest }) => rest),
  };

  fs.writeFileSync(path.join(BENCH_DIR, 'summary.json'), JSON.stringify(summary, null, 2));

  const cardsHtml = records.map((r) => {
    const mb = r.enhancement?.metricsBefore;
    const mf = r.enhancement?.metricsFinal;
    const g = r.enhancement?.guardResult;
    return `
      <section class="card">
        <header>
          <h2>[${escHtml(r.split.toUpperCase())}] ${escHtml(r.category)} / ${escHtml(r.name)}</h2>
          <div class="meta">
            <span class="badge ${escHtml(r.status)}">${escHtml(r.status)}</span>
            <span>boundary: <b>${escHtml(r.boundaryOutcome)}</b> (${escHtml(r.selectedPass || 'none')}, score=${r.heuristicConfidence})</span>
            <span>orient: <b>${r.orientation?.applied ? `${r.orientation.rotationDeg}° (${escHtml(r.orientation.axis)})` : escHtml(r.orientation?.reason || 'n/a')}</b></span>
            <span>profile: <b>${escHtml(r.enhancement?.profile || 'none')}</b></span>
            <span>dewarp: <b>${r.dewarp?.applied ? `applied (bow ${(r.dewarp.bowRatio * 100).toFixed(2)}%)` : `skipped (${escHtml(r.dewarp?.skipReason || 'n/a')})`}</b></span>
            <span>PDF: <b>${(r.pdf.bytes / 1024).toFixed(1)} KB</b> @ ${r.pdf.effectiveDpiX}×${r.pdf.effectiveDpiY} DPI</span>
          </div>
          <div class="stats">
            orig=${(r.origBytes / 1024).toFixed(1)} KB (${r.origDims[0]}×${r.origDims[1]}) → final=${r.finalDims[0]}×${r.finalDims[1]} |
            bg=${mb ? `${mb.backgroundLuminance} → ${mf.backgroundLuminance}` : 'n/a'} |
            inkΔ=${mb ? `${mb.inkContrastDelta ?? mb.contrastSpread} → ${mf.inkContrastDelta ?? mf.contrastSpread}` : 'n/a'} |
            uneven=${mb ? `${mb.unevenIllumination} → ${mf.unevenIllumination}` : 'n/a'} |
            faintRet=${g ? `${g.faintStrokeRetentionPct}%` : 'n/a'} |
            chromaΔ=${g ? g.chromaDeltaMean : 'n/a'} |
            time=${r.timingsMs.total}ms worker + ${r.timingsMs.pdf}ms pdf |
            leaks=${r.leakedHandles} | warnings=[${escHtml(r.warnings.join(', '))}]
          </div>
        </header>
        <div class="grid">
          <figure><figcaption>1. Original</figcaption><img src="${r.thumbs.orig}" /></figure>
          <figure><figcaption>2. Detected Boundary</figcaption><img src="${r.thumbs.overlay}" /></figure>
          <figure><figcaption>3. Normal Scan (Rectified)</figcaption>${r.thumbs.warped ? `<img src="${r.thumbs.warped}" />` : '<div class="empty">No crop applied</div>'}</figure>
          <figure><figcaption>4. Orient / Dewarp</figcaption><div class="empty">orient=${r.orientation?.applied ? r.orientation.rotationDeg + '°' : '0°'}<br/>axis=${escHtml(r.orientation?.axis || 'n/a')}<br/>dewarp=${r.dewarp?.applied ? `yes (${(r.dewarp.bowRatio * 100).toFixed(2)}%)` : escHtml(r.dewarp?.skipReason || 'n/a')}</div></figure>
          <figure><figcaption>5. Enhanced Scan (${escHtml(r.enhancement?.profile || 'none')})</figcaption><img src="${r.thumbs.final}" /></figure>
          <figure><figcaption>6. Rendered PDF (pdfjs-dist)</figcaption><img src="${r.thumbs.pdf}" /></figure>
        </div>
      </section>
    `;
  }).join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>PrintHub Real-World Scanner Benchmark Report</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; margin: 24px; background: #f4f5f7; color: #1a1d21; }
  h1 { margin: 0 0 6px; }
  .sub { color: #555e6a; font-size: 14px; margin-bottom: 20px; }
  .note { background: #fff7ed; border: 1px solid #fdba74; color: #9a3412; padding: 12px 16px; border-radius: 8px; margin-bottom: 20px; font-size: 13px; }
  .card { background: #fff; border: 1px solid #dde1e7; border-radius: 12px; padding: 16px; margin-bottom: 20px; }
  .card h2 { margin: 0 0 8px; font-size: 16px; }
  .meta { display: flex; flex-wrap: wrap; gap: 12px; font-size: 13px; margin-bottom: 6px; }
  .stats { font-size: 12px; color: #555e6a; font-family: ui-monospace, monospace; margin-bottom: 12px; }
  .badge { padding: 2px 8px; border-radius: 99px; font-weight: 600; font-size: 12px; }
  .badge.enhanced { background: #dcfce7; color: #166534; }
  .badge.enhanced_no_crop { background: #e0f2fe; color: #075985; }
  .badge.already_good { background: #f3f4f6; color: #374151; }
  .badge.fallback_original { background: #fef3c7; color: #92400e; }
  .grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px; }
  @media (max-width: 1100px) { .grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
  figure { margin: 0; border: 1px solid #e5e7eb; border-radius: 8px; padding: 6px; background: #fafafa; }
  figcaption { font-size: 11px; font-weight: 600; color: #374151; margin-bottom: 6px; }
  figure img { width: 100%; height: auto; display: block; border-radius: 4px; background: #fff; }
  .empty { font-size: 11px; color: #6b7280; text-align: center; padding: 28px 6px; }
</style>
</head>
<body>
  <h1>PrintHub Real-World Scanner Benchmark Report</h1>
  <div class="sub">Generated ${escHtml(summary.generatedAt)} · Tuning: ${summary.tuningCount} · Held-out validation: ${summary.heldOutCount} · CSP violations: ${cspViolations.length} · External requests: ${externalRequests.length}</div>
  <div class="note"><strong>Honesty note:</strong> Currently ${summary.heldOutCount === 0 ? 'NO independent held-out real photos are present yet — only tuning image <code>real-notebook.jpg</code> was evaluated.' : `${summary.heldOutCount} independent held-out images evaluated.`} Drop consented/redacted real photos into <code>.tmp/real-benchmark/held-out/&lt;category&gt;/</code> and re-run <code>node scripts/run-real-benchmark.mjs</code>.</div>
  ${cardsHtml}
</body>
</html>`;

  fs.writeFileSync(path.join(BENCH_DIR, 'report.html'), html);
  console.log(JSON.stringify(summary, null, 2));
} finally {
  await browser.close();
  server.close();
}
