import React, { useMemo, useState } from 'react';
import type { SmartToolsEngine } from '../engine.js';
import type {
  ImproveResult,
  PdfOptions,
  PrintHubPaperSize,
  SmartToolsAssets,
  SmartToolsError,
  ValidationLimits,
} from '../types.js';
import { getCustomerStageLabel, getStatusPresentation } from './messages.js';
import { useDocumentImprover } from './useDocumentImprover.js';

export interface DocumentImproverProps {
  /** Selected JPEG or PNG document photograph. Never processed automatically on change. */
  file: File | Blob;
  /** Shared host-owned engine instance (recommended). */
  engine?: SmartToolsEngine;
  /** Self-hosted asset URLs used if host does not pass `engine`. */
  assets?: SmartToolsAssets;
  /** Host-controlled paper size override (takes precedence over `pdfOptions.pageMode`). */
  paperSize?: PrintHubPaperSize;
  /** Optional PDF configuration passed to the engine. */
  pdfOptions?: PdfOptions;
  /** Optional validation limit overrides. */
  limits?: ValidationLimits;
  /** Explicit callback invoked only when the user clicks the accept action. */
  onAccept: (result: ImproveResult) => void;
  /** Explicit callback invoked when the user chooses to keep their original file. */
  onKeepOriginal: (file: File | Blob, result?: ImproveResult) => void;
  /** Optional error callback for non-fallback errors. */
  onError?: (error: SmartToolsError | Error) => void;
  /** Optional result callback fired after processing finishes (useful for dev diagnostics). */
  onResult?: (result: ImproveResult) => void;
  /** Whether to show a Download PDF link when a PDF was generated. Default: true. */
  allowPdfDownload?: boolean;
  /** Optional suggested filename for the downloaded PDF. */
  downloadFileName?: string;
  /** Optional extra CSS class name. */
  className?: string;
}

/**
 * Reusable, one-click PrintHub Smart Tools React component.
 *
 * - No automatic processing on upload.
 * - No manual editing, sliders, crop handles, or filters.
 * - No authentication, billing, document storage, print queue, or auto-printing logic.
 * - Strict CSP safe (no inline `<style>` tags; import `@printhub/smart-tools/react/styles.css`).
 */
