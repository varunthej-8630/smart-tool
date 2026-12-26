import {
  assessImageQuality,
  isEligibleForFullFrameEnhancement,
  resolveQualityResultStatus,
} from '../quality.js';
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
 * Combined Milestone 3 + Milestone 4 OpenCV processing pipeline with decoupled decisions:
 * 1. Safe cropping & perspective correction (M3)
 * 2. Independent safe full-frame or cropped readability enhancement + 9 quality guards (M4)
 *
 * Key decoupling behavior:
 * - If boundary detection falls back (e.g. curved notebook edges, textured desk, partial edge,
 *   or rejected internal box), we do NOT automatically abandon enhancement. If the image passes
 *   conservative document-likeness eligibility (not blurry, not vivid landscape photo, not noisy,
 *   not overexposed), we attempt safe full-frame enhancement WITHOUT cropping.
 * - If safe full-frame enhancement succeeds -> `enhanced_no_crop`.
 * - If boundary warp succeeded and enhancement fails guards -> retains safe warped result (`enhanced`).
 * - If no crop needed and document is already clean -> `already_good` (original untouched!).
 * - If neither safe crop nor safe enhancement applies -> `fallback_original` (original untouched!).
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

  if (options?.enableEnhancement === false) {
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

  // Decoupled full-frame enhancement when cropping was skipped/rejected safely.
  if (boundary.outcome === 'fallback_original') {
    // Inset stats by 14% on uncropped photos so surrounding desk/table texture doesn't pollute paper metrics.
    const preMetrics = assessImageQuality(working.rgba, working.width, working.height, {
      roiInsetRatio: 0.14,
    });
    const eligibility = isEligibleForFullFrameEnhancement(preMetrics);
    if (!eligibility.eligible) {
      return {
        status: 'fallback_original',
        boundary,
        enhancement: null,
        finalImage: null,
        modified: false,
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

    const enhancement = enhanceDocumentSafely(cv, working, {
      retainCandidate: options?.retainCandidate,
      roiInsetRatio: 0.14,
    });
    warnings.push(...enhancement.warnings);

    if (enhancement.enhancementApplied) {
      return {
        status: 'enhanced_no_crop',
        boundary,
        enhancement,
        finalImage: enhancement.output,
        modified: true,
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

    return {
      status: enhancement.plan.isAlreadyGood ? 'already_good' : 'fallback_original',
      boundary,
      enhancement,
      finalImage: null,
      modified: false,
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

  const preEnhance = boundary.warped ?? working;
  const enhancement = enhanceDocumentSafely(cv, preEnhance, {
    retainCandidate: options?.retainCandidate,
    roiInsetRatio: boundary.warped ? 0.05 : 0.04,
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
