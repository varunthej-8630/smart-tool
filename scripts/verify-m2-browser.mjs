import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'dist');
const executablePath = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));

if (!executablePath) throw new Error('No local Chrome/Chromium executable found.');

const TEST_HTML = `<!doctype html>
<html>
<head><meta charset="utf-8"><title>M2 Browser Pixel Orientation Test</title></head>
<body>
<script type="module" src="/test-m2.js"></script>
</body>
</html>`;

const TEST_JS = `
import {
  prepareImageForProcessing,
  injectExifOrientationIntoJpeg,
  resetBrowserExifProbeCache,
  isSmartToolsError,
} from '/dist/index.js';

function classifyColor(r, g, b) {
  if (r > 170 && g < 90 && b < 90) return 'RED';
  if (g > 170 && r < 90 && b < 90) return 'GREEN';
  if (b > 170 && r < 90 && g < 110) return 'BLUE';
  if (r > 190 && g > 190 && b > 190) return 'WHITE';
  return 'OTHER(' + r + ',' + g + ',' + b + ')';
}

function sampleCornerColors(buf) {
  const w = buf.width;
  const h = buf.height;
  const padX = Math.max(2, Math.floor(w * 0.12));
  const padY = Math.max(2, Math.floor(h * 0.12));
  function at(x, y) {
    const i = (y * w + x) * 4;
    return classifyColor(buf.rgba[i], buf.rgba[i + 1], buf.rgba[i + 2]);
  }
  return {
    tl: at(padX, padY),
    tr: at(w - 1 - padX, padY),
    bl: at(padX, h - 1 - padY),
    br: at(w - 1 - padX, h - 1 - padY),
  };
}

async function makeAsymmetricJpegBytes(w, h) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  // TL=Red, TR=Green, BL=Blue, BR=White
  ctx.fillStyle = '#ff0000'; ctx.fillRect(0, 0, w / 2, h / 2);
  ctx.fillStyle = '#00ff00'; ctx.fillRect(w / 2, 0, w / 2, h / 2);
  ctx.fillStyle = '#0000ff'; ctx.fillRect(0, h / 2, w / 2, h / 2);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(w / 2, h / 2, w / 2, h / 2);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.98 });
  c.width = 0; c.height = 0;
  return new Uint8Array(await blob.arrayBuffer());
}

const EXPECTED = {
  1: { tl: 'RED',   tr: 'GREEN', bl: 'BLUE',  br: 'WHITE', w: 64, h: 48 },
  2: { tl: 'GREEN', tr: 'RED',   bl: 'WHITE', br: 'BLUE',  w: 64, h: 48 },
  3: { tl: 'WHITE', tr: 'BLUE',  bl: 'GREEN', br: 'RED',   w: 64, h: 48 },
  4: { tl: 'BLUE',  tr: 'WHITE', bl: 'RED',   br: 'GREEN', w: 64, h: 48 },
  5: { tl: 'RED',   tr: 'BLUE',  bl: 'GREEN', br: 'WHITE', w: 48, h: 64 },
  6: { tl: 'BLUE',  tr: 'RED',   bl: 'WHITE', br: 'GREEN', w: 48, h: 64 },
  7: { tl: 'WHITE', tr: 'GREEN', bl: 'BLUE',  br: 'RED',   w: 48, h: 64 },
  8: { tl: 'GREEN', tr: 'WHITE', bl: 'RED',   br: 'BLUE',  w: 48, h: 64 },
};

window.__runM2Tests = async function () {
  const cspViolations = [];
  window.addEventListener('securitypolicyviolation', (e) => {
    cspViolations.push(e.effectiveDirective + ': ' + e.blockedURI);
  });

  const report = { orientations: [], missingExif: null, transparency: null, scaling: null, bytePreservation: null, errors: null, cspViolations };
  const baseBytes = await makeAsymmetricJpegBytes(64, 48);

  resetBrowserExifProbeCache();
  for (const endianness of ['big', 'little']) {
    for (let ori = 1; ori <= 8; ori++) {
      const jpgBytes = injectExifOrientationIntoJpeg(baseBytes, ori, endianness);
      const originalSnapshot = jpgBytes.slice();
      const file = new File([jpgBytes], 'asym-' + ori + '-' + endianness + '.jpg', { type: 'image/jpeg' });
      const prepared = await prepareImageForProcessing(file);
      const corners = sampleCornerColors(prepared.working);
      const exp = EXPECTED[ori];
      const afterBytes = new Uint8Array(await prepared.originalFile.arrayBuffer());
      const bytesIntact = afterBytes.length === originalSnapshot.length && afterBytes.every((v, i) => v === originalSnapshot[i]);
      const ok =
        corners.tl === exp.tl &&
        corners.tr === exp.tr &&
        corners.bl === exp.bl &&
        corners.br === exp.br &&
        prepared.working.width === exp.w &&
        prepared.working.height === exp.h &&
        bytesIntact;
      report.orientations.push({
        ori, endianness, ok,
        method: prepared.orientationMethod,
        dims: [prepared.working.width, prepared.working.height],
        expectedDims: [exp.w, exp.h],
        corners, expectedCorners: { tl: exp.tl, tr: exp.tr, bl: exp.bl, br: exp.br },
        bytesIntact,
      });
    }
  }

  // Missing EXIF test
  const missingFile = new File([baseBytes], 'plain.jpg', { type: 'image/jpeg' });
  const missingRes = await prepareImageForProcessing(missingFile);
  report.missingExif = {
    exifFound: missingRes.metadata.exif.found,
    corners: sampleCornerColors(missingRes.working),
    warningCodes: missingRes.warnings.map((w) => w.code),
  };

  // Transparent PNG flattening onto solid white
  const tc = new OffscreenCanvas(32, 32);
  const tctx = tc.getContext('2d');
  tctx.clearRect(0, 0, 32, 32);
  tctx.fillStyle = 'rgba(255, 0, 0, 0.5)';
  tctx.fillRect(16, 0, 16, 32);
  const pngBlob = await tc.convertToBlob({ type: 'image/png' });
  tc.width = 0; tc.height = 0;
  const pngRes = await prepareImageForProcessing(new File([pngBlob], 'transparent.png', { type: 'image/png' }));
  const pLeft = [pngRes.working.rgba[0], pngRes.working.rgba[1], pngRes.working.rgba[2], pngRes.working.rgba[3]];
  const rightIdx = (16 * 32 + 24) * 4;
  const pRight = [pngRes.working.rgba[rightIdx], pngRes.working.rgba[rightIdx + 1], pngRes.working.rgba[rightIdx + 2], pngRes.working.rgba[rightIdx + 3]];
  report.transparency = {
    pngHasAlphaChannel: pngRes.metadata.pngHasAlphaChannel,
    flattenedTransparency: pngRes.flattenedTransparency,
    transparentPixelOut: pLeft,
    semiRedOverWhiteOut: pRight,
  };

  // Scaling & no-upscaling test (3000x2000 -> working 2480x1653, proxy 1024x683)
  const sc = new OffscreenCanvas(3000, 2000);
  const sctx = sc.getContext('2d');
  sctx.fillStyle = '#ffffff'; sctx.fillRect(0, 0, 3000, 2000);
  const bigPng = await sc.convertToBlob({ type: 'image/png' });
  sc.width = 0; sc.height = 0;
  const bigRes = await prepareImageForProcessing(new File([bigPng], 'large.png', { type: 'image/png' }), {
    limits: { deviceClass: 'desktop' },
  });
  report.scaling = {
    largeWorking: [bigRes.working.width, bigRes.working.height],
    largeProxy: [bigRes.proxy.width, bigRes.proxy.height],
    smallWorking: [missingRes.working.width, missingRes.working.height],
    smallProxy: [missingRes.proxy.width, missingRes.proxy.height],
  };

  // Original byte preservation check
  const origCheck = new Uint8Array(await missingRes.originalFile.arrayBuffer());
  report.bytePreservation = origCheck.length === baseBytes.length && origCheck.every((v, i) => v === baseBytes[i]);

  // Distinct error tests (spoofed format & aborted)
  let spoofErr = null;
  try {
    await prepareImageForProcessing(new File([new TextEncoder().encode('not a jpeg')], 'fake.jpg', { type: 'image/jpeg' }));
  } catch (e) {
    spoofErr = isSmartToolsError(e) ? { code: e.code, category: e.category } : String(e);
  }
  const ac = new AbortController();
  ac.abort();
  let abortErr = null;
  try {
    await prepareImageForProcessing(missingFile, { signal: ac.signal });
  } catch (e) {
    abortErr = isSmartToolsError(e) ? { code: e.code, category: e.category } : String(e);
  }
  report.errors = { spoofErr, abortErr };

  return report;
};
`;

