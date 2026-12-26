import { detectRuntimeCapabilities } from './capabilities.js';
import type { BoundaryOutcome, BoundarySelectionResult, Quad } from './geometry.js';
import type { EnhancementGuardResult, EnhancementPlan, QualityMetrics } from './quality.js';
import { SmartToolsError, type PreparedImageBuffer, type QualityResultStatus, type SmartToolsWarning } from './types.js';
import type { DetectAndWarpOptions } from './worker/geometry-detect.js';
import type { ProcessDocumentPipelineOptions } from './worker/pipeline.js';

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

export interface ProcessDocumentRunResult {
  status: QualityResultStatus;
  modified: boolean;
  warnings: SmartToolsWarning[];
  loadMs: number;
  timingsMs: { detect: number; warp: number; enhance: number; total: number };
  leakedHandles: number;
  boundary: {
    outcome: BoundaryOutcome;
    selection: BoundarySelectionResult;
    workingQuad: Quad | null;
    diagnostics: {
      sharpnessVariance: number;
      rawCandidatesCount: number;
      passesExecuted: string[];
      leakedHandles: number;
    };
  };
  enhancement: {
    enhancementApplied: boolean;
    revertedByGuard: boolean;
    appliedSteps: string[];
    plan: EnhancementPlan;
    metricsBefore: QualityMetrics;
    metricsAfterCandidate: QualityMetrics | null;
    metricsFinal: QualityMetrics;
    guardResult: EnhancementGuardResult | null;
    durationMs: number;
  } | null;
  orientation?: {
    applied: boolean;
    rotationDeg: 0 | 90 | 180 | 270;
    axis: 'horizontal' | 'vertical' | 'ambiguous';
    rawAxisRatio: number;
    smearAxisRatio: number;
    uprightConfidence: 'high' | 'medium' | 'low';
    orientationUncertain: boolean;
    reason: string;
    durationMs: number;
    leakedHandles: number;
  } | null;
  dewarp?: {
    applied: boolean;
    bowRatio: number;
    supportingCurves: number;
    minJacobianY: number;
    skipReason: string | null;
    durationMs: number;
    leakedHandles: number;
  } | null;
  warped: PreparedImageBuffer | null;
  normalImage: PreparedImageBuffer | null;
  candidateEnhanced: PreparedImageBuffer | null;
  finalImage: PreparedImageBuffer | null;
  cspWarnings: string[];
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
  processDocument(
    proxy: PreparedImageBuffer,
    working: PreparedImageBuffer,
    options?: ProcessDocumentPipelineOptions & { signal?: AbortSignal },
  ): Promise<ProcessDocumentRunResult>;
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

  async function runWorkerTask<T>(
    messageType: 'DETECT_AND_WARP' | 'PROCESS_DOCUMENT',
    proxy: PreparedImageBuffer,
    working: PreparedImageBuffer,
    options: (DetectAndWarpOptions & ProcessDocumentPipelineOptions & { signal?: AbortSignal }) | undefined,
    mapSuccess: (data: any, generation: number) => T,
  ): Promise<T> {
    if (options?.signal?.aborted) {
      throw new SmartToolsError('ABORTED', 'cancelled', 'Document processing was cancelled before starting.');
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

    return new Promise<T>((resolve, reject) => {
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
            `Document processing timed out after ${timeoutMs} ms.`,
          ),
        );
      }, timeoutMs);

      const onAbort = () => {
        terminate();
        finishReject(new SmartToolsError('ABORTED', 'cancelled', 'Document processing cancelled by user.'));
      };

      const onMessage = (ev: MessageEvent) => {
        const data = ev.data;
        if (!data || data.requestId !== generation || generation !== activeGeneration) return;
        if (settled) return;
        settled = true;
        clearInFlight();

        if ((data.type === 'DETECT_RESULT' || data.type === 'PROCESS_RESULT') && data.ok) {
          resolve(mapSuccess(data, generation));
        } else {
          const code = data.error?.code === 'WASM_LOAD_FAILED' ? 'WASM_LOAD_FAILED' : 'WORKER_ERROR';
          reject(
            new SmartToolsError(
              code,
              'processing',
              data.error?.message || 'Document processing worker returned an error.',
            ),
          );
        }
      };

      const onError = (ev: ErrorEvent) => {
        finishReject(
          new SmartToolsError(
            'WORKER_ERROR',
            'processing',
            ev.message || 'Unhandled error inside document processing worker.',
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
          type: messageType,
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

  const unpackImg = (packed: { width: number; height: number; buffer: ArrayBuffer } | null): PreparedImageBuffer | null =>
    packed ? { width: packed.width, height: packed.height, rgba: new Uint8ClampedArray(packed.buffer) } : null;

  return {
    isWorkerActive: () => worker !== null,
    isBusy: () => inFlightReject !== null,
    detectAndWarp: (proxy, working, options) =>
      runWorkerTask('DETECT_AND_WARP', proxy, working, options, (data, generation) => ({
        outcome: data.outcome,
        selection: data.selection,
        workingQuad: data.workingQuad,
        warped: unpackImg(data.warped),
        loadMs: data.loadMs,
        timingsMs: data.timingsMs,
        diagnostics: data.diagnostics,
        cspWarnings: data.cspWarnings || [],
        generation,
      })),
    processDocument: (proxy, working, options) =>
      runWorkerTask('PROCESS_DOCUMENT', proxy, working, options, (data, generation) => ({
        status: data.status,
        modified: data.modified,
        warnings: data.warnings,
        loadMs: data.loadMs,
        timingsMs: data.timingsMs,
        leakedHandles: data.leakedHandles,
        boundary: data.boundary,
        orientation: data.orientation ?? null,
        dewarp: data.dewarp ?? null,
        enhancement: data.enhancement,
        warped: unpackImg(data.warped),
        normalImage: unpackImg(data.normalImage ?? null),
        candidateEnhanced: unpackImg(data.candidateEnhanced),
        finalImage: unpackImg(data.finalImage),
        cspWarnings: data.cspWarnings || [],
        generation,
      })),
    terminate,
  };
}
