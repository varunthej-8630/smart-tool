import { useCallback, useEffect, useRef, useState } from 'react';
import { createSmartToolsEngine, type SmartToolsEngine } from '../engine.js';
import {
  isSmartToolsError,
  type ImproveResult,
  type PdfOptions,
  type ProcessingStage,
  type ScanFilterMode,
  type SmartToolsAssets,
  type SmartToolsError,
  type ValidationLimits,
} from '../types.js';
import { getCustomerErrorMessage } from './messages.js';

export type DocumentImproverPhase = 'idle' | 'processing' | 'ready' | 'error' | 'cancelled';

export interface UseDocumentImproverOptions {
  file: File | Blob | null;
  /** Host-managed shared engine instance (preferred for portals). */
  engine?: SmartToolsEngine;
  /** Used only when `engine` is not provided; hook owns and disposes the created engine. */
  assets?: SmartToolsAssets;
  limits?: ValidationLimits;
  pdfOptions?: PdfOptions;
  /** Called on cancellation or unexpected errors (distinct from quality fallback). */
  onError?: (error: SmartToolsError | Error) => void;
  /** Called whenever a real processing run completes (including fallback_original). */
  onResult?: (result: ImproveResult) => void;
}

export interface UseDocumentImproverState {
  phase: DocumentImproverPhase;
  stage: ProcessingStage | null;
  originalUrl: string | null;
  improvedUrl: string | null;
  pdfUrl: string | null;
  /** Currently selected scan filter (`normal` = cropped/straightened original colours; `enhanced` = cleaned & enhanced). */
  selectedFilter: ScanFilterMode;
  hasNormalVariant: boolean;
  hasEnhancedVariant: boolean;
  isBuildingPdf: boolean;
  selectFilter: (mode: ScanFilterMode) => Promise<void>;
  result: ImproveResult | null;
  error: unknown;
  errorMessage: string | null;
  isProcessing: boolean;
  improve: () => Promise<void>;
  cancel: () => void;
  retry: () => Promise<void>;
  reset: () => void;
}