const STRICT_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' blob: data:;";

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/favicon.ico') {
    res.statusCode = 204;
    res.end();
    return;
  }
  if (p === '/') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', STRICT_CSP);
    res.end(TEST_HTML);
    return;
  }
  if (p === '/test-m2.js') {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Security-Policy', STRICT_CSP);
    res.end(TEST_JS);
    return;
  }
  if (p.startsWith('/dist/')) {
    const filePath = path.join(distDir, path.basename(p));
    if (!fs.existsSync(filePath)) {
      res.statusCode = 404;
      res.end('Not found');
      return;
    }
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Content-Security-Policy', STRICT_CSP);
    fs.createReadStream(filePath).pipe(res);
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
  const report = await page.evaluate(() => window.__runM2Tests());

  console.log(JSON.stringify({ chromeVersion: browser.version(), externalRequests, consoleErrors, pageErrors, report }, null, 2));

  const failures = [];
  for (const o of report.orientations) {
    if (!o.ok) failures.push(`EXIF orientation ${o.ori} (${o.endianness}) mismatch: got ${JSON.stringify(o.corners)} dims=${o.dims}`);
  }
  if (report.missingExif.corners.tl !== 'RED' || report.missingExif.exifFound !== false) failures.push('Missing EXIF test failed');
  const tp = report.transparency.transparentPixelOut;
  if (tp[0] !== 255 || tp[1] !== 255 || tp[2] !== 255 || tp[3] !== 255) failures.push(`Transparent pixel not white: ${tp}`);
  const sr = report.transparency.semiRedOverWhiteOut;
  if (sr[0] < 245 || sr[1] < 115 || sr[1] > 140 || sr[2] < 115 || sr[2] > 140 || sr[3] !== 255) {
    failures.push(`Semi-transparent red over white incorrect: ${sr}`);
  }
  if (report.scaling.largeWorking[0] !== 2480 || report.scaling.largeWorking[1] !== 1653) failures.push(`Large working scale mismatch: ${report.scaling.largeWorking}`);
  if (report.scaling.largeProxy[0] !== 1024 || report.scaling.largeProxy[1] !== 683) failures.push(`Large proxy scale mismatch: ${report.scaling.largeProxy}`);
  if (report.scaling.smallWorking[0] !== 64 || report.scaling.smallWorking[1] !== 48) failures.push(`Small image was upscaled: ${report.scaling.smallWorking}`);
  if (!report.bytePreservation) failures.push('Original bytes were mutated');
  if (report.errors.spoofErr?.code !== 'UNSUPPORTED_FORMAT' || report.errors.spoofErr?.category !== 'unsupported') failures.push('Spoofed error mismatch');
  if (report.errors.abortErr?.code !== 'ABORTED' || report.errors.abortErr?.category !== 'cancelled') failures.push('Abort error mismatch');
  if (externalRequests.length > 0) failures.push(`External requests: ${externalRequests.join(', ')}`);
  if (report.cspViolations.length > 0) failures.push(`CSP violations: ${report.cspViolations.join(', ')}`);
  if (consoleErrors.length > 0 || pageErrors.length > 0) failures.push(`Browser errors: ${[...consoleErrors, ...pageErrors].join('; ')}`);

  if (failures.length > 0) {
    console.error('M2 BROWSER VERIFICATION FAILED:', failures);
    process.exitCode = 1;
  } else {
    console.log('M2 BROWSER VERIFICATION PASSED (all 16 EXIF pixel-orientation cases + transparency + scaling + errors + byte preservation).');
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
