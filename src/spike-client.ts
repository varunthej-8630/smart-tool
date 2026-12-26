import { detectRuntimeCapabilities } from './capabilities.js';

export interface OpenCvSymbolCheck {
  symbol: string;
  available: boolean;
  type: string;
}

export interface OpenCvSpikeResult {
  ok: true;
  workerCreatedAtMs: number;
  scriptLoadMs: number;
  runtimeInitMs: number;
  syntheticOpMs: number;
  totalMs: number;
  buildInfoHeader: string;
  symbolChecks: OpenCvSymbolCheck[];
  allRequiredSymbolsAvailable: boolean;
  syntheticOp: {
    inputWidth: number;
    inputHeight: number;
    contoursFound: number;
    largestQuadVertices: number;
    warpedWidth: number;
    warpedHeight: number;
    meanGrayBefore: number;
    meanGrayAfterClahe: number;
    laplacianVariance: number;
  };
  cspWarnings: string[];
}

export interface OpenCvSpikeOptions {
  /** Self-hosted URL to opencv.js (e.g. '/smart-tools/opencv.js'). */
  opencvJsUrl: string;
  /** Optional explicit worker URL. When omitted, uses the built-in spike worker source blob. */
  workerUrl?: string;
  /** Optional timeout in milliseconds (default 30_000). */
  timeoutMs?: number;
}

export interface OpenCvSpikeClient {
  /** Returns true if a worker instance is currently alive. */
  isWorkerActive(): boolean;
  /** Spawns the worker lazily (if needed), loads OpenCV.js, runs synthetic probe. */
  runProbe(): Promise<OpenCvSpikeResult>;
  /** Terminates the active worker immediately to release WASM linear memory. */
  terminate(): void;
}

/**
 * Required OpenCV symbols for Milestones 3 & 4 (detection, warp, LAB enhancement, quality metrics).
 */
export const REQUIRED_OPENCV_SYMBOLS = [
  'Mat',
  'MatVector',
  'Size',
  'Point',
  'Scalar',
  'CLAHE',
  'cvtColor',
  'GaussianBlur',
  'Canny',
  'morphologyEx',
  'getStructuringElement',
  'findContours',
  'contourArea',
  'arcLength',
  'approxPolyDP',
  'isContourConvex',
  'matFromArray',
  'getPerspectiveTransform',
  'warpPerspective',
  'split',
  'merge',
  'Laplacian',
  'mean',
  'meanStdDev',
  'addWeighted',
  'resize',
  'threshold',
  'adaptiveThreshold',
  'getBuildInformation',
] as const;

/**
 * Self-contained classic Web Worker source for Milestone 1 compatibility spike.
 * Uses importScripts() for classic worker compatibility across Chromium 108 and Safari 16.4+.
 * Zero Node integration, zero external URLs, zero eval/new Function in our code.
 */
