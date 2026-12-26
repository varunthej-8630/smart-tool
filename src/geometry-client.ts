import { detectRuntimeCapabilities } from './capabilities.js';
import type { BoundaryOutcome, BoundarySelectionResult, Quad } from './geometry.js';
import { SmartToolsError, type PreparedImageBuffer } from './types.js';
import type { DetectAndWarpOptions } from './worker/geometry-detect.js';

export interface BoundaryWorkerClientOptions {
  /** Self-hosted URL pointing to CSP-safe `assets/opencv.js`. */
  opencvJsUrl: string;
  /** Self-hosted URL pointing to compiled classic worker `geometry.worker.js`. */
  workerUrl: string;
  /** Processing timeout in ms. Default: 25_000. */
  timeoutMs?: number;
}

export interface BoundaryDetectionRunResult {
  outcome: BoundaryOutcome;
  selection: BoundarySelectionResult;
  workingQuad: Quad | null;
  warped: PreparedImageBuffer | null;
  loadMs: number;
  timingsMs: { detect: number; warp: number; total: number };
  diagnostics: {
    sharpnessVariance: number;
    rawCandidatesCount: number;
    passesExecuted: string[];
    leakedHandles: number;
  };
  cspWarnings: string[];
  /** Monotonic generation ID matching the latest submitted request. */
  generation: number;
}

export interface BoundaryWorkerClient {
  isWorkerActive(): boolean;
  isBusy(): boolean;
  detectAndWarp(
    proxy: PreparedImageBuffer,
    working: PreparedImageBuffer,
    options?: DetectAndWarpOptions & { signal?: AbortSignal },
  ): Promise<BoundaryDetectionRunResult>;
  terminate(): void;
}

function toOwnedArrayBuffer(arr: Uint8ClampedArray): ArrayBuffer {
  return arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength) as ArrayBuffer;
}

/**
 * Lazy single-flight Web Worker client for Milestone 3 boundary detection & perspective warp.
 * - Spawns worker ONLY when `detectAndWarp()` is explicitly called.
 * - Allows at most one active processing operation at a time.
 * - Tracks monotonic generation IDs so stale results can never replace a newer file.
 * - Uses Transferable ArrayBuffers to minimize copying overhead.
 */
