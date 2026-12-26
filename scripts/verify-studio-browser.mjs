import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { PDFDocument, rgb } from 'pdf-lib';

const root = path.resolve(import.meta.dirname, '..');
const demoDist = path.join(root, 'demo', 'dist');
const shotDir = path.join(root, '.tmp', 'studio-screenshots');
const sampleDir = path.join(root, '.tmp', 'studio-samples');
fs.mkdirSync(shotDir, { recursive: true });
fs.mkdirSync(sampleDir, { recursive: true });

const executablePath = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].find((p) => fs.existsSync(p));
if (!executablePath) throw new Error('No local Chrome/Edge executable found.');

// Strict production CSP — identical to vercel.json and demo/vite.config.ts
const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:;";

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
};

const server = http.createServer((req, res) => {
  const p = (req.url || '/').split('?')[0];
  if (p === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
  const rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const f = path.join(demoDist, rel);
  if (!f.startsWith(demoDist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) {
    res.statusCode = 404;
    res.end('Not found');
    return;
  }
  res.setHeader('Content-Type', MIME[path.extname(f)] || 'application/octet-stream');
  res.setHeader('Content-Security-Policy', PRODUCTION_CSP);
  fs.createReadStream(f).pipe(res);
});

async function makeSyntheticJpeg(page, opts) {
  const dataUrl = await page.evaluate((o) => {
    const c = document.createElement('canvas');
    c.width = o.width;
    c.height = o.height;
    const ctx = c.getContext('2d');
    ctx.fillStyle = o.bg || '#3d4554';
    ctx.fillRect(0, 0, c.width, c.height);

    if (o.kind === 'document') {
      // Desk texture noise
      for (let i = 0; i < 1600; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.04)';
        ctx.fillRect((i * 73) % c.width, (i * 197) % c.height, 4, 4);
      }
      // Tilted white sheet with uneven lighting gradient
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(o.width * 0.14, o.height * 0.11);
      ctx.lineTo(o.width * 0.87, o.height * 0.14);
      ctx.lineTo(o.width * 0.90, o.height * 0.89);
      ctx.lineTo(o.width * 0.11, o.height * 0.86);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, 0, o.width, o.height);
      grad.addColorStop(0, '#f5f5f2');
      grad.addColorStop(1, '#c9cbd0');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.clip();
      ctx.fillStyle = '#1b2030';
      ctx.font = 'bold 34px sans-serif';
      ctx.fillText('DOCPREP SAMPLE DOCUMENT', o.width * 0.2, o.height * 0.26);
      ctx.font = '20px sans-serif';
      for (let line = 0; line < 14; line++) {
        ctx.fillStyle = line % 5 === 0 ? '#1d4ed8' : '#2a303f';
        ctx.fillText(
          `Sample line ${line + 1}: clear local browser scanning verification.`,
          o.width * 0.2,
          o.height * 0.34 + line * 36,
        );
      }
      ctx.restore();
    } else if (o.kind === 'id') {
      ctx.fillStyle = o.accent || '#2563eb';
      ctx.fillRect(20, 20, c.width - 40, 70);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 28px sans-serif';
      ctx.fillText(o.title || 'SAMPLE ID CARD', 40, 65);
      ctx.fillStyle = '#1f2937';
      ctx.font = '22px sans-serif';
      ctx.fillText(o.line1 || 'NAME: DUMMY USER', 40, 140);
      ctx.fillText(o.line2 || 'ID: DEMO-0000-1234', 40, 180);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(c.width - 170, 115, 130, 160);
      ctx.fillStyle = '#475569';
      ctx.font = '16px sans-serif';
      ctx.fillText('PHOTO', c.width - 135, 200);
    } else if (o.kind === 'photo') {
      const g = ctx.createLinearGradient(0, 0, c.width, c.height);
      g.addColorStop(0, o.c1);
      g.addColorStop(1, o.c2);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = 'rgba(255,255,255,0.28)';
      ctx.beginPath();
      ctx.arc(c.width * 0.5, c.height * 0.5, Math.min(c.width, c.height) * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 48px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(o.label, c.width * 0.5, c.height * 0.54);
    }
    return c.toDataURL('image/jpeg', o.quality ?? 0.94);
  }, opts);
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

function derLen(len) {
  if (len < 0x80) return Uint8Array.of(len);
  const bytes = [];
  let v = len;
  while (v > 0) { bytes.unshift(v & 0xff); v >>= 8; }
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}
function derConcat(...parts) {
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}
function derTlv(tag, ...parts) {
  const body = derConcat(...parts);
  return derConcat(Uint8Array.of(tag), derLen(body.length), body);
}
function derOid(oid) {
  const arcs = oid.split('.').map(Number);
  const body = [arcs[0] * 40 + arcs[1]];
  for (let i = 2; i < arcs.length; i++) {
    let n = arcs[i];
    const enc = [n & 0x7f];
    n >>= 7;
    while (n > 0) { enc.unshift(0x80 | (n & 0x7f)); n >>= 7; }
    body.push(...enc);
  }
  return derTlv(0x06, Uint8Array.from(body));
}

async function createSyntheticSignedPdfBytes() {
  const kp = await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  );
  const spki = new Uint8Array(await crypto.subtle.exportKey('spki', kp.publicKey));
  const cn = (val) => derTlv(0x30, derTlv(0x31, derTlv(0x30, derOid('2.5.4.3'), derTlv(0x0c, new TextEncoder().encode(val)))));
  const validity = derTlv(0x30, derTlv(0x17, new TextEncoder().encode('250101000000Z')), derTlv(0x17, new TextEncoder().encode('300101000000Z')));
  const rsaSha256Alg = derTlv(0x30, derOid('1.2.840.113549.1.1.11'), derTlv(0x05));
  const sha256Alg = derTlv(0x30, derOid('2.16.840.1.101.3.4.2.1'), derTlv(0x05));
  const tbs = derTlv(0x30, derTlv(0xa0, derTlv(0x02, Uint8Array.of(2))), derTlv(0x02, Uint8Array.of(1)), rsaSha256Alg, cn('DocPrep Demo CA'), validity, cn('Demo Synthetic Signer'), spki);
  const certSig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, tbs));
  const cert = derTlv(0x30, tbs, rsaSha256Alg, derTlv(0x03, Uint8Array.of(0), certSig));
  const enc = new TextEncoder();
  const placeholderLen = 4096;
  const o1 = '1 0 obj << /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] /SigFlags 3 >> >> endobj\n';
  const o2 = '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n';
  const o3 = '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 420 260] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> /Annots [5 0 R] >> endobj\n';
  const o5 = '5 0 obj << /Type /Annot /Subtype /Widget /FT /Sig /T (Signature1) /Rect [0 0 0 0] /P 3 0 R /V 4 0 R >> endobj\n';
  const streamBody = 'BT /F1 18 Tf 36 180 Td (DocPrep Studio - Signed Sample PDF) Tj 0 -30 Td /F1 12 Tf (Cryptographically signed with synthetic RSA-2048/SHA-256 key.) Tj 0 -22 Td (Offline verification reports valid_untrusted honestly.) Tj ET';
  const o6 = `6 0 obj << /Length ${streamBody.length} >> stream\n${streamBody}\nendstream endobj\n`;
  const o7 = '7 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n';
  const o4Prefix = '4 0 obj << /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /Name (Demo Synthetic Signer) /Reason (Studio Verification) /Location (Local) /ByteRange [0000000000 0000000000 0000000000 0000000000] /Contents <';
  const o4Suffix = '> >> endobj\n';

  const hdr = '%PDF-1.4\n';
  const offsets = [];
  let cursor = hdr.length;
  offsets[1] = cursor; cursor += o1.length;
  offsets[2] = cursor; cursor += o2.length;
  offsets[3] = cursor; cursor += o3.length;
  offsets[5] = cursor; cursor += o5.length;
  offsets[6] = cursor; cursor += o6.length;
  offsets[7] = cursor; cursor += o7.length;
  offsets[4] = cursor;
  const baseHeader = hdr + o1 + o2 + o3 + o5 + o6 + o7 + o4Prefix;
  const xrefStart = baseHeader.length + placeholderLen + o4Suffix.length;
  const pad10 = (n) => String(n).padStart(10, '0');
  const xref =
    'xref\n0 8\n' +
    '0000000000 65535 f \n' +
    `${pad10(offsets[1])} 00000 n \n` +
    `${pad10(offsets[2])} 00000 n \n` +
    `${pad10(offsets[3])} 00000 n \n` +
    `${pad10(offsets[4])} 00000 n \n` +
    `${pad10(offsets[5])} 00000 n \n` +
    `${pad10(offsets[6])} 00000 n \n` +
    `${pad10(offsets[7])} 00000 n \n` +
    `trailer << /Size 8 /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  const fullPlaceholder = baseHeader + '0'.repeat(placeholderLen) + o4Suffix + xref;
  const pdfBytes = enc.encode(fullPlaceholder);
  const contentsLtIdx = baseHeader.length - 1;
  const contentsGtIdx = contentsLtIdx + 1 + placeholderLen;
  const br0 = 0, br1 = contentsLtIdx, br2 = contentsGtIdx + 1, br3 = pdfBytes.length - br2;
  const brStr = `[${pad10(br0)} ${pad10(br1)} ${pad10(br2)} ${pad10(br3)}]`;
  pdfBytes.set(enc.encode(brStr), fullPlaceholder.indexOf('[0000000000'));
  const signedBytes = derConcat(pdfBytes.subarray(br0, br0 + br1), pdfBytes.subarray(br2, br2 + br3));
  const msgDigest = new Uint8Array(await crypto.subtle.digest('SHA-256', signedBytes));
  const signedAttrs = derTlv(
    0x31,
    derTlv(0x30, derOid('1.2.840.113549.1.9.3'), derTlv(0x31, derOid('1.2.840.113549.1.7.1'))),
    derTlv(0x30, derOid('1.2.840.113549.1.9.4'), derTlv(0x31, derTlv(0x04, msgDigest))),
  );
  const cmsSig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, signedAttrs));
  const saBody = signedAttrs.subarray(signedAttrs[1] < 0x80 ? 2 : 2 + (signedAttrs[1] & 0x7f));
  const signerInfo = derTlv(0x30, derTlv(0x02, Uint8Array.of(1)), derTlv(0x30, cn('DocPrep Demo CA'), derTlv(0x02, Uint8Array.of(1))), sha256Alg, derTlv(0xa0, saBody), rsaSha256Alg, derTlv(0x04, cmsSig));
  const signedData = derTlv(0x30, derTlv(0x02, Uint8Array.of(1)), derTlv(0x31, sha256Alg), derTlv(0x30, derOid('1.2.840.113549.1.7.1')), derTlv(0xa0, cert), derTlv(0x31, signerInfo));
  const contentInfo = derTlv(0x30, derOid('1.2.840.113549.1.7.2'), derTlv(0xa0, signedData));
  const hex = Array.from(contentInfo, (b) => b.toString(16).padStart(2, '0')).join('').padEnd(placeholderLen, '0');
  pdfBytes.set(enc.encode(hex), contentsLtIdx + 1);
  return Buffer.from(pdfBytes);
}

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });

const report = {
  cspViolations: [],
  consoleErrors: [],
  pageErrors: [],
  externalRequests: [],
  opencvLoadedBeforeClick: false,
  responsiveOverflow: {},
  tools: {},
};

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();

  const origin = new URL(baseUrl).origin;
  const requestedUrls = [];
  page.on('request', (req) => {
    const u = req.url();
    requestedUrls.push(u);
    if (u.startsWith('http://') || u.startsWith('https://')) {
      if (!u.startsWith(origin)) report.externalRequests.push(u);
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') report.consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => report.pageErrors.push(String(err)));
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push({
        directive: e.violatedDirective,
        effectiveDirective: e.effectiveDirective,
        blockedURI: e.blockedURI,
      });
    });
  });

  // 1. Dashboard + Theme + Lazy-load verification
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-tool-card="scanner"]');
  report.opencvLoadedBeforeClick = requestedUrls.some((u) => u.includes('opencv.js'));
  if (report.opencvLoadedBeforeClick) throw new Error('OpenCV loaded before explicit user click!');

  await page.screenshot({ path: path.join(shotDir, '01-dashboard-light.png'), fullPage: true });
  await page.click('button[aria-label*="dark"]');
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(shotDir, '02-dashboard-dark.png'), fullPage: true });
  await page.click('button[aria-label*="light"]');
  await page.waitForTimeout(150);

  // Responsive overflow checks (320, 360, 390, 1280)
  for (const w of [320, 360, 390, 1280]) {
    await page.setViewportSize({ width: w, height: 844 });
    await page.waitForTimeout(120);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    report.responsiveOverflow[w] = overflow;
    if (w === 390) {
      await page.screenshot({ path: path.join(shotDir, '03-dashboard-mobile-390.png'), fullPage: true });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // Prepare synthetic assets
  const docJpg = await makeSyntheticJpeg(page, { kind: 'document', width: 960, height: 1280, bg: '#2f3744' });
  const idFrontJpg = await makeSyntheticJpeg(page, { kind: 'id', width: 856, height: 540, bg: '#eef2ff', accent: '#4f46e5', title: 'SAMPLE ID — FRONT', line1: 'NAME: DUMMY CITIZEN', line2: 'NO: 0000 0000 0000' });
  const idBackJpg = await makeSyntheticJpeg(page, { kind: 'id', width: 856, height: 540, bg: '#f8fafc', accent: '#0f766e', title: 'SAMPLE ID — BACK', line1: 'ADDR: 123 SAMPLE STREET', line2: 'CITY: DEMO CITY 500001' });
  const photoFiles = [];
  const palette = [['#4f46e5', '#7c3aed'], ['#2563eb', '#06b6d4'], ['#059669', '#10b981'], ['#d97706', '#f59e0b'], ['#dc2626', '#ec4899']];
  for (let i = 0; i < 5; i++) {
    const buf = await makeSyntheticJpeg(page, { kind: 'photo', width: 900, height: 675, c1: palette[i][0], c2: palette[i][1], label: `Photo ${i + 1}`, quality: 0.92 });
    const fp = path.join(sampleDir, `photo-${i + 1}.jpg`);
    fs.writeFileSync(fp, buf);
    photoFiles.push(fp);
  }
  const docPath = path.join(sampleDir, 'synthetic-doc.jpg');
  const idFrontPath = path.join(sampleDir, 'synthetic-id-front.jpg');
  const idBackPath = path.join(sampleDir, 'synthetic-id-back.jpg');
  fs.writeFileSync(docPath, docJpg);
  fs.writeFileSync(idFrontPath, idFrontJpg);
  fs.writeFileSync(idBackPath, idBackJpg);

  // Heavy multi-image PDF for Optimizer
  const bigDoc = await PDFDocument.create();
  for (let i = 0; i < 2; i++) {
    const p = bigDoc.addPage([595.28, 841.89]);
    const bigJpg = await makeSyntheticJpeg(page, { kind: 'document', width: 1600, height: 2200, bg: '#374151', quality: 0.98 });
    const img = await bigDoc.embedJpg(bigJpg);
    p.drawImage(img, { x: 24, y: 24, width: 547, height: 793 });
    p.drawText(`Vector text preserved page ${i + 1}`, { x: 36, y: 820, size: 12, color: rgb(0.1, 0.1, 0.2) });
  }
  const bigPdfPath = path.join(sampleDir, 'heavy-sample.pdf');
  fs.writeFileSync(bigPdfPath, await bigDoc.save({ useObjectStreams: false }));

  // Small 2-page PDFs for Utilities merge
  const mkPdf = async (label, count) => {
    const d = await PDFDocument.create();
    for (let i = 0; i < count; i++) {
      const p = d.addPage([595.28, 841.89]);
      p.drawText(`${label} - Page ${i + 1}`, { x: 80, y: 720, size: 24, color: rgb(0.15, 0.2, 0.45) });
    }
    return Buffer.from(await d.save());
  };
  const pdfAPath = path.join(sampleDir, 'merge-a.pdf');
  const pdfBPath = path.join(sampleDir, 'merge-b.pdf');
  fs.writeFileSync(pdfAPath, await mkPdf('Document A', 2));
  fs.writeFileSync(pdfBPath, await mkPdf('Document B', 2));

  // Signed PDF for Signature Validator
  const signedPdfPath = path.join(sampleDir, 'synthetic-signed.pdf');
  fs.writeFileSync(signedPdfPath, await createSyntheticSignedPdfBytes());

  // 2. Test Smart Scanner
  await page.click('[data-tool-card="scanner"]');
  await page.waitForSelector('h1:has-text("Smart Scanner")');
  await page.setInputFiles('input[type="file"][multiple]', docPath);
  await page.waitForSelector('button:has-text("Enhance Document")');
  await page.click('button:has-text("Enhance Document")');
  await page.waitForSelector('a:has-text("Download PDF")', { timeout: 25000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shotDir, '04-scanner-wipe.png'), fullPage: true });
  const scannerAlert = await page.locator('.st-alert').first().innerText();
  const dlScanPromise = page.waitForEvent('download');
  await page.click('a:has-text("Download PDF")');
  const dlScan = await dlScanPromise;
  await dlScan.saveAs(path.join(sampleDir, 'out-smart-scan.pdf'));
  report.tools.scanner = { passed: true, statusText: scannerAlert, outPdfBytes: fs.statSync(path.join(sampleDir, 'out-smart-scan.pdf')).size };

  // 3. Test PDF Optimizer
  await page.click('button:has-text("All tools")');
  await page.click('[data-tool-card="optimizer"]');
  await page.waitForSelector('h1:has-text("PDF Optimizer")');
  await page.setInputFiles('input[type="file"]', bigPdfPath);
  await page.waitForSelector('button:has-text("Optimize PDF")', { timeout: 15000 });
  await page.click('button:has-text("Small")');
  await page.click('button:has-text("Optimize PDF")');
  await page.waitForSelector('a:has-text("Download PDF")', { timeout: 25000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(shotDir, '05-optimizer.png'), fullPage: true });
  const dlOptPromise = page.waitForEvent('download');
  await page.click('a:has-text("Download PDF")');
  const dlOpt = await dlOptPromise;
  await dlOpt.saveAs(path.join(sampleDir, 'out-optimized.pdf'));
  const origBig = fs.statSync(bigPdfPath).size;
  const optSize = fs.statSync(path.join(sampleDir, 'out-optimized.pdf')).size;
  report.tools.optimizer = { passed: optSize < origBig, originalBytes: origBig, optimizedBytes: optSize, reductionPct: Number((((origBig - optSize) / origBig) * 100).toFixed(1)) };

  // 4. Test Signature Validator (genuine RSA-SHA256 CMS -> valid_untrusted)
  await page.click('button:has-text("All tools")');
  await page.click('[data-tool-card="signatures"]');
  await page.waitForSelector('h1:has-text("Signature Validator")');
  await page.setInputFiles('input[type="file"]', signedPdfPath);
  await page.waitForSelector('text=Demo Synthetic Signer', { timeout: 15000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shotDir, '06-signature-validator.png'), fullPage: true });
  const sigText = await page.locator('.st-panel').nth(1).innerText();
  report.tools.signatures = {
    passed: /untrusted|unknown|valid/i.test(sigText) && /trust|revocation/i.test(sigText) && !/legally valid & trusted/i.test(sigText),
    containsHonestDisclaimer: /offline|revocation|trust/i.test(sigText),
  };

  // 5. Test ID Copy Maker
  await page.click('button:has-text("All tools")');
  await page.click('[data-tool-card="id-copy"]');
  await page.waitForSelector('h1:has-text("ID Copy Maker")');
  const idInputs = page.locator('input[type="file"]');
  await idInputs.nth(0).setInputFiles(idFrontPath);
  await idInputs.nth(1).setInputFiles(idBackPath);
  await page.waitForSelector('button:has-text("Create ID Copy PDF")');
  await page.click('button:has-text("Create ID Copy PDF")');
  await page.waitForSelector('a:has-text("Download PDF")', { timeout: 25000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shotDir, '07-id-copy.png'), fullPage: true });
  const dlIdPromise = page.waitForEvent('download');
  await page.click('a:has-text("Download PDF")');
  const dlId = await dlIdPromise;
  await dlId.saveAs(path.join(sampleDir, 'out-id-copy.pdf'));
  report.tools.idCopy = { passed: true, outPdfBytes: fs.statSync(path.join(sampleDir, 'out-id-copy.pdf')).size };

  // 6. Test Photo Collage Sheet (5 photos on 4-up -> 2 pages)
  await page.click('button:has-text("All tools")');
  await page.click('[data-tool-card="collage"]');
  await page.waitForSelector('h1:has-text("Photo Collage Sheet")');
  await page.setInputFiles('input[type="file"]', photoFiles);
  await page.waitForSelector('text=2 page(s)', { timeout: 15000 });
  await page.click('button:has-text("Export Photo Sheet PDF")');
  await page.waitForSelector('a:has-text("Download PDF")', { timeout: 25000 });
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(shotDir, '08-photo-collage.png'), fullPage: true });
  const dlColPromise = page.waitForEvent('download');
  await page.click('a:has-text("Download PDF")');
  const dlCol = await dlColPromise;
  await dlCol.saveAs(path.join(sampleDir, 'out-photo-collage.pdf'));
  const colDoc = await PDFDocument.load(fs.readFileSync(path.join(sampleDir, 'out-photo-collage.pdf')));
  report.tools.collage = { passed: colDoc.getPageCount() === 2, pageCount: colDoc.getPageCount(), outPdfBytes: fs.statSync(path.join(sampleDir, 'out-photo-collage.pdf')).size };

  // 7. Test PDF Utilities (Merge 2 PDFs -> 4 pages)
  await page.click('button:has-text("All tools")');
  await page.click('[data-tool-card="utilities"]');
  await page.waitForSelector('h1:has-text("PDF Utilities")');
  await page.locator('.st-seg button:has-text("Merge PDFs")').click();
  await page.setInputFiles('input[type="file"]', [pdfAPath, pdfBPath]);
  await page.waitForSelector('.st-panel:nth-of-type(2) button.st-btn-primary:not([disabled])', { timeout: 15000 });
  await page.locator('.st-panel:nth-of-type(2) button.st-btn-primary').click();
  await page.waitForSelector('a:has-text("Download PDF")', { timeout: 20000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shotDir, '09-pdf-utilities.png'), fullPage: true });
  const dlUtilPromise = page.waitForEvent('download');
  await page.click('a:has-text("Download PDF")');
  const dlUtil = await dlUtilPromise;
  await dlUtil.saveAs(path.join(sampleDir, 'out-merged.pdf'));
  const utilDoc = await PDFDocument.load(fs.readFileSync(path.join(sampleDir, 'out-merged.pdf')));
  report.tools.utilities = { passed: utilDoc.getPageCount() === 4, pageCount: utilDoc.getPageCount(), outPdfBytes: fs.statSync(path.join(sampleDir, 'out-merged.pdf')).size };

  report.cspViolations = await page.evaluate(() => window.__cspViolations);
} finally {
  await browser.close();
  server.close();
}

console.log(JSON.stringify(report, null, 2));

const anyOverflow = Object.values(report.responsiveOverflow).some((v) => v > 1);
const anyToolFail = Object.values(report.tools).some((t) => !t.passed);
if (
  report.cspViolations.length > 0 ||
  report.consoleErrors.length > 0 ||
  report.pageErrors.length > 0 ||
  report.externalRequests.length > 0 ||
  report.opencvLoadedBeforeClick ||
  anyOverflow ||
  anyToolFail
) {
  process.exit(1);
}
console.log('STUDIO BROWSER VERIFICATION PASSED (all 6 tools, strict CSP, zero external requests, responsive 320-1280px).');