function buildClassicWorkerSource(): string {
  const symbolsJson = JSON.stringify(REQUIRED_OPENCV_SYMBOLS);
  return `
'use strict';
var REQUIRED_SYMBOLS = ${symbolsJson};
var loadedUrl = null;
var cvReady = null;
var cachedCv = null;

function resolveUrl(url) {
  try {
    return new URL(url, self.location.href).href;
  } catch (e) {
    return url;
  }
}

function loadOpenCv(opencvJsUrl) {
  if (cachedCv && loadedUrl === opencvJsUrl) {
    return Promise.resolve({ cv: cachedCv, scriptLoadMs: 0, runtimeInitMs: 0 });
  }
  if (cvReady && loadedUrl === opencvJsUrl) {
    return cvReady;
  }
  loadedUrl = opencvJsUrl;
  cvReady = new Promise(function (resolve, reject) {
    var t0 = performance.now();
    var absoluteUrl = resolveUrl(opencvJsUrl);
    try {
      importScripts(absoluteUrl);
    } catch (err) {
      cvReady = null;
      loadedUrl = null;
      reject({
        code: 'SCRIPT_LOAD_FAILED',
        message: 'Failed to importScripts OpenCV runtime from ' + absoluteUrl + ': ' + (err && err.message ? err.message : String(err)),
        stack: err && err.stack ? String(err.stack) : undefined
      });
      return;
    }
    var scriptLoadMs = performance.now() - t0;
    var tInit = performance.now();
    var cvCandidate = self.cv;
    if (!cvCandidate) {
      cvReady = null;
      loadedUrl = null;
      reject({
        code: 'RUNTIME_MISSING',
        message: 'self.cv was not defined after loading ' + absoluteUrl
      });
      return;
    }

    var settled = false;
    function finish(cvInstance) {
      if (settled) return;
      settled = true;
      cachedCv = cvInstance;
      resolve({
        cv: cvInstance,
        scriptLoadMs: scriptLoadMs,
        runtimeInitMs: performance.now() - tInit
      });
    }

    if (typeof cvCandidate.then === 'function') {
      cvCandidate.then(finish, function (err) {
        if (settled) return;
        settled = true;
        cvReady = null;
        loadedUrl = null;
        reject({
          code: 'RUNTIME_INIT_FAILED',
          message: err && err.message ? err.message : String(err),
          stack: err && err.stack ? String(err.stack) : undefined
        });
      });
      return;
    }

    // Standard Emscripten build (e.g. @techstark/opencv-js 4.12.0-release.1)
    if (typeof cvCandidate.Mat === 'function') {
      finish(cvCandidate);
      return;
    }
    var prevOnInit = cvCandidate.onRuntimeInitialized;
    cvCandidate.onRuntimeInitialized = function () {
      if (typeof prevOnInit === 'function') prevOnInit();
      finish(cvCandidate);
    };
    var prevOnAbort = cvCandidate.onAbort;
    cvCandidate.onAbort = function (what) {
      if (typeof prevOnAbort === 'function') prevOnAbort(what);
      if (settled) return;
      settled = true;
      cvReady = null;
      loadedUrl = null;
      reject({
        code: 'RUNTIME_ABORTED',
        message: 'OpenCV WASM runtime aborted: ' + String(what)
      });
    };
  });
  return cvReady;
}

function runSyntheticProbe(cv) {
  var t0 = performance.now();
  var width = 320;
  var height = 240;
  var mats = [];
  var matVecs = [];
  function track(m) { mats.push(m); return m; }
  function trackVec(v) { matVecs.push(v); return v; }
  var clahe = null;
  try {
    // Generate synthetic RGBA document: dark gray background + bright tilted rectangle
    var rgba = new Uint8ClampedArray(width * height * 4);
    for (var y = 0; y < height; y++) {
      for (var x = 0; x < width; x++) {
        var idx = (y * width + x) * 4;
        rgba[idx] = 45;
        rgba[idx + 1] = 48;
        rgba[idx + 2] = 52;
        rgba[idx + 3] = 255;
      }
    }
    // Draw a synthetic slightly tilted white sheet with a dark inner line
    var doc = track(cv.matFromArray(height, width, cv.CV_8UC4, rgba));
    var pts = track(cv.matFromArray(4, 1, cv.CV_32SC2, [
      55, 35,
      265, 25,
      275, 205,
      45, 215
    ]));
    var fillVec = trackVec(new cv.MatVector());
    fillVec.push_back(pts);
    cv.fillPoly(doc, fillVec, new cv.Scalar(242, 240, 236, 255));

    var gray = track(new cv.Mat());
    cv.cvtColor(doc, gray, cv.COLOR_RGBA2GRAY);
    var meanBefore = cv.mean(gray)[0];

    var blurred = track(new cv.Mat());
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);

    var edges = track(new cv.Mat());
    cv.Canny(blurred, edges, 50, 150);

    var contours = trackVec(new cv.MatVector());
    var hierarchy = track(new cv.Mat());
    cv.findContours(edges, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    var maxArea = 0;
    var bestQuadVertices = 0;
    for (var i = 0; i < contours.size(); i++) {
      var c = contours.get(i);
      var area = cv.contourArea(c);
      if (area > maxArea) {
        maxArea = area;
        var peri = cv.arcLength(c, true);
        var approx = new cv.Mat();
        cv.approxPolyDP(c, approx, 0.02 * peri, true);
        bestQuadVertices = approx.rows;
        approx.delete();
      }
      c.delete();
    }

    var srcTri = track(cv.matFromArray(4, 1, cv.CV_32FC2, [
      55, 35, 265, 25, 275, 205, 45, 215
    ]));
    var dstTri = track(cv.matFromArray(4, 1, cv.CV_32FC2, [
      0, 0, 220, 0, 220, 180, 0, 180
    ]));
    var M = track(cv.getPerspectiveTransform(srcTri, dstTri));
    var warped = track(new cv.Mat());
    cv.warpPerspective(doc, warped, M, new cv.Size(220, 180), cv.INTER_LINEAR, cv.BORDER_REPLICATE);

    // RGB -> Lab -> CLAHE on L channel
    var rgb = track(new cv.Mat());
    cv.cvtColor(warped, rgb, cv.COLOR_RGBA2RGB);
    var lab = track(new cv.Mat());
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
    var channels = trackVec(new cv.MatVector());
    cv.split(lab, channels);
    var lChan = channels.get(0);
    clahe = new cv.CLAHE(1.5, new cv.Size(8, 8));
    var lEnh = track(new cv.Mat());
    clahe.apply(lChan, lEnh);
    var meanAfter = cv.mean(lEnh)[0];
    lChan.delete();

    // Laplacian variance sharpness metric
    var lap = track(new cv.Mat());
    cv.Laplacian(gray, lap, cv.CV_64F);
    var lapMean = track(new cv.Mat());
    var lapStd = track(new cv.Mat());
    cv.meanStdDev(lap, lapMean, lapStd);
    var stdVal = lapStd.data64F[0];
    var lapVariance = stdVal * stdVal;

    return {
      syntheticOpMs: performance.now() - t0,
      syntheticOp: {
        inputWidth: width,
        inputHeight: height,
        contoursFound: contours.size(),
        largestQuadVertices: bestQuadVertices,
        warpedWidth: warped.cols,
        warpedHeight: warped.rows,
        meanGrayBefore: Number(meanBefore.toFixed(2)),
        meanGrayAfterClahe: Number(meanAfter.toFixed(2)),
        laplacianVariance: Number(lapVariance.toFixed(2))
      }
    };
  } finally {
    if (clahe) clahe.delete();
    for (var mi = mats.length - 1; mi >= 0; mi--) {
      try { mats[mi].delete(); } catch (_) {}
    }
    for (var vi = matVecs.length - 1; vi >= 0; vi--) {
      try { matVecs[vi].delete(); } catch (_) {}
    }
  }
}

self.addEventListener('message', function (ev) {
  var msg = ev.data;
  if (!msg || msg.type !== 'INIT_AND_PROBE') return;
  var requestId = msg.requestId;
  var tTotal0 = performance.now();
  var cspWarnings = [];
  self.addEventListener('securitypolicyviolation', function onCsp(sev) {
    cspWarnings.push(sev.effectiveDirective + ': blocked ' + (sev.blockedURI || 'inline/eval'));
  }, { once: false });

  loadOpenCv(msg.opencvJsUrl)
    .then(function (loaded) {
      var cv = loaded.cv;
      var symbolChecks = REQUIRED_SYMBOLS.map(function (symbol) {
        var val = cv[symbol];
        return { symbol: symbol, available: typeof val !== 'undefined', type: typeof val };
      });
      var allOk = symbolChecks.every(function (c) { return c.available; });
      var buildInfo = '';
      try {
        buildInfo = String(cv.getBuildInformation() || '').split('\\n').slice(0, 6).join('\\n');
      } catch (e) {
        buildInfo = 'unavailable: ' + String(e);
      }
      var probe = runSyntheticProbe(cv);
      self.postMessage({
        type: 'PROBE_RESULT',
        requestId: requestId,
        ok: true,
        scriptLoadMs: Number(loaded.scriptLoadMs.toFixed(2)),
        runtimeInitMs: Number(loaded.runtimeInitMs.toFixed(2)),
        syntheticOpMs: Number(probe.syntheticOpMs.toFixed(2)),
        totalMs: Number((performance.now() - tTotal0).toFixed(2)),
        buildInfoHeader: buildInfo,
        symbolChecks: symbolChecks,
        allRequiredSymbolsAvailable: allOk,
        syntheticOp: probe.syntheticOp,
        cspWarnings: cspWarnings
      });
    })
    .catch(function (err) {
      self.postMessage({
        type: 'PROBE_ERROR',
        requestId: requestId,
        ok: false,
        error: {
          code: (err && err.code) || 'WORKER_ERROR',
          message: (err && err.message) || String(err),
          stack: err && err.stack ? String(err.stack) : undefined
        },
        cspWarnings: cspWarnings
      });
    });
});
`;
}