export function createBoundaryWorkerClient(
  config: BoundaryWorkerClientOptions,
): BoundaryWorkerClient {
  let worker: Worker | null = null;
  let activeGeneration = 0;
  let inFlightReject: ((err: SmartToolsError) => void) | null = null;
  let inFlightCleanup: (() => void) | null = null;

  function ensureWorker(): Worker {
    if (!worker) {
      worker = new Worker(config.workerUrl, { type: 'classic' });
    }
    return worker;
  }

  function clearInFlight() {
    if (inFlightCleanup) {
      inFlightCleanup();
      inFlightCleanup = null;
    }
    inFlightReject = null;
  }

  function terminate(): void {
    const rejectPending = inFlightReject;
    clearInFlight();
    if (worker) {
      worker.terminate();
      worker = null;
    }
    if (rejectPending) {
      rejectPending(new SmartToolsError('ABORTED', 'cancelled', 'Boundary detection worker was terminated.'));
    }
  }

  async function detectAndWarp(
    proxy: PreparedImageBuffer,
    working: PreparedImageBuffer,
    options?: DetectAndWarpOptions & { signal?: AbortSignal },
  ): Promise<BoundaryDetectionRunResult> {
    if (options?.signal?.aborted) {
      throw new SmartToolsError('ABORTED', 'cancelled', 'Boundary detection was cancelled before starting.');
    }

    const caps = detectRuntimeCapabilities();
    if (!caps.supported) {
      throw new SmartToolsError('UNSUPPORTED_CAPABILITY', 'unsupported', caps.reasons.join(' '));
    }

    // Single-flight enforcement: cancel & replace any superseded in-flight request
    // so stale results from an earlier selected file can never win.
    if (inFlightReject) {
      const prevReject = inFlightReject;
      clearInFlight();
      if (worker) {
        worker.terminate();
        worker = null;
      }
      prevReject(new SmartToolsError('ABORTED', 'cancelled', 'Superseded by a newer document request.'));
    }

    const generation = ++activeGeneration;
    const activeWorker = ensureWorker();
    const timeoutMs = config.timeoutMs ?? 25_000;
    const absoluteOpenCvUrl = new URL(config.opencvJsUrl, window.location.href).href;

    const proxyBuf = toOwnedArrayBuffer(proxy.rgba);
    const workingBuf = toOwnedArrayBuffer(working.rgba);

    return new Promise<BoundaryDetectionRunResult>((resolve, reject) => {
      let settled = false;

      const finishReject = (err: SmartToolsError) => {
        if (settled) return;
        settled = true;
        clearInFlight();
        reject(err);
      };

      const timer = window.setTimeout(() => {
        terminate();
        finishReject(
          new SmartToolsError(
            'PROCESSING_TIMEOUT',
            'processing',
            `Boundary detection timed out after ${timeoutMs} ms.`,
          ),
        );
      }, timeoutMs);

      const onAbort = () => {
        terminate();
        finishReject(new SmartToolsError('ABORTED', 'cancelled', 'Boundary detection cancelled by user.'));
      };

      const onMessage = (ev: MessageEvent) => {
        const data = ev.data;
        if (!data || data.requestId !== generation || generation !== activeGeneration) return;
        if (settled) return;
        settled = true;
        clearInFlight();

        if (data.type === 'DETECT_RESULT' && data.ok) {
          resolve({
            outcome: data.outcome,
            selection: data.selection,
            workingQuad: data.workingQuad,
            warped: data.warped
              ? {
                  width: data.warped.width,
                  height: data.warped.height,
                  rgba: new Uint8ClampedArray(data.warped.buffer as ArrayBuffer),
                }
              : null,
            loadMs: data.loadMs,
            timingsMs: data.timingsMs,
            diagnostics: data.diagnostics,
            cspWarnings: data.cspWarnings || [],
            generation,
          });
        } else {
          const code = data.error?.code === 'WASM_LOAD_FAILED' ? 'WASM_LOAD_FAILED' : 'WORKER_ERROR';
          reject(
            new SmartToolsError(
              code,
              'processing',
              data.error?.message || 'Boundary detection worker returned an error.',
            ),
          );
        }
      };

      const onError = (ev: ErrorEvent) => {
        finishReject(
          new SmartToolsError(
            'WORKER_ERROR',
            'processing',
            ev.message || 'Unhandled error inside boundary detection worker.',
          ),
        );
      };

      inFlightReject = finishReject;
      inFlightCleanup = () => {
        window.clearTimeout(timer);
        activeWorker.removeEventListener('message', onMessage);
        activeWorker.removeEventListener('error', onError);
        options?.signal?.removeEventListener('abort', onAbort);
      };

      activeWorker.addEventListener('message', onMessage);
      activeWorker.addEventListener('error', onError);
      options?.signal?.addEventListener('abort', onAbort, { once: true });

      const { signal: _ignored, ...workerOptions } = options ?? {};
      activeWorker.postMessage(
        {
          type: 'DETECT_AND_WARP',
          requestId: generation,
          opencvJsUrl: absoluteOpenCvUrl,
          proxyWidth: proxy.width,
          proxyHeight: proxy.height,
          proxyBuffer: proxyBuf,
          workingWidth: working.width,
          workingHeight: working.height,
          workingBuffer: workingBuf,
          options: workerOptions,
        },
        [proxyBuf, workingBuf],
      );
    });
  }

  return {
    isWorkerActive: () => worker !== null,
    isBusy: () => inFlightReject !== null,
    detectAndWarp,
    terminate,
  };
}
