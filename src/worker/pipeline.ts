import { resolveQualityResultStatus } from '../quality.js';
import type { QualityResultStatus, SmartToolsWarning } from '../types.js';
import { enhanceDocumentSafely, type SafeEnhanceResult } from './enhance.js';
import {
  detectAndWarpDocument,
  type DetectAndWarpOptions,
  type DetectAndWarpResult,
} from './geometry-detect.js';

export interface ProcessDocumentPipelineOptions extends DetectAndWarpOptions {
  /** Development/report flag to also return candidateEnhanced when reverted by guards. */
  retainCandidate?: boolean;
  /** Disable enhancement step (geometry-only mode). Default: true. */
  enableEnhancement?: boolean;
}

export interface ProcessDocumentPipelineResult {
  status: QualityResultStatus;
  boundary: DetectAndWarpResult;
  enhancement: SafeEnhanceResult | null;
  /** Final selected RGBA image (or null when original untouched file should be reused). */
  finalImage: { width: number; height: number; rgba: Uint8ClampedArray } | null;
  /** True only when pixels were genuinely altered by warp and/or safe enhancement. */
  modified: boolean;
  warnings: SmartToolsWarning[];
  timingsMs: {
    detect: number;
    warp: number;
    enhance: number;
    total: number;
  };
  leakedHandles: number;
}

/**
 * Combined Milestone 3 + Milestone 4 OpenCV processing pipeline:
 * 1. Boundary detection & optional perspective warp (M3)
 * 2. Quality assessment, conservative LAB-`L` enhancement & 9 quality guards (M4)
 *
 * Safe fallback chaining:
 * - Boundary fallback -> returns `fallback_original` with original untouched.
 * - Warp succeeded + enhancement rejected -> retains safe perspective-corrected result (`enhanced`).
 * - No crop needed + enhancement applied -> `enhanced_no_crop`.
 * - No crop needed + already readable -> `already_good` (unmodified!).
 */
export function processDocumentPipeline(
  cv: any,
  proxy: { width: number; height: number; rgba: Uint8ClampedArray },
  working: { width: number; height: number; rgba: Uint8ClampedArray },
  options?: ProcessDocumentPipelineOptions,
): ProcessDocumentPipelineResult {
  const tStart = performance.now();
  const boundary = detectAndWarpDocument(cv, proxy, working, options);
  const warnings: SmartToolsWarning[] = [...boundary.selection.warnings];

  // Never enhance uncertain / non-document / ambiguous / blurry fallback photographs.
  if (boundary.outcome === 'fallback_original' || options?.enableEnhancement === false) {
    const status = resolveQualityResultStatus({
      boundaryOutcome: boundary.outcome,
      enhancementApplied: false,
      isAlreadyGood: false,
    });
    return {
      status,
      boundary,
      enhancement: null,
      finalImage: boundary.warped,
      modified: boundary.outcome === 'warped' && boundary.warped !== null,
      warnings,
      timingsMs: {
        detect: boundary.timingsMs.detect,
        warp: boundary.timingsMs.warp,
        enhance: 0,
        total: Number((performance.now() - tStart).toFixed(2)),
      },
      leakedHandles: boundary.diagnostics.leakedHandles,
    };
  }

  const preEnhance = boundary.warped ?? working;
  const enhancement = enhanceDocumentSafely(cv, preEnhance, {
    retainCandidate: options?.retainCandidate,
  });
  warnings.push(...enhancement.warnings);

  const status = resolveQualityResultStatus({
    boundaryOutcome: boundary.outcome,
    enhancementApplied: enhancement.enhancementApplied,
    isAlreadyGood: enhancement.plan.isAlreadyGood,
  });

  const modified = boundary.outcome === 'warped' || enhancement.enhancementApplied;
  const finalImage = modified ? enhancement.output : null;

  return {
    status,
    boundary,
    enhancement,
    finalImage,
    modified,
    warnings,
    timingsMs: {
      detect: boundary.timingsMs.detect,
      warp: boundary.timingsMs.warp,
      enhance: enhancement.durationMs,
      total: Number((performance.now() - tStart).toFixed(2)),
    },
    leakedHandles: boundary.diagnostics.leakedHandles + enhancement.leakedHandles,
  };
}