export function DocumentImprover(props: DocumentImproverProps): React.ReactElement {
  const {
    file,
    engine,
    assets,
    paperSize,
    pdfOptions,
    limits,
    onAccept,
    onKeepOriginal,
    onError,
    onResult,
    allowPdfDownload = true,
    downloadFileName,
    className,
  } = props;

  const [compareMode, setCompareMode] = useState<'side-by-side' | 'improved' | 'original'>('side-by-side');

  const mergedPdfOptions = useMemo<PdfOptions | undefined>(() => {
    if (!paperSize && !pdfOptions) return undefined;
    return {
      ...pdfOptions,
      ...(paperSize ? { hostPaperSize: paperSize } : {}),
    };
  }, [paperSize, pdfOptions]);

  const improver = useDocumentImprover({
    file,
    engine,
    assets,
    limits,
    pdfOptions: mergedPdfOptions,
    onError,
    onResult,
  });

  const presentation = improver.result
    ? getStatusPresentation(
        improver.result.status,
        improver.result.confidence.cropApplied,
        improver.result.confidence.enhancementApplied,
      )
    : null;

  const showImprovedFrame = Boolean(
    improver.result &&
      improver.improvedUrl &&
      (improver.result.status === 'enhanced' || improver.result.status === 'enhanced_no_crop'),
  );

  const safeDownloadName = useMemo(() => {
    if (downloadFileName) return downloadFileName;
    if (typeof File !== 'undefined' && file instanceof File && file.name) {
      const base = file.name.replace(/\.[^.]+$/, '');
      return `${base || 'document'}-improved.pdf`;
    }
    return 'document-improved.pdf';
  }, [downloadFileName, file]);

  return (
    <section
      className={['ph-si-root', className].filter(Boolean).join(' ')}
      aria-label="Document improvement"
    >
      {/* IDLE — Original preview + single primary Improve Document button */}
      {improver.phase === 'idle' && (
        <div className="ph-si-panel">
          {improver.originalUrl && (
            <figure className="ph-si-frame">
              <figcaption className="ph-si-label">Original document</figcaption>
              <img
                src={improver.originalUrl}
                alt="Original uploaded document preview"
                className="ph-si-img"
              />
            </figure>
          )}
          <div className="ph-si-actions">
            <button
              type="button"
              className="ph-si-btn ph-si-btn-primary"
              onClick={() => void improver.improve()}
            >
              Improve Document
            </button>
            <button
              type="button"
              className="ph-si-btn ph-si-btn-secondary"
              onClick={() => onKeepOriginal(file)}
            >
              Keep original
            </button>
          </div>
        </div>
      )}

      {/* PROCESSING — Real engine stages only (no fabricated percentages) */}
      {improver.phase === 'processing' && (
        <div className="ph-si-panel" role="status" aria-live="polite">
          {improver.originalUrl && (
            <figure className="ph-si-frame ph-si-frame-dim">
              <figcaption className="ph-si-label">Original document</figcaption>
              <img
                src={improver.originalUrl}
                alt="Original document being improved"
                className="ph-si-img"
              />
            </figure>
          )}
          <div className="ph-si-progress">
            <span className="ph-si-spinner" aria-hidden="true" />
            <span className="ph-si-stage-text">
              {getCustomerStageLabel(improver.stage)}…
            </span>
          </div>
          <div className="ph-si-actions">
            <button
              type="button"
              className="ph-si-btn ph-si-btn-secondary"
              onClick={improver.cancel}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* READY — Outcome banner, comparison, explicit accept / keep original */}
      {improver.phase === 'ready' && improver.result && presentation && (
        <div className="ph-si-panel">
          <div
            className={`ph-si-banner ph-si-banner-${presentation.tone}`}
            role="status"
            aria-live="polite"
          >
            <strong className="ph-si-banner-title">{presentation.title}</strong>
            <p className="ph-si-banner-desc">{presentation.description}</p>
          </div>

          {showImprovedFrame && improver.hasNormalVariant && improver.hasEnhancedVariant && (
            <div className="ph-si-compare-tabs" role="group" aria-label="Scan filter">
              <button
                type="button"
                aria-pressed={improver.selectedFilter === 'normal'}
                className={`ph-si-tab ${improver.selectedFilter === 'normal' ? 'ph-si-tab-active' : ''}`}
                onClick={() => void improver.selectFilter('normal')}
              >
                Normal
              </button>
              <button
                type="button"
                aria-pressed={improver.selectedFilter === 'enhanced'}
                className={`ph-si-tab ${improver.selectedFilter === 'enhanced' ? 'ph-si-tab-active' : ''}`}
                onClick={() => void improver.selectFilter('enhanced')}
              >
                Enhanced
              </button>
            </div>
          )}

          {showImprovedFrame && (
            <div className="ph-si-compare-tabs" role="tablist" aria-label="Preview mode">
              {(['side-by-side', 'improved', 'original'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  aria-selected={compareMode === mode}
                  className={`ph-si-tab ${compareMode === mode ? 'ph-si-tab-active' : ''}`}
                  onClick={() => setCompareMode(mode)}
                >
                  {mode === 'side-by-side'
                    ? 'Compare'
                    : mode === 'improved'
                      ? 'Improved'
                      : 'Original'}
                </button>
              ))}
            </div>
          )}

          <div
            className={`ph-si-grid ${
              showImprovedFrame && compareMode === 'side-by-side' ? 'ph-si-grid-two' : 'ph-si-grid-one'
            }`}
          >
            {(!showImprovedFrame || compareMode === 'side-by-side' || compareMode === 'original') &&
              improver.originalUrl && (
                <figure className="ph-si-frame">
                  <figcaption className="ph-si-label">Original</figcaption>
                  <img
                    src={improver.originalUrl}
                    alt="Original uploaded document"
                    className="ph-si-img"
                  />
                </figure>
              )}

            {showImprovedFrame &&
              (compareMode === 'side-by-side' || compareMode === 'improved') &&
              improver.improvedUrl && (
                <figure className="ph-si-frame ph-si-frame-highlight">
                  <figcaption className="ph-si-label">
                    {improver.hasNormalVariant && improver.hasEnhancedVariant
                      ? improver.selectedFilter === 'normal'
                        ? 'Normal scan'
                        : 'Enhanced scan'
                      : 'Improved'}
                  </figcaption>
                  <img
                    src={improver.improvedUrl}
                    alt="Improved document preview"
                    className="ph-si-img"
                  />
                </figure>
              )}
          </div>

          <div className="ph-si-actions">
            {showImprovedFrame ? (
              <>
                <button
                  type="button"
                  className="ph-si-btn ph-si-btn-primary"
                  onClick={() => onAccept(improver.result!)}
                >
                  Use improved document
                </button>
                <button
                  type="button"
                  className="ph-si-btn ph-si-btn-secondary"
                  onClick={() => onKeepOriginal(file, improver.result!)}
                >
                  Keep original
                </button>
              </>
            ) : (
              <button
                type="button"
                className="ph-si-btn ph-si-btn-primary"
                onClick={() => onKeepOriginal(file, improver.result!)}
              >
                Keep original
              </button>
            )}

            {allowPdfDownload && improver.pdfUrl && !improver.isBuildingPdf && (
              <a
                href={improver.pdfUrl}
                download={safeDownloadName}
                className="ph-si-btn ph-si-btn-ghost"
              >
                Download PDF
              </a>
            )}
            {allowPdfDownload && improver.isBuildingPdf && (
              <span className="ph-si-btn ph-si-btn-ghost" aria-live="polite">
                Preparing PDF…
              </span>
            )}
          </div>
        </div>
      )}

      {/* ERROR / CANCELLED — Distinct from quality fallback */}
      {(improver.phase === 'error' || improver.phase === 'cancelled') && (
        <div className="ph-si-panel">
          <div
            className={`ph-si-banner ${
              improver.phase === 'error' ? 'ph-si-banner-warning' : 'ph-si-banner-neutral'
            }`}
            role="alert"
          >
            <strong className="ph-si-banner-title">
              {improver.phase === 'cancelled' ? 'Cancelled' : 'Could not process document'}
            </strong>
            <p className="ph-si-banner-desc">{improver.errorMessage}</p>
          </div>

          {improver.originalUrl && (
            <figure className="ph-si-frame">
              <figcaption className="ph-si-label">Original document</figcaption>
              <img
                src={improver.originalUrl}
                alt="Original uploaded document"
                className="ph-si-img"
              />
            </figure>
          )}

          <div className="ph-si-actions">
            <button
              type="button"
              className="ph-si-btn ph-si-btn-primary"
              onClick={() => void improver.retry()}
            >
              {improver.phase === 'cancelled' ? 'Improve Document' : 'Try again'}
            </button>
            <button
              type="button"
              className="ph-si-btn ph-si-btn-secondary"
              onClick={() => onKeepOriginal(file)}
            >
              Keep original
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
