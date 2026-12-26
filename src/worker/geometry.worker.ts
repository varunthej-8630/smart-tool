import { detectAndWarpDocument, type DetectAndWarpOptions } from './geometry-detect.js';
import { processDocumentPipeline, type ProcessDocumentPipelineOptions } from './pipeline.js';

interface WorkerRequest {
  type: 'DETECT_AND_WARP' | 'PROCESS_DOCUMENT';
  requestId: number;
  opencvJsUrl: string;
  proxyWidth: number;
  proxyHeight: number;
  proxyBuffer: ArrayBuffer;
  workingWidth: number;
  workingHeight: number;
  workingBuffer: ArrayBuffer;
  options?: DetectAndWarpOptions & ProcessDocumentPipelineOptions;
}

declare function importScripts(...urls: string[]): void;

let loadedUrl: string | null = null;
let cvReadyPromise: Promise<{ cv: any; loadMs: number }> | null = null;
let cachedCv: any = null;

function resolveAssetUrl(url: string): string {
  try {
    return new URL(url, self.location.href).href;
  } catch {
    return url;
  }
}

function loadOpenCv(opencvJsUrl: string): Promise<{ cv: any; loadMs: number }> {
  if (cachedCv && loadedUrl === opencvJsUrl) {
    return Promise.resolve({ cv: cachedCv, loadMs: 0 });
  }
  if (cvReadyPromise && loadedUrl === opencvJsUrl) {
    return cvReadyPromise;
  }
  loadedUrl = opencvJsUrl;
  cvReadyPromise = new Promise((resolve, reject) => {
    const t0 = performance.now();
    const absoluteUrl = resolveAssetUrl(opencvJsUrl);
    try {
      importScripts(absoluteUrl);
    } catch (err) {
      cvReadyPromise = null;
      loadedUrl = null;
      reject({
        code: 'WASM_LOAD_FAILED',
        message: `Failed to load self-hosted OpenCV runtime: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    const cvCandidate = (self as any).cv;
    if (!cvCandidate) {
      cvReadyPromise = null;
      loadedUrl = null;
      reject({ code: 'WASM_LOAD_FAILED', message: 'OpenCV global `cv` was not defined after script load.' });
      return;
    }

    let settled = false;
    const finish = (cvInstance: any) => {
      if (settled) return;
      settled = true;
      cachedCv = cvInstance;
      resolve({ cv: cvInstance, loadMs: Number((performance.now() - t0).toFixed(2)) });
    };

    if (typeof cvCandidate.then === 'function') {
      cvCandidate.then(finish, (err: unknown) => {
        if (settled) return;
        settled = true;
        cvReadyPromise = null;
        loadedUrl = null;
        reject({ code: 'WASM_LOAD_FAILED', message: err instanceof Error ? err.message : String(err) });
      });
      return;
    }

    if (typeof cvCandidate.Mat === 'function') {
      finish(cvCandidate);
      return;
    }

    const prevInit = cvCandidate.onRuntimeInitialized;
    cvCandidate.onRuntimeInitialized = () => {
      if (typeof prevInit === 'function') prevInit();
      finish(cvCandidate);
    };
    const prevAbort = cvCandidate.onAbort;
    cvCandidate.onAbort = (what: unknown) => {
      if (typeof prevAbort === 'function') prevAbort(what);
      if (settled) return;
      settled = true;
      cvReadyPromise = null;
      loadedUrl = null;
      reject({ code: 'WASM_LOAD_FAILED', message: `OpenCV WASM runtime aborted: ${String(what)}` });
    };
  });
  return cvReadyPromise;
}

self.addEventListener('message', (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (!msg || (msg.type !== 'DETECT_AND_WARP' && msg.type !== 'PROCESS_DOCUMENT')) return;

  const cspWarnings: string[] = [];
  const onCsp = (sev: Event) => {
    const e = sev as SecurityPolicyViolationEvent;
    cspWarnings.push(`${e.effectiveDirective}: blocked ${e.blockedURI || 'inline/eval'}`);
  };
  self.addEventListener('securitypolicyviolation', onCsp);

  loadOpenCv(msg.opencvJsUrl)
    .then(({ cv, loadMs }) => {
      const proxy = {
        width: msg.proxyWidth,
        height: msg.proxyHeight,
        rgba: new Uint8ClampedArray(msg.proxyBuffer),
      };
      const working = {
        width: msg.workingWidth,
        height: msg.workingHeight,
        rgba: new Uint8ClampedArray(msg.workingBuffer),
      };

      if (msg.type === 'PROCESS_DOCUMENT') {
        const result = processDocumentPipeline(cv, proxy, working, msg.options);
        const transferables: Transferable[] = [];
        const packBuf = (img: { width: number; height: number; rgba: Uint8ClampedArray } | null) => {
          if (!img) return null;
          const ab = img.rgba.buffer.slice(img.rgba.byteOffset, img.rgba.byteOffset + img.rgba.byteLength) as ArrayBuffer;
          transferables.push(ab);
          return { width: img.width, height: img.height, buffer: ab };
        };

        const warpedPacked = packBuf(result.boundary.warped);
        // Only send a separate `normalImage` buffer when it differs from `finalImage`
        // (avoids duplicating full-resolution buffers when enhancement did not apply).
        const normalPacked =
          result.normalImage && result.normalImage !== result.finalImage
            ? packBuf(result.normalImage)
            : null;
        const candidatePacked = packBuf(result.enhancement?.candidateEnhanced ?? null);
        const finalPacked = packBuf(result.finalImage);

        self.removeEventListener('securitypolicyviolation', onCsp);
        (self as any).postMessage(
          {
            type: 'PROCESS_RESULT',
            requestId: msg.requestId,
            ok: true,
            loadMs,
            status: result.status,
            modified: result.modified,
            warnings: result.warnings,
            timingsMs: result.timingsMs,
            leakedHandles: result.leakedHandles,
            boundary: {
              outcome: result.boundary.outcome,
              selection: result.boundary.selection,
              workingQuad: result.boundary.workingQuad,
              diagnostics: result.boundary.diagnostics,
            },
            orientation: result.orientation,
            dewarp: result.dewarp,
            enhancement: result.enhancement
              ? {
                  enhancementApplied: result.enhancement.enhancementApplied,
                  revertedByGuard: result.enhancement.revertedByGuard,
                  appliedSteps: result.enhancement.appliedSteps,
                  plan: result.enhancement.plan,
                  metricsBefore: result.enhancement.metricsBefore,
                  metricsAfterCandidate: result.enhancement.metricsAfterCandidate,
                  metricsFinal: result.enhancement.metricsFinal,
                  guardResult: result.enhancement.guardResult,
                  durationMs: result.enhancement.durationMs,
                }
              : null,
            warped: warpedPacked,
            normalImage: normalPacked,
            candidateEnhanced: candidatePacked,
            finalImage: finalPacked,
            cspWarnings,
          },
          transferables,
        );
        return;
      }

      const result = detectAndWarpDocument(cv, proxy, working, msg.options);
      const transferables: Transferable[] = [];
      let warpedBuffer: ArrayBuffer | null = null;
      if (result.warped) {
        warpedBuffer = result.warped.rgba.buffer.slice(
          result.warped.rgba.byteOffset,
          result.warped.rgba.byteOffset + result.warped.rgba.byteLength,
        ) as ArrayBuffer;
        transferables.push(warpedBuffer);
      }

      self.removeEventListener('securitypolicyviolation', onCsp);
      (self as any).postMessage(
        {
          type: 'DETECT_RESULT',
          requestId: msg.requestId,
          ok: true,
          loadMs,
          outcome: result.outcome,
          selection: result.selection,
          workingQuad: result.workingQuad,
          warped: result.warped
            ? { width: result.warped.width, height: result.warped.height, buffer: warpedBuffer }
            : null,
          timingsMs: result.timingsMs,
          diagnostics: result.diagnostics,
          cspWarnings,
        },
        transferables,
      );
    })
    .catch((err) => {
      self.removeEventListener('securitypolicyviolation', onCsp);
      (self as any).postMessage({
        type: 'DETECT_ERROR',
        requestId: msg.requestId,
        ok: false,
        error: {
          code: (err && err.code) || 'WORKER_ERROR',
          message: (err && err.message) || String(err),
        },
        cspWarnings,
      });
    });
});
