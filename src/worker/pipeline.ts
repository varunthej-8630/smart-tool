import {
  assessImageQuality,
  isEligibleForFullFrameEnhancement,
  resolveQualityResultStatus,
} from '../quality.js';
import type { QualityResultStatus, SmartToolsWarning } from '../types.js';
import { maybeDewarpCurvedPage, type DewarpResult } from './dewarp.js';
import { enhanceDocumentSafely, type SafeEnhanceResult } from './enhance.js';
import {
  detectAndCorrectSemanticOrientation,
  type SemanticOrientationResult,
} from './orientation.js';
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
  /** Disable conservative curved-page dewarping. Default: true. */
  enableDewarp?: boolean;
  /** Disable semantic 0/90/180/270 text-line orientation correction. Default: true. */
  enableSemanticOrientation?: boolean;
}

export interface ProcessDocumentPipelineResult {
  status: QualityResultStatus;
  boundary: DetectAndWarpResult;
  orientation: Omit<SemanticOrientationResult, 'output'> | null;
  dewarp: Omit<DewarpResult, 'output'> | null;
  enhancement: SafeEnhanceResult | null;
  /** Rectified (cropped, oriented, dewarped) image BEFORE enhancement for the Normal scan variant. */
  normalImage: { width: number; height: number; rgba: Uint8ClampedArray } | null;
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
      orientation: null,
      dewarp: null,
      enhancement: null,
      normalImage: boundary.warped,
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
        orientation: null,
        dewarp: null,
        enhancement: null,
        normalImage: null,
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
        orientation: null,
        dewarp: null,
        enhancement,
        normalImage: null,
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
      orientation: null,
      dewarp: null,
      enhancement,
      normalImage: null,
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

  let preEnhance = boundary.warped ?? working;
  let orientationMeta: Omit<SemanticOrientationResult, 'output'> | null = null;
  let orientationLeaks = 0;
  let dewarpMeta: Omit<DewarpResult, 'output'> | null = null;
  let dewarpLeaks = 0;

  // Semantic 0/90/180/270 orientation correction on cropped/rectified documents
  // (EXIF alone does not catch upright-encoded photos containing a sideways card/document).
  if (boundary.warped && options?.enableSemanticOrientation !== false) {
    const orientRes = detectAndCorrectSemanticOrientation(cv, preEnhance);
    orientationLeaks = orientRes.leakedHandles;
    orientationMeta = {
      applied: orientRes.applied,
      rotationDeg: orientRes.rotationDeg,
      axis: orientRes.axis,
      rawAxisRatio: orientRes.rawAxisRatio,
      smearAxisRatio: orientRes.smearAxisRatio,
      uprightConfidence: orientRes.uprightConfidence,
      orientationUncertain: orientRes.orientationUncertain,
      reason: orientRes.reason,
      durationMs: orientRes.durationMs,
      leakedHandles: orientRes.leakedHandles,
    };
    if (orientRes.applied) {
      preEnhance = orientRes.output;
    }
    if (orientRes.orientationUncertain) {
      warnings.push({
        code: 'ORIENTATION_UNVERIFIED',
        severity: 'warning',
        message: orientRes.applied
          ? `Document appeared sideways and was rotated ${orientRes.rotationDeg}°; upright direction could not be fully guaranteed without OCR.`
          : 'Document appears sideways, but upright direction could not be confirmed automatically without OCR.',
      });
    }
  }

  // Conservative curved-page dewarping ONLY after clean perspective alignment & orientation (no double resample on flat pages).
  if (boundary.warped && options?.enableDewarp !== false) {
    const dewarpRes = maybeDewarpCurvedPage(cv, preEnhance);
    dewarpLeaks = dewarpRes.leakedHandles;
    dewarpMeta = {
      applied: dewarpRes.applied,
      bowRatio: dewarpRes.bowRatio,
      supportingCurves: dewarpRes.supportingCurves,
      minJacobianY: dewarpRes.minJacobianY,
      skipReason: dewarpRes.skipReason,
      durationMs: dewarpRes.durationMs,
      leakedHandles: dewarpRes.leakedHandles,
    };
    if (dewarpRes.applied) {
      preEnhance = dewarpRes.output;
    }
  }

  const enhancement = enhanceDocumentSafely(cv, preEnhance, {
    retainCandidate: options?.retainCandidate,
    roiInsetRatio: boundary.warped ? 0.05 : 0.04,
  });
  warnings.push(...enhancement.warnings);

  const status = resolveQualityResultStatus({
    boundaryOutcome: boundary.outcome,
    enhancementApplied:
      enhancement.enhancementApplied ||
      (orientationMeta?.applied ?? false) ||
      (dewarpMeta?.applied ?? false),
    isAlreadyGood: enhancement.plan.isAlreadyGood,
  });

  const modified =
    boundary.outcome === 'warped' ||
    (orientationMeta?.applied ?? false) ||
    (dewarpMeta?.applied ?? false) ||
    enhancement.enhancementApplied;
  const finalImage = modified ? enhancement.output : null;
  // Normal scan variant exists strictly when genuine geometry rectification occurred
  // (crop/warp, semantic rotation, or dewarp) — never disguise an uncropped photo as Normal scan.
  const hasRectifiedGeometry =
    boundary.outcome === 'warped' ||
    (orientationMeta?.applied ?? false) ||
    (dewarpMeta?.applied ?? false);
  const normalImage = hasRectifiedGeometry ? preEnhance : null;

  return {
    status,
    boundary,
    orientation: orientationMeta,
    dewarp: dewarpMeta,
    enhancement,
    normalImage,
    finalImage,
    modified,
    warnings,
    timingsMs: {
      detect: boundary.timingsMs.detect,
      warp: boundary.timingsMs.warp,
      enhance: enhancement.durationMs,
      total: Number((performance.now() - tStart).toFixed(2)),
    },
    leakedHandles:
      boundary.diagnostics.leakedHandles +
      orientationLeaks +
      dewarpLeaks +
      enhancement.leakedHandles,
  };
}