export function createOpenCvSpikeClient(options: OpenCvSpikeOptions): OpenCvSpikeClient {
  let worker: Worker | null = null;
  let workerBlobUrl: string | null = null;
  let requestCounter = 0;

  function ensureWorker(): { worker: Worker; createdAtMs: number } {
    if (worker) {
      return { worker, createdAtMs: 0 };
    }
    const t0 = performance.now();
    if (options.workerUrl) {
      worker = new Worker(options.workerUrl, { type: 'classic' });
    } else {
      const source = buildClassicWorkerSource();
      const blob = new Blob([source], { type: 'application/javascript' });
      workerBlobUrl = URL.createObjectURL(blob);
      worker = new Worker(workerBlobUrl, { type: 'classic' });
    }
    return { worker, createdAtMs: Number((performance.now() - t0).toFixed(2)) };
  }

  function terminate(): void {
    if (worker) {
      worker.terminate();
      worker = null;
    }
    if (workerBlobUrl) {
      URL.revokeObjectURL(workerBlobUrl);
      workerBlobUrl = null;
    }
  }

  async function runProbe(): Promise<OpenCvSpikeResult> {
    const caps = detectRuntimeCapabilities();
    if (!caps.supported) {
      throw new Error(`UNSUPPORTED_CAPABILITY: ${caps.reasons.join(' ')}`);
    }

    const { worker: activeWorker, createdAtMs } = ensureWorker();
    const requestId = ++requestCounter;
    const timeoutMs = options.timeoutMs ?? 30_000;
    const absoluteOpenCvUrl = new URL(options.opencvJsUrl, window.location.href).href;

    return new Promise<OpenCvSpikeResult>((resolve, reject) => {
      let done = false;
      const timer = window.setTimeout(() => {
        if (done) return;
        done = true;
        cleanup();
        terminate();
        reject(new Error(`PROCESSING_TIMEOUT: OpenCV worker spike exceeded ${timeoutMs}ms`));
      }, timeoutMs);

      function cleanup() {
        window.clearTimeout(timer);
        activeWorker.removeEventListener('message', onMessage);
        activeWorker.removeEventListener('error', onError);
      }

      function onMessage(ev: MessageEvent) {
        const data = ev.data;
        if (!data || data.requestId !== requestId) return;
        if (done) return;
        done = true;
        cleanup();

        if (data.type === 'PROBE_RESULT' && data.ok) {
          resolve({
            ok: true,
            workerCreatedAtMs: createdAtMs,
            scriptLoadMs: data.scriptLoadMs,
            runtimeInitMs: data.runtimeInitMs,
            syntheticOpMs: data.syntheticOpMs,
            totalMs: data.totalMs,
            buildInfoHeader: data.buildInfoHeader,
            symbolChecks: data.symbolChecks,
            allRequiredSymbolsAvailable: data.allRequiredSymbolsAvailable,
            syntheticOp: data.syntheticOp,
            cspWarnings: data.cspWarnings || [],
          });
        } else {
          const msg = data.error?.message || 'Unknown worker error';
          const code = data.error?.code || 'WORKER_ERROR';
          const csp = Array.isArray(data.cspWarnings) && data.cspWarnings.length > 0
            ? ` | CSP: ${data.cspWarnings.join('; ')}`
            : '';
          reject(new Error(`${code}: ${msg}${csp}`));
        }
      }

      function onError(ev: ErrorEvent) {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error(`WORKER_CRASH: ${ev.message || 'Unhandled worker error'}`));
      }

      activeWorker.addEventListener('message', onMessage);
      activeWorker.addEventListener('error', onError);
      activeWorker.postMessage({
        type: 'INIT_AND_PROBE',
        requestId,
        opencvJsUrl: absoluteOpenCvUrl,
      });
    });
  }

  return {
    isWorkerActive: () => worker !== null,
    runProbe,
    terminate,
  };
}
