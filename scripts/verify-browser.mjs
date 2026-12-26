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

if (!executablePath) {
  throw new Error('No local Chromium/Chrome/Edge executable found.');
}

const SPIKE_HTML = `<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>M1 OpenCV Worker Spike</title></head>
  <body>
    <div id="worker-state">false</div>
    <button id="run-spike" type="button">Run</button>
    <button id="terminate-worker" type="button" disabled>Terminate</button>
    <div id="status-msg">Idle</div>
    <pre id="spike-output"></pre>
    <pre id="csp-output">None observed.</pre>
    <script type="module" src="/spike.js"></script>
  </body>
</html>`;

const SPIKE_JS = `
import { createOpenCvSpikeClient } from '/dist/index.js';
const stateEl = document.getElementById('worker-state');
const statusEl = document.getElementById('status-msg');
const outEl = document.getElementById('spike-output');
const cspEl = document.getElementById('csp-output');
const termBtn = document.getElementById('terminate-worker');
const csp = [];
window.addEventListener('securitypolicyviolation', (e) => {
  csp.push(e.effectiveDirective + ': ' + e.blockedURI);
  cspEl.textContent = csp.join('\\n');
});
const client = createOpenCvSpikeClient({ opencvJsUrl: '/smart-tools/opencv.js', timeoutMs: 30000 });
function sync() { stateEl.textContent = String(client.isWorkerActive()); termBtn.disabled = !client.isWorkerActive(); }
document.getElementById('run-spike').addEventListener('click', async () => {
  try {
    const r = await client.runProbe();
    sync();
    statusEl.textContent = 'Success in ' + r.totalMs + ' ms (required symbols OK: ' + r.allRequiredSymbolsAvailable + ')';
    outEl.textContent = JSON.stringify(r);
  } catch (e) {
    sync();
    statusEl.textContent = 'Failed: ' + (e && e.message ? e.message : String(e));
    outEl.textContent = JSON.stringify({ ok: false, error: String(e) });
  }
});
termBtn.addEventListener('click', () => { client.terminate(); sync(); });
sync();
`;

function startServer(cspHeader) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const p = (req.url || '/').split('?')[0];
      if (p === '/favicon.ico') { res.statusCode = 204; res.end(); return; }
      res.setHeader('Content-Security-Policy', cspHeader);
      res.setHeader('Cache-Control', 'no-store');
      if (p === '/') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(SPIKE_HTML); return; }
      if (p === '/spike.js') { res.setHeader('Content-Type', 'application/javascript; charset=utf-8'); res.end(SPIKE_JS); return; }
      if (p.startsWith('/dist/')) {
        const f = path.join(distDir, path.basename(p));
        if (!fs.existsSync(f)) { res.statusCode = 404; res.end('missing'); return; }
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        fs.createReadStream(f).pipe(res); return;
      }
      if (p.startsWith('/smart-tools/')) {
        const f = path.join(assetsDir, path.basename(p));
        if (!fs.existsSync(f)) { res.statusCode = 404; res.end('missing'); return; }
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        fs.createReadStream(f).pipe(res); return;
      }
      res.statusCode = 404; res.end('Not found');
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

const strictNoUnsafeEval =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self'; img-src 'self' blob: data:;";

const { server, url } = await startServer(strictNoUnsafeEval);
const browser = await chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });

try {
  const page = await browser.newPage();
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
  const workerBefore = await page.textContent('#worker-state');
  const opencvRequestsBefore = requests.filter((u) => u.includes('opencv'));

  await page.click('#run-spike');
  await page.waitForFunction(() => {
    const el = document.getElementById('status-msg');
    return el && (el.textContent.startsWith('Success') || el.textContent.startsWith('Failed'));
  }, { timeout: 25_000 });

  const statusText = await page.textContent('#status-msg');
  const spikeOutput = JSON.parse((await page.textContent('#spike-output')) || '{}');
  const workerAfterRun = await page.textContent('#worker-state');
  let workerAfterTerminate = 'n/a';
  if (workerAfterRun === 'true') {
    await page.click('#terminate-worker');
    workerAfterTerminate = await page.textContent('#worker-state');
  }

  console.log(JSON.stringify({
    chromeVersion: browser.version(),
    workerBefore,
    opencvRequestsBefore,
    externalRequests,
    statusText,
    workerAfterRun,
    workerAfterTerminate,
    consoleErrors,
    pageErrors,
    cspWarnings: spikeOutput.cspWarnings || [],
    syntheticOp: spikeOutput.syntheticOp,
  }, null, 2));

  const failures = [];
  if (workerBefore !== 'false') failures.push('Worker started before user click');
  if (opencvRequestsBefore.length !== 0) failures.push('OpenCV loaded before user click');
  if (externalRequests.length !== 0) failures.push('External requests made');
  if (consoleErrors.length !== 0 || pageErrors.length !== 0) failures.push('Console/page errors');
  if (!spikeOutput?.ok || !spikeOutput?.allRequiredSymbolsAvailable) failures.push('Spike failed or missing symbols');
  if ((spikeOutput?.cspWarnings || []).length !== 0) failures.push('CSP warnings present');
  if (spikeOutput?.syntheticOp?.contoursFound !== 1 || spikeOutput?.syntheticOp?.largestQuadVertices !== 4) failures.push('Synthetic op mismatch');
  if (workerAfterTerminate !== 'false') failures.push('Worker did not terminate');

  if (failures.length > 0) {
    console.error('BROWSER VERIFICATION FAILED:', failures);
    process.exitCode = 1;
  } else {
    console.log('BROWSER VERIFICATION PASSED (strict CSP, zero warnings, real OpenCV ops verified).');
  }
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
