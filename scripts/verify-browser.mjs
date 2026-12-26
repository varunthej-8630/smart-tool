import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '..');
const distDir = path.join(root, 'demo', 'dist');

const CHROME_CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];

const executablePath = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!executablePath) {
  throw new Error('No local Chromium/Chrome/Edge executable found.');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

function startServer(cspHeader) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/favicon.ico') {
        res.statusCode = 204;
        res.end();
        return;
      }
      const safeRel = path.normalize(urlPath === '/' ? 'index.html' : urlPath).replace(/^(\.\.[/\\])+/, '');
      const fullPath = path.join(distDir, safeRel);
      if (!fullPath.startsWith(distDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.statusCode = 404;
        res.end('Not found');
        return;
      }
      const ext = path.extname(fullPath);
      res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
      res.setHeader('Content-Security-Policy', cspHeader);
      res.setHeader('Cache-Control', 'no-store');
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

async function runScenario(label, cspHeader) {
  const { server, url } = await startServer(cspHeader);
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--no-sandbox'],
  });
  const context = await browser.newContext();
  const page = await context.newPage();

  const requests = [];
  const externalRequests = [];
  const consoleErrors = [];
  const pageErrors = [];

  page.on('request', (req) => {
    const u = req.url();
    requests.push(u);
    if (!u.startsWith(url) && !u.startsWith('blob:') && !u.startsWith('data:')) {
      externalRequests.push(u);
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
    if (process.env.DEBUG_BROWSER) console.log('[browser:' + msg.type() + ']', msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
    if (process.env.DEBUG_BROWSER) console.log('[pageerror]', err.message);
  });

  try {
    await page.goto(url, { waitUntil: 'networkidle' });
    const workerBefore = await page.textContent('#worker-state');
    const opencvRequestsBefore = requests.filter((u) => u.includes('opencv'));

    await page.click('#run-spike');
    try {
      await page.waitForFunction(() => {
        const el = document.getElementById('status-msg');
        return el && (el.textContent.startsWith('Success') || el.textContent.startsWith('Failed'));
      }, { timeout: 15_000 });
    } catch (e) {
      const stuckStatus = await page.textContent('#status-msg');
      const stuckWorker = await page.textContent('#worker-state');
      throw new Error(`Timed out waiting for probe. status="${stuckStatus}", worker="${stuckWorker}", consoleErrors=${JSON.stringify(consoleErrors)}, pageErrors=${JSON.stringify(pageErrors)}`);
    }

    const statusText = await page.textContent('#status-msg');
    const spikeOutput = await page.textContent('#spike-output');
    const cspOutput = await page.textContent('#csp-output');
    const workerAfterRun = await page.textContent('#worker-state');
    const opencvRequestsAfter = requests.filter((u) => u.includes('opencv'));

    // Test clean termination when worker is active
    let workerAfterTerminate = 'n/a';
    if (workerAfterRun === 'true') {
      await page.click('#terminate-worker');
      workerAfterTerminate = await page.textContent('#worker-state');
    }

    // Re-test bad URL error handling cleanly only on first scenario if passed
    return {
      label,
      cspHeader,
      chromeVersion: browser.version(),
      workerBefore,
      opencvRequestsBefore,
      opencvRequestsAfterCount: opencvRequestsAfter.length,
      externalRequests,
      statusText,
      workerAfterRun,
      workerAfterTerminate,
      cspOutput,
      consoleErrors,
      pageErrors,
      spikeOutput: JSON.parse(spikeOutput || '{}'),
    };
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
}

const strictNoUnsafeEval =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:;";

const res = await runScenario('strict-no-unsafe-eval (connect-src self only)', strictNoUnsafeEval);
console.log(JSON.stringify(res, null, 2));

const failures = [];
if (res.workerBefore !== 'false') failures.push('Worker started before user click');
if (res.opencvRequestsBefore.length !== 0) failures.push('OpenCV loaded before user click');
if (res.externalRequests.length !== 0) failures.push(`External requests made: ${res.externalRequests.join(', ')}`);
if (res.consoleErrors.length !== 0) failures.push(`Console errors: ${res.consoleErrors.join('; ')}`);
if (res.pageErrors.length !== 0) failures.push(`Page errors: ${res.pageErrors.join('; ')}`);
if (!res.spikeOutput?.ok) failures.push(`Spike failed: ${res.statusText}`);
if (!res.spikeOutput?.allRequiredSymbolsAvailable) failures.push('Missing required OpenCV symbols');
if ((res.spikeOutput?.cspWarnings || []).length !== 0) failures.push(`CSP violations: ${res.spikeOutput.cspWarnings.join('; ')}`);
if (res.spikeOutput?.syntheticOp?.contoursFound !== 1) failures.push('Unexpected contoursFound');
if (res.spikeOutput?.syntheticOp?.largestQuadVertices !== 4) failures.push('Unexpected largestQuadVertices');
if (res.spikeOutput?.syntheticOp?.warpedWidth !== 220 || res.spikeOutput?.syntheticOp?.warpedHeight !== 180) failures.push('Unexpected warped dimensions');
if (res.workerAfterTerminate !== 'false') failures.push('Worker did not terminate cleanly');

if (failures.length > 0) {
  console.error('BROWSER VERIFICATION FAILED:', failures);
  process.exit(1);
}
console.log('BROWSER VERIFICATION PASSED (strict CSP, zero warnings, real OpenCV ops verified).');
