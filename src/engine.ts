import { detectRuntimeCapabilities } from './capabilities.js';
import {
  createBoundaryWorkerClient,
  type BoundaryWorkerClient,
} from './geometry-client.js';
import { prepareImageForProcessing } from './image-prep.js';
import {
  SmartToolsError,
  type ImproveOptions,
  type ImproveResult,
  type SmartToolsEngineConfig,
  type SmartToolsWarning,
  type SupportedMimeType,
} from './types.js';

export interface SmartToolsEngine {
  /**
   * Processes a single JPEG or PNG photograph ONLY when explicitly triggered by the user.
   * Caller owns returned `previewBlob` and `pdfBlob` and should revoke any Object URLs created from them.
   * The engine does NOT retain image buffers after completion.
   */
  improveDocument(file: File | Blob, options?: ImproveOptions): Promise<ImproveResult>;
  /** True if the background OpenCV worker is currently alive. */
  isWorkerActive(): boolean;
  /** Terminates the active worker immediately and prevents future calls. */
  dispose(): void;
}

export const DEFAULT_IDLE_TERMINATE_MS = 60_000;
export const DEFAULT_ENGINE_TIMEOUT_MS = 25_000;

/**
 * Resolves the default compiled classic worker script relative to the OpenCV asset URL
 * unless the host supplies an explicit `assets.workerUrl`.
 */
function resolveWorkerUrl(config: SmartToolsEngineConfig): string {
  if (config.assets.workerUrl) {
    return config.assets.workerUrl;
  }
  return new URL('geometry.worker.js', new URL(config.assets.opencvJsUrl, typeof window !== 'undefined' ? window.location.href : 'http://localhost/')).href;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new SmartToolsError('ABORTED', 'cancelled', 'Document improvement was cancelled.');
  }
}

/**
 * Creates a reusable, lazy-loading PrintHub Smart Tools engine instance.
 * - Zero OpenCV worker startup and zero `pdf-lib` loading on creation.
 * - Single active operation at a time (new calls supersede stale in-flight requests cleanly).
 * - Automatically terminates idle worker after `idleTerminateMs` (default 60s) to release WASM heap.
 * - Completely decoupled from PrintHub auth, pricing, consent, storage, and print queues.
 */
