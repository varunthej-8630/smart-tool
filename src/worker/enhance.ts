import {
  assessImageQuality,
  checkEnhancementQualityGuards,
  evaluateEnhancementPlan,
  type EnhancementGuardResult,
  type EnhancementPlan,
  type QualityMetrics,
} from '../quality.js';
import type { SmartToolsWarning } from '../types.js';
import { createMatScope } from './mat-guard.js';

export interface SafeEnhanceResult {
  /** Final selected RGBA pixels (reverted to input if guards failed or no step needed). */
  output: { width: number; height: number; rgba: Uint8ClampedArray };
  /** Candidate enhanced RGBA before quality guards (null if no enhancement attempted). */
  candidateEnhanced: { width: number; height: number; rgba: Uint8ClampedArray } | null;
  enhancementApplied: boolean;
  revertedByGuard: boolean;
  appliedSteps: string[];
  plan: EnhancementPlan;
  metricsBefore: QualityMetrics;
  metricsAfterCandidate: QualityMetrics | null;
  metricsFinal: QualityMetrics;
  guardResult: EnhancementGuardResult | null;
  warnings: SmartToolsWarning[];
  durationMs: number;
  leakedHandles: number;
}

/**
 * Estimates low-frequency illumination on a downscaled grayscale L channel,
 * returning a full-size float/uint8 illumination map smoothly interpolated back.
 * Much faster and safer on mobile RAM than large full-resolution Gaussian kernels.
 */
function buildIlluminationMap(cv: any, lChan: any, scope: ReturnType<typeof createMatScope>): any {
  const w = lChan.cols;
  const h = lChan.rows;
  const smallW = Math.max(24, Math.round(w / 10));
  const smallH = Math.max(24, Math.round(h / 10));

  const small = scope.track(new cv.Mat());
  cv.resize(lChan, small, new cv.Size(smallW, smallH), 0, 0, cv.INTER_AREA);

  // Close small dark ink strokes out of the background estimate using morphological closing
  // with a modest elliptical kernel on the downscaled map.
  const kSize = Math.max(5, Math.min(15, (Math.round(Math.min(smallW, smallH) * 0.14) | 1)));
  const kernel = scope.track(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(kSize, kSize)));
  const bgClosed = scope.track(new cv.Mat());
  cv.morphologyEx(small, bgClosed, cv.MORPH_CLOSE, kernel);

  const bgBlurred = scope.track(new cv.Mat());
  cv.GaussianBlur(bgClosed, bgBlurred, new cv.Size(kSize, kSize), 0);

  const illumFull = scope.track(new cv.Mat());
  cv.resize(bgBlurred, illumFull, new cv.Size(w, h), 0, 0, cv.INTER_LINEAR);
  return illumFull;
}

/**
 * Performs conservative, non-destructive CIE LAB `L`-channel enhancement inside OpenCV,
 * leaving `a` and `b` color channels strictly untouched.
 *
 * Every enhancement is validated against 9 quality guards; if any guard fails, the
 * candidate is rejected and the exact pre-enhancement buffer is returned.
 */