function revokeIfSet(url: string | null) {
  if (url) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

/**
 * Reusable React hook wrapping `SmartToolsEngine` with:
 * - ZERO automatic processing on file selection or mount.
 * - Strict Object URL creation and revocation on file change / unmount.
 * - Monotonic generation guard + AbortController so stale runs never overwrite newer files.
 * - Safe ownership: disposes only an engine created internally by the hook.
 */
export function useDocumentImprover(
  options: UseDocumentImproverOptions,
): UseDocumentImproverState {
  const { file, engine: externalEngine, assets, limits, pdfOptions, onError, onResult } = options;

  const [phase, setPhase] = useState<DocumentImproverPhase>('idle');
  const [stage, setStage] = useState<ProcessingStage | null>(null);
  const [originalUrl, setOriginalUrl] = useState<string | null>(null);
  const [improvedUrl, setImprovedUrl] = useState<string | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [selectedFilter, setSelectedFilter] = useState<ScanFilterMode>('enhanced');
  const [isBuildingPdf, setIsBuildingPdf] = useState(false);
  const [result, setResult] = useState<ImproveResult | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const ownedEngineRef = useRef<SmartToolsEngine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const generationRef = useRef(0);
  const mountedRef = useRef(true);
  const originalUrlRef = useRef<string | null>(null);
  const improvedUrlRef = useRef<string | null>(null);
  const pdfUrlRef = useRef<string | null>(null);
  const normalUrlRef = useRef<string | null>(null);
  const enhancedUrlRef = useRef<string | null>(null);
  const cachedPdfsRef = useRef<Partial<Record<ScanFilterMode, { url: string; blob: Blob; meta: ImproveResult['pdfMeta'] }>>>({});

  const onErrorRef = useRef(onError);
  const onResultRef = useRef(onResult);
  onErrorRef.current = onError;
  onResultRef.current = onResult;

  const pdfOptionsRef = useRef(pdfOptions);
  pdfOptionsRef.current = pdfOptions;
  const limitsRef = useRef(limits);
  limitsRef.current = limits;

  const clearOutputUrls = useCallback(() => {
    const revoked = new Set<string>();
    const revokeOnce = (u: string | null | undefined) => {
      if (u && !revoked.has(u)) {
        revoked.add(u);
        revokeIfSet(u);
      }
    };
    revokeOnce(improvedUrlRef.current);
    revokeOnce(normalUrlRef.current);
    revokeOnce(enhancedUrlRef.current);
    revokeOnce(pdfUrlRef.current);
    revokeOnce(cachedPdfsRef.current.normal?.url);
    revokeOnce(cachedPdfsRef.current.enhanced?.url);
    improvedUrlRef.current = null;
    normalUrlRef.current = null;
    enhancedUrlRef.current = null;
    pdfUrlRef.current = null;
    cachedPdfsRef.current = {};
    if (mountedRef.current) {
      setImprovedUrl(null);
      setPdfUrl(null);
      setIsBuildingPdf(false);
    }
  }, []);

  const getOrCreateEngine = useCallback((): SmartToolsEngine => {
    if (externalEngine) return externalEngine;
    if (!ownedEngineRef.current) {
      if (!assets) {
        throw new Error('DocumentImprover requires either an `engine` instance or `assets` configuration.');
      }
      ownedEngineRef.current = createSmartToolsEngine({
        assets,
        limits: limitsRef.current,
      });
    }
    return ownedEngineRef.current;
  }, [externalEngine, assets]);

  // Reset cleanly whenever `file` changes — never trigger processing automatically!
  useEffect(() => {
    generationRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    revokeIfSet(originalUrlRef.current);
    originalUrlRef.current = null;
    clearOutputUrls();

    if (file) {
      const nextUrl = URL.createObjectURL(file);
      originalUrlRef.current = nextUrl;
      setOriginalUrl(nextUrl);
    } else {
      setOriginalUrl(null);
    }

    setResult(null);
    setStage(null);
    setError(null);
    setErrorMessage(null);
    setPhase('idle');
  }, [file, clearOutputUrls]);

  // Cancel active work, revoke URLs, and dispose owned engine on unmount.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      revokeIfSet(originalUrlRef.current);
      revokeIfSet(improvedUrlRef.current);
      revokeIfSet(normalUrlRef.current);
      revokeIfSet(enhancedUrlRef.current);
      revokeIfSet(pdfUrlRef.current);
      revokeIfSet(cachedPdfsRef.current.normal?.url ?? null);
      revokeIfSet(cachedPdfsRef.current.enhanced?.url ?? null);
      originalUrlRef.current = null;
      improvedUrlRef.current = null;
      normalUrlRef.current = null;
      enhancedUrlRef.current = null;
      pdfUrlRef.current = null;
      cachedPdfsRef.current = {};
      if (ownedEngineRef.current) {
        ownedEngineRef.current.dispose();
        ownedEngineRef.current = null;
      }
    };
  }, []);

  const cancel = useCallback(() => {
    generationRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (mountedRef.current) {
      setStage(null);
      setPhase('cancelled');
      setErrorMessage('Processing was cancelled. Your original file is unchanged.');
    }
  }, []);

  const reset = useCallback(() => {
    generationRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    clearOutputUrls();
    if (mountedRef.current) {
      setResult(null);
      setStage(null);
      setError(null);
      setErrorMessage(null);
      setPhase('idle');
    }
  }, [clearOutputUrls]);

  const improve = useCallback(async () => {
    if (!file) return;

    const gen = ++generationRef.current;
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    clearOutputUrls();
    setResult(null);
    setError(null);
    setErrorMessage(null);
    setStage('validating');
    setPhase('processing');

    try {
      const engine = getOrCreateEngine();
      const res = await engine.improveDocument(file, {
        pdf: pdfOptionsRef.current,
        signal: controller.signal,
        onProgress: (nextStage) => {
          if (!mountedRef.current || gen !== generationRef.current) return;
          setStage(nextStage);
        },
      });

      if (!mountedRef.current || gen !== generationRef.current) return;

      abortRef.current = null;
      const defaultFilter: ScanFilterMode =
        res.selectedFilter ?? (res.variants?.enhanced?.available ? 'enhanced' : 'normal');

      const normBlob = res.variants?.normal?.available ? res.variants.normal.blob : null;
      const enhBlob = res.variants?.enhanced?.available ? res.variants.enhanced.blob : null;
      const normUrl = normBlob ? URL.createObjectURL(normBlob) : null;
      const enhUrl = enhBlob ? URL.createObjectURL(enhBlob) : null;
      normalUrlRef.current = normUrl;
      enhancedUrlRef.current = enhUrl;

      const nextImprovedUrl =
        defaultFilter === 'normal' && normUrl
          ? normUrl
          : defaultFilter === 'enhanced' && enhUrl
            ? enhUrl
            : res.previewBlob === file && originalUrlRef.current
              ? null
              : URL.createObjectURL(res.previewBlob);
      const nextPdfUrl = res.pdfBlob ? URL.createObjectURL(res.pdfBlob) : null;

      if (nextPdfUrl && res.pdfBlob) {
        cachedPdfsRef.current[defaultFilter] = {
          url: nextPdfUrl,
          blob: res.pdfBlob,
          meta: res.pdfMeta,
        };
      }

      improvedUrlRef.current = nextImprovedUrl;
      pdfUrlRef.current = nextPdfUrl;
      setSelectedFilter(defaultFilter);
      setImprovedUrl(nextImprovedUrl);
      setPdfUrl(nextPdfUrl);
      setResult(res);
      setStage(null);
      setPhase('ready');
      onResultRef.current?.(res);
    } catch (err) {
      if (!mountedRef.current || gen !== generationRef.current) return;
      abortRef.current = null;
      setStage(null);
      if (isSmartToolsError(err) && err.code === 'ABORTED') {
        setPhase('cancelled');
        setError(err);
        setErrorMessage(getCustomerErrorMessage(err));
        return;
      }
      setPhase('error');
      setError(err);
      setErrorMessage(getCustomerErrorMessage(err));
      onErrorRef.current?.(err as SmartToolsError | Error);
    }
  }, [file, clearOutputUrls, getOrCreateEngine]);

  const selectFilter = useCallback(async (mode: ScanFilterMode) => {
    if (!result || !result.variants) return;
    const variant = mode === 'normal' ? result.variants.normal : result.variants.enhanced;
    if (!variant || !variant.available) return;

    const targetUrl = mode === 'normal' ? normalUrlRef.current : enhancedUrlRef.current;
    // Instant preview swap — ZERO re-detection, ZERO OpenCV worker call!
    setSelectedFilter(mode);
    if (targetUrl) {
      improvedUrlRef.current = targetUrl;
      setImprovedUrl(targetUrl);
    }

    const cachedPdf = cachedPdfsRef.current[mode];
    if (cachedPdf) {
      pdfUrlRef.current = cachedPdf.url;
      setPdfUrl(cachedPdf.url);
      setResult((prev) =>
        prev
          ? {
              ...prev,
              selectedFilter: mode,
              previewBlob: variant.blob,
              previewMimeType: variant.mimeType,
              previewWidth: variant.width,
              previewHeight: variant.height,
              pdfBlob: cachedPdf.blob,
              pdfMeta: cachedPdf.meta,
            }
          : prev,
      );
      return;
    }

    // Lazily generate PDF for the selected filter ONLY (reuses encoded Blob, zero double compression).
    const gen = generationRef.current;
    setIsBuildingPdf(true);
    try {
      const engine = getOrCreateEngine();
      const built = await engine.buildPdfFromVariant(variant, pdfOptionsRef.current);
      if (!mountedRef.current || gen !== generationRef.current) return;
      const newPdfUrl = URL.createObjectURL(built.pdfBlob);
      cachedPdfsRef.current[mode] = { url: newPdfUrl, blob: built.pdfBlob, meta: built.pdfMeta };
      pdfUrlRef.current = newPdfUrl;
      setPdfUrl(newPdfUrl);
      setResult((prev) =>
        prev
          ? {
              ...prev,
              selectedFilter: mode,
              previewBlob: variant.blob,
              previewMimeType: variant.mimeType,
              previewWidth: variant.width,
              previewHeight: variant.height,
              pdfBlob: built.pdfBlob,
              pdfPageCount: built.pdfPageCount,
              pdfMeta: built.pdfMeta,
            }
          : prev,
      );
    } catch {
      // Keep the preview swapped; PDF build failure doesn't destroy the valid scan.
    } finally {
      if (mountedRef.current && gen === generationRef.current) {
        setIsBuildingPdf(false);
      }
    }
  }, [result, getOrCreateEngine]);

  const retry = useCallback(async () => {
    await improve();
  }, [improve]);

  return {
    phase,
    stage,
    originalUrl,
    improvedUrl,
    pdfUrl,
    selectedFilter,
    hasNormalVariant: Boolean(result?.variants?.normal?.available),
    hasEnhancedVariant: Boolean(result?.variants?.enhanced?.available),
    isBuildingPdf,
    selectFilter,
    result,
    error,
    errorMessage,
    isProcessing: phase === 'processing',
    improve,
    cancel,
    retry,
    reset,
  };
}