export function createSmartToolsEngine(config: SmartToolsEngineConfig): SmartToolsEngine {
  const idleTerminateMs = config.idleTerminateMs ?? DEFAULT_IDLE_TERMINATE_MS;
  const timeoutMs = config.timeoutMs ?? DEFAULT_ENGINE_TIMEOUT_MS;

  let disposed = false;
  let activeGeneration = 0;
  let client: BoundaryWorkerClient | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  function clearIdleTimer() {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdleTermination() {
    clearIdleTimer();
    if (disposed || idleTerminateMs <= 0 || !client?.isWorkerActive()) {
      return;
    }
    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (client && !client.isBusy()) {
        client.terminate();
      }
    }, idleTerminateMs);
  }

  function getClient(): BoundaryWorkerClient {
    if (!client) {
      client = createBoundaryWorkerClient({
        opencvJsUrl: config.assets.opencvJsUrl,
        workerUrl: resolveWorkerUrl(config),
        timeoutMs,
      });
    }
    return client;
  }

  function dispose(): void {
    disposed = true;
    activeGeneration++;
    clearIdleTimer();
    if (client) {
      client.terminate();
      client = null;
    }
  }

  async function improveDocument(
    file: File | Blob,
    options?: ImproveOptions,
  ): Promise<ImproveResult> {
    if (disposed) {
      throw new SmartToolsError('ABORTED', 'cancelled', 'SmartToolsEngine has been disposed.');
    }
    throwIfAborted(options?.signal);

    const caps = detectRuntimeCapabilities();
    if (!caps.supported) {
      throw new SmartToolsError('UNSUPPORTED_CAPABILITY', 'unsupported', caps.reasons.join(' '));
    }

    const generation = ++activeGeneration;
    clearIdleTimer();
    const ensureNotStale = () => {
      throwIfAborted(options?.signal);
      if (disposed || generation !== activeGeneration) {
        throw new SmartToolsError('ABORTED', 'cancelled', 'Request was superseded by a newer operation.');
      }
    };

    const tTotal = performance.now();
    const onProgress = options?.onProgress;
    onProgress?.('validating', 5);

    const tValidate = performance.now();
    const tNormalizeStart = tValidate;
    const prepared = await prepareImageForProcessing(file, {
      limits: config.limits,
      proxyMaxEdge: config.detectionProxyMaxEdge,
      workingMaxEdge: config.workingMaxEdge,
      signal: options?.signal,
    });
    ensureNotStale();
    const validateAndNormalizeMs = Number((performance.now() - tNormalizeStart).toFixed(2));

    onProgress?.('loading-engine', 25);
    const workerClient = getClient();

    onProgress?.('detecting', 45);
    const pipelineRes = await workerClient.processDocument(prepared.proxy, prepared.working, {
      confidenceThreshold: config.confidenceThreshold,
      workingMaxEdge: config.workingMaxEdge,
      insetPx: options?.insetPx ?? 0,
      signal: options?.signal,
    });
    ensureNotStale();

    const warnings: SmartToolsWarning[] = [...prepared.warnings, ...pipelineRes.warnings];
    onProgress?.('enhancing', 75);

    // Build preview + optional PDF without recompressing already-compressed originals unnecessarily.
    let previewBlob: Blob = file;
    let previewMimeType: SupportedMimeType = prepared.metadata.mimeType;
    let previewWidth = prepared.metadata.orientedWidth;
    let previewHeight = prepared.metadata.orientedHeight;
    let pdfBlob: Blob | null = null;
    let pdfPageCount = 0;
    let pdfMeta: ImproveResult['pdfMeta'] = null;
    let pdfMs = 0;

    const pdfEnabled = options?.pdf?.enabled ?? true;
    const generateOnFallback = options?.pdf?.generatePdfOnFallback ?? false;
    const shouldGeneratePdf =
      pdfEnabled && (pipelineRes.status !== 'fallback_original' || generateOnFallback);

    const tPdf = performance.now();
    if (pipelineRes.modified && pipelineRes.finalImage) {
      // Lazy-load PDF module & encoder only when needed (keeps initial page bundle tiny).
      const pdfMod = await import('./pdf/build-pdf.js');
      ensureNotStale();
      const encoded = await pdfMod.encodeRgbaForPdf(
        pipelineRes.finalImage.rgba,
        pipelineRes.finalImage.width,
        pipelineRes.finalImage.height,
        {
          jpegQuality: options?.pdf?.jpegQuality,
          targetMaxBytes: options?.pdf?.targetMaxBytes,
        },
      );
      ensureNotStale();

      // Reuse the single encoded preview artifact inside the PDF (zero double-compression).
      previewBlob = encoded.blob;
      previewMimeType = encoded.imageType;
      previewWidth = pipelineRes.finalImage.width;
      previewHeight = pipelineRes.finalImage.height;

      if (shouldGeneratePdf) {
        onProgress?.('building-pdf', 90);
        const built = await pdfMod.buildPrintReadyPdf(
          encoded.bytes,
          encoded.imageType,
          previewWidth,
          previewHeight,
          {
            ...options?.pdf,
            compressionMethod: encoded.compressionMethod,
            jpegQualityUsed: encoded.jpegQualityUsed,
          },
        );
        ensureNotStale();
        pdfBlob = built.pdfBlob;
        pdfPageCount = built.pageCount;
        warnings.push(...built.warnings);
        pdfMeta = {
          pdfBytes: built.pdfBytes.byteLength,
          imageBytes: built.imageBytes,
          compressionMethod: built.compressionMethod,
          jpegQualityUsed: built.jpegQualityUsed,
          exceededSoftTarget: built.exceededSoftTarget,
          paperSizeLabel: built.layout.paperSizeLabel,
          orientation: built.layout.orientation,
          pageWidthPt: built.layout.pageWidthPt,
          pageHeightPt: built.layout.pageHeightPt,
          marginPt: built.layout.marginPt,
          placedWidthPt: built.layout.placedWidthPt,
          placedHeightPt: built.layout.placedHeightPt,
          effectiveDpiX: built.layout.effectiveDpiX,
          effectiveDpiY: built.layout.effectiveDpiY,
          upscalingPrevented: built.layout.upscalingPrevented,
        };
      }
    } else if (shouldGeneratePdf) {
      // `already_good` (or explicit `generatePdfOnFallback: true`): pass through original bytes without re-encoding.
      onProgress?.('building-pdf', 90);
      const pdfMod = await import('./pdf/build-pdf.js');
      ensureNotStale();

      // If original JPEG carries EXIF orientation != 1, orient safely via prepared working buffer;
      // otherwise embed the untouched original bytes directly (zero generational loss!).
      let rawBytes: Uint8Array;
      let rawType: 'image/jpeg' | 'image/png' = prepared.metadata.mimeType;
      let imgW = prepared.metadata.orientedWidth;
      let imgH = prepared.metadata.orientedHeight;
      let compMethod: 'jpeg' | 'png' | 'passthrough-jpeg' | 'passthrough-png' =
        rawType === 'image/png' ? 'passthrough-png' : 'passthrough-jpeg';
      let jpegQ: number | null = null;

      if (prepared.metadata.exif.orientation !== 1 || prepared.flattenedTransparency) {
        const encoded = await pdfMod.encodeRgbaForPdf(
          prepared.working.rgba,
          prepared.working.width,
          prepared.working.height,
          {
            jpegQuality: options?.pdf?.jpegQuality,
            targetMaxBytes: options?.pdf?.targetMaxBytes,
          },
        );
        ensureNotStale();
        rawBytes = encoded.bytes;
        rawType = encoded.imageType;
        imgW = prepared.working.width;
        imgH = prepared.working.height;
        compMethod = encoded.compressionMethod;
        jpegQ = encoded.jpegQualityUsed;
      } else {
        rawBytes = new Uint8Array(await file.arrayBuffer());
        ensureNotStale();
      }

      const built = await pdfMod.buildPrintReadyPdf(rawBytes, rawType, imgW, imgH, {
        ...options?.pdf,
        compressionMethod: compMethod,
        jpegQualityUsed: jpegQ,
      });
      ensureNotStale();
      pdfBlob = built.pdfBlob;
      pdfPageCount = built.pageCount;
      warnings.push(...built.warnings);
      pdfMeta = {
        pdfBytes: built.pdfBytes.byteLength,
        imageBytes: built.imageBytes,
        compressionMethod: built.compressionMethod,
        jpegQualityUsed: built.jpegQualityUsed,
        exceededSoftTarget: built.exceededSoftTarget,
        paperSizeLabel: built.layout.paperSizeLabel,
        orientation: built.layout.orientation,
        pageWidthPt: built.layout.pageWidthPt,
        pageHeightPt: built.layout.pageHeightPt,
        marginPt: built.layout.marginPt,
        placedWidthPt: built.layout.placedWidthPt,
        placedHeightPt: built.layout.placedHeightPt,
        effectiveDpiX: built.layout.effectiveDpiX,
        effectiveDpiY: built.layout.effectiveDpiY,
        upscalingPrevented: built.layout.upscalingPrevented,
      };
    }
    pdfMs = Number((performance.now() - tPdf).toFixed(2));

    scheduleIdleTermination();
    onProgress?.('building-pdf', 100);

    const mb = pipelineRes.enhancement?.metricsBefore;
    const mf = pipelineRes.enhancement?.metricsFinal;

    return {
      status: pipelineRes.status,
      originalFile: file,
      previewBlob,
      previewMimeType,
      previewWidth,
      previewHeight,
      pdfBlob,
      pdfPageCount,
      pdfMeta,
      detectedQuad: pipelineRes.boundary.selection.normalizedQuad,
      confidence: {
        overall: pipelineRes.boundary.selection.heuristicConfidence,
        boundaryScore: pipelineRes.boundary.selection.heuristicConfidence,
        areaRatio: pipelineRes.boundary.selection.areaRatio,
        cornerAngleValid: pipelineRes.boundary.selection.cornerAngleValid,
        contrastScore: pipelineRes.boundary.selection.contrastScore,
        sharpnessBefore: mb?.sharpnessVariance ?? pipelineRes.boundary.diagnostics.sharpnessVariance,
        sharpnessAfter: mf?.sharpnessVariance ?? pipelineRes.boundary.diagnostics.sharpnessVariance,
        cropApplied: pipelineRes.boundary.outcome === 'warped',
        enhancementApplied: pipelineRes.enhancement?.enhancementApplied ?? false,
      },
      warnings,
      timingsMs: {
        total: Number((performance.now() - tTotal).toFixed(2)),
        validate: validateAndNormalizeMs,
        normalize: validateAndNormalizeMs,
        load: pipelineRes.loadMs,
        process: pipelineRes.timingsMs.total,
        pdf: pdfMs,
      },
    };
  }

  return {
    improveDocument,
    isWorkerActive: () => client?.isWorkerActive() ?? false,
    dispose,
  };
}