export function enhanceDocumentSafely(
  cv: any,
  input: { width: number; height: number; rgba: Uint8ClampedArray },
  options?: { precomputedSharpness?: number; retainCandidate?: boolean },
): SafeEnhanceResult {
  const t0 = performance.now();
  const warnings: SmartToolsWarning[] = [];
  const appliedSteps: string[] = [];

  const metricsBefore = assessImageQuality(
    input.rgba,
    input.width,
    input.height,
    options?.precomputedSharpness,
  );
  const plan = evaluateEnhancementPlan(metricsBefore);

  if (!plan.applyIlluminationCorrection && !plan.applyClahe && !plan.applyMildSharpen) {
    if (plan.skipReason === 'SEVERE_BLUR') {
      warnings.push({
        code: 'SEVERE_BLUR',
        severity: 'warning',
        message: 'Document appears severely blurry; automatic enhancement was skipped.',
      });
    } else if (plan.skipReason === 'OVEREXPOSED_OR_GLARE') {
      warnings.push({
        code: 'ENHANCEMENT_SKIPPED_QUALITY_GUARD',
        severity: 'info',
        message: 'Document has heavy glare or overexposure; automatic enhancement was skipped to protect detail.',
      });
    }
    return {
      output: input,
      candidateEnhanced: null,
      enhancementApplied: false,
      revertedByGuard: false,
      appliedSteps: [],
      plan,
      metricsBefore,
      metricsAfterCandidate: null,
      metricsFinal: metricsBefore,
      guardResult: null,
      warnings,
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles: 0,
    };
  }

  let candidateRgba: Uint8ClampedArray | null = null;
  const scope = createMatScope();
  try {
    const srcRgba = scope.track(cv.matFromArray(input.height, input.width, cv.CV_8UC4, input.rgba));
    const rgb = scope.track(new cv.Mat());
    cv.cvtColor(srcRgba, rgb, cv.COLOR_RGBA2RGB);

    const lab = scope.track(new cv.Mat());
    cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);

    const channels = scope.track(new cv.MatVector());
    cv.split(lab, channels);

    let lCurr = scope.track(channels.get(0));
    const aOrig = scope.track(channels.get(1));
    const bOrig = scope.track(channels.get(2));

    // Step 1: Conservative low-frequency illumination normalization (only gated for light paper)
    if (plan.applyIlluminationCorrection) {
      const illum = buildIlluminationMap(cv, lCurr, scope);
      const targetBg = Math.min(242, Math.max(216, metricsBefore.p90));
      const lData = lCurr.data as Uint8Array;
      const iData = illum.data as Uint8Array;
      const outL = new Uint8Array(lData.length);
      const alpha = plan.illuminationBlendAlpha;
      const invAlpha = 1 - alpha;

      for (let i = 0; i < lData.length; i++) {
        const orig = lData[i]!;
        const bg = Math.max(55, iData[i]!);
        // Gentle division capped so shadows lift without erasing faint strokes or cream tones.
        const gain = Math.min(2.1, targetBg / bg);
        const norm = Math.min(255, orig * gain);
        outL[i] = Math.round(orig * invAlpha + norm * alpha);
      }

      const lNormMat = scope.track(cv.matFromArray(input.height, input.width, cv.CV_8UC1, outL));
      lCurr = lNormMat;
      appliedSteps.push('illumination-correction');
    }

    // Step 2: Conditional gentle CLAHE (blended with pre-CLAHE luminance)
    if (plan.applyClahe) {
      const clahe = scope.track(new cv.CLAHE(1.4, new cv.Size(8, 8)));
      const lClahe = scope.track(new cv.Mat());
      clahe.apply(lCurr, lClahe);
      const lBlended = scope.track(new cv.Mat());
      cv.addWeighted(lCurr, 1 - plan.claheBlendAlpha, lClahe, plan.claheBlendAlpha, 0, lBlended);
      lCurr = lBlended;
      appliedSteps.push('gentle-clahe');
    }

    // Step 3: Conditional mild unsharp mask
    if (plan.applyMildSharpen) {
      const blurred = scope.track(new cv.Mat());
      cv.GaussianBlur(lCurr, blurred, new cv.Size(0, 0), 1.0);
      const sharpened = scope.track(new cv.Mat());
      cv.addWeighted(lCurr, 1 + plan.sharpenAmount, blurred, -plan.sharpenAmount, 0, sharpened);
      lCurr = sharpened;
      appliedSteps.push('mild-sharpen');
    }

    // Merge strictly untouched a/b channels back with enhanced L.
    const mergedVec = scope.track(new cv.MatVector());
    mergedVec.push_back(lCurr);
    mergedVec.push_back(aOrig);
    mergedVec.push_back(bOrig);
    const labOut = scope.track(new cv.Mat());
    cv.merge(mergedVec, labOut);

    const rgbOut = scope.track(new cv.Mat());
    cv.cvtColor(labOut, rgbOut, cv.COLOR_Lab2RGB);
    const rgbaOut = scope.track(new cv.Mat());
    cv.cvtColor(rgbOut, rgbaOut, cv.COLOR_RGB2RGBA);

    candidateRgba = new Uint8ClampedArray(rgbaOut.data);
  } finally {
    scope.releaseAll();
  }
  const leakedHandles = scope.count;

  const metricsAfterCandidate = assessImageQuality(candidateRgba!, input.width, input.height);
  const guardResult = checkEnhancementQualityGuards(
    input.rgba,
    input.width,
    input.height,
    candidateRgba!,
    input.width,
    input.height,
    metricsBefore,
    metricsAfterCandidate,
  );

  if (!guardResult.passed) {
    warnings.push({
      code: 'ENHANCEMENT_SKIPPED_QUALITY_GUARD',
      severity: 'info',
      message: `Automatic enhancement was reverted to protect content (${guardResult.violations.map((v) => v.code).join(', ')}).`,
    });
    return {
      output: input,
      candidateEnhanced: options?.retainCandidate
        ? { width: input.width, height: input.height, rgba: candidateRgba! }
        : null,
      enhancementApplied: false,
      revertedByGuard: true,
      appliedSteps,
      plan,
      metricsBefore,
      metricsAfterCandidate,
      metricsFinal: metricsBefore,
      guardResult,
      warnings,
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles,
    };
  }

  return {
    output: { width: input.width, height: input.height, rgba: candidateRgba! },
    candidateEnhanced: options?.retainCandidate
      ? { width: input.width, height: input.height, rgba: candidateRgba! }
      : null,
    enhancementApplied: true,
    revertedByGuard: false,
    appliedSteps,
    plan,
    metricsBefore,
    metricsAfterCandidate,
    metricsFinal: metricsAfterCandidate,
    guardResult,
    warnings,
    durationMs: Number((performance.now() - t0).toFixed(2)),
    leakedHandles,
  };
}
