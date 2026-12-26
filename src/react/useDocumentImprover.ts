import { useCallback, useEffect, useRef, useState } from 'react';
import { createSmartToolsEngine, type SmartToolsEngine } from '../engine.js';
import {
  isSmartToolsError,
  type ImproveResult,
  type PdfOptions,
  type ProcessingStage,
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

  const onErrorRef = useRef(onError);
  const onResultRef = useRef(onResult);
  onErrorRef.current = onError;
  onResultRef.current = onResult;

  const pdfOptionsRef = useRef(pdfOptions);
  pdfOptionsRef.current = pdfOptions;
  const limitsRef = useRef(limits);
  limitsRef.current = limits;

  const clearOutputUrls = useCallback(() => {
    revokeIfSet(improvedUrlRef.current);
    revokeIfSet(pdfUrlRef.current);
    improvedUrlRef.current = null;
    pdfUrlRef.current = null;
    if (mountedRef.current) {
      setImprovedUrl(null);
      setPdfUrl(null);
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
      revokeIfSet(pdfUrlRef.current);
      originalUrlRef.current = null;
      improvedUrlRef.current = null;
      pdfUrlRef.current = null;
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
      const nextImprovedUrl =
        res.previewBlob === file && originalUrlRef.current
          ? null
          : URL.createObjectURL(res.previewBlob);
      const nextPdfUrl = res.pdfBlob ? URL.createObjectURL(res.pdfBlob) : null;

      improvedUrlRef.current = nextImprovedUrl;
      pdfUrlRef.current = nextPdfUrl;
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

  const retry = useCallback(async () => {
    await improve();
  }, [improve]);

  return {
    phase,
    stage,
    originalUrl,
    improvedUrl,
    pdfUrl,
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
