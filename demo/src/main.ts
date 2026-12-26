import { createOpenCvSpikeClient, detectRuntimeCapabilities } from '../../src/index.js';

const workerStateEl = document.getElementById('worker-state')!;
const statusMsgEl = document.getElementById('status-msg')!;
const capsOutputEl = document.getElementById('caps-output')!;
const spikeOutputEl = document.getElementById('spike-output')!;
const cspOutputEl = document.getElementById('csp-output')!;
const runBtn = document.getElementById('run-spike') as HTMLButtonElement;
const terminateBtn = document.getElementById('terminate-worker') as HTMLButtonElement;

const cspViolations: string[] = [];
window.addEventListener('securitypolicyviolation', (ev) => {
  cspViolations.push(`${ev.effectiveDirective}: blocked ${ev.blockedURI || 'inline/eval'}`);
  cspOutputEl.textContent = cspViolations.join('\n');
});

const caps = detectRuntimeCapabilities();
capsOutputEl.textContent = JSON.stringify(caps, null, 2);

const client = createOpenCvSpikeClient({
  opencvJsUrl: './smart-tools/opencv.js',
  timeoutMs: 30_000,
});

function syncWorkerState() {
  const active = client.isWorkerActive();
  workerStateEl.textContent = String(active);
  terminateBtn.disabled = !active;
}

runBtn.addEventListener('click', async () => {
  runBtn.disabled = true;
  statusMsgEl.className = 'status';
  statusMsgEl.textContent = 'Spawning worker, loading OpenCV.js, running synthetic probe...';
  try {
    const result = await client.runProbe();
    syncWorkerState();
    statusMsgEl.className = 'status ok';
    statusMsgEl.textContent = `Success in ${result.totalMs} ms (required symbols OK: ${result.allRequiredSymbolsAvailable})`;
    spikeOutputEl.textContent = JSON.stringify(result, null, 2);
  } catch (err) {
    syncWorkerState();
    statusMsgEl.className = 'status err';
    const message = err instanceof Error ? err.message : String(err);
    statusMsgEl.textContent = `Failed: ${message}`;
    spikeOutputEl.textContent = JSON.stringify({ ok: false, error: message }, null, 2);
  } finally {
    runBtn.disabled = false;
    syncWorkerState();
  }
});

terminateBtn.addEventListener('click', () => {
  client.terminate();
  syncWorkerState();
  statusMsgEl.className = 'status';
  statusMsgEl.textContent = 'Worker terminated cleanly.';
});

syncWorkerState();
