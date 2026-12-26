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

export interface SafeEnhanceOptions {
  precomputedSharpness?: number;
  retainCandidate?: boolean;
  /** Margin inset ratio for paper-interior quality stats (0.05 cropped, 0.14 uncropped fallback). */
  roiInsetRatio?: number;
}

/**
 * Computes a colour-preserving Scan Clean ("Magic Color") luminance image:
 * 1. Local illumination division lifts shadowed / dim grey paper smoothly toward clean paper white (~248).
 * 2. Adaptive ink-darkening tone curve deepens faint blue/black pen & pencil strokes while keeping
 *    a smooth paper shoulder (capped at ~248, never crushing watermarks/faint strokes to 255).
 * 3. Smooths only confirmed blank near-paper pixels (`r >= 0.96`) so WhatsApp JPEG blotches and
 *    paper grain clean up without touching a single character or ruled line.
 * 4. Untouched CIE LAB `a`/`b` channels preserve red rulings, blue ink, stamps, and signatures.
 */
function applyScanCleanLuminance(
  cv: any,
  lCurr: any,
  illum: any,
  width: number,
  height: number,
  roiInsetRatio: number,
  noiseEstimate: number,
  scope: ReturnType<typeof createMatScope>,
): any {
  const lData = lCurr.data as Uint8Array;
  const iData = illum.data as Uint8Array;
  const n = lData.length;

  // Step 1: Relative paper reflectance ratio (0..255 scaled around 230 = pure paper).
  const ratioU8 = new Uint8Array(n);
  const targetRef = 230;
  for (let i = 0; i < n; i++) {
    const bg = Math.max(45, iData[i]!);
    const val = (lData[i]! / bg) * targetRef;
    ratioU8[i] = val <= 0 ? 0 : val >= 255 ? 255 : Math.round(val);
  }

  // Measure normalized interior histogram (ignores desk/dark cropped seam).
  const x0 = Math.floor(width * roiInsetRatio);
  const y0 = Math.floor(height * roiInsetRatio);
  const x1 = Math.max(x0 + 4, Math.ceil(width * (1 - roiInsetRatio)));
  const y1 = Math.max(y0 + 4, Math.ceil(height * (1 - roiInsetRatio)));
  const hist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 50_000)));
  let total = 0;
  for (let y = y0; y < y1; y += step) {
    const rowOff = y * width;
    for (let x = x0; x < x1; x += step) {
      hist[ratioU8[rowOff + x]!]!++;
      total++;
    }
  }
  const pct = (p: number): number => {
    if (total === 0) return 128;
    const target = total * p;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i]!;
      if (acc >= target) return i;
    }
    return 255;
  };

  const p01 = pct(0.01);
  const p05 = pct(0.05);
  const p50 = pct(0.50);
  const p78 = pct(0.78);
  const paperSpread = Math.max(18, p78 - p01);

  // Adaptive white shoulder: slightly lower only when paper is very clean & uniform;
  // strictly keep faint strokes (anything > ~6% darker than local paper) well below white.
  const whitePoint = Math.max(208, Math.min(228, p78 - 2));
  // Smooth paper floor: target crisp white `248` (below 252 highlight-clipping threshold!).
  const targetPaperWhite = 248;

  // Dynamic black/ink stretch floor (never crushes text to 0 — keeps anti-aliased strokes printable).
  // When handwriting is very faint (e.g. `real-notebook.jpg`: p01~154, p78~230, spread~76),
  // map the ink range firmly downward so faint pen turns dark & clear!
  const isFaintInk = paperSpread < 115 && p05 > 130;
  const inkBlackAnchor = isFaintInk ? Math.max(95, p01 - 12) : Math.max(40, p01 - 6);
  const inkOutputFloor = isFaintInk ? 26 : 16;
  const gamma = isFaintInk ? 1.55 : 1.25;

  // Build smooth continuous 256-entry LUT (zero harsh binary thresholding!).
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    if (v >= whitePoint) {
      // Smooth ease from 243..248 for clean white paper (preserves subtle gradients/watermarks).
      const t = Math.min(1, (v - whitePoint) / Math.max(1, 255 - whitePoint));
      lut[v] = Math.round(244 + t * (targetPaperWhite - 244));
    } else if (v <= inkBlackAnchor) {
      // Compress dark strokes gently toward crisp print-black floor (no blocky clipping).
      const t = Math.max(0, v / Math.max(1, inkBlackAnchor));
      lut[v] = Math.round(inkOutputFloor * (0.45 + 0.55 * t));
    } else {
      // Active midtone / faint-ink curve: smooth power curve darkens handwriting & ruled lines
      // while easing cleanly into white paper.
      const u = (v - inkBlackAnchor) / Math.max(1, whitePoint - inkBlackAnchor);
      const curved = Math.pow(u, gamma);
      // Slight gentle boost for near-paper background transitions (u > 0.80) so smudges fade out.
      const shoulder = u > 0.80 ? Math.pow((u - 0.80) / 0.20, 2) * 0.14 : 0;
      const out = Math.min(1, curved + shoulder * (1 - curved));
      lut[v] = Math.round(inkOutputFloor + out * (244 - inkOutputFloor));
    }
  }

  // Lightly smooth confirmed near-paper background ONLY (keeps ink edges razor-sharp!).
  const ratioMat = scope.track(cv.matFromArray(height, width, cv.CV_8UC1, ratioU8));
  const bgSmooth = scope.track(new cv.Mat());
  const smoothR = noiseEstimate > 2.5 ? 5 : 3;
  cv.GaussianBlur(ratioMat, bgSmooth, new cv.Size(smoothR, smoothR), 0);
  const bgData = bgSmooth.data as Uint8Array;

  const outL = new Uint8Array(n);
  const cleanPaperGate = Math.max(204, Math.min(224, p50 - 6, whitePoint - 4));
  for (let i = 0; i < n; i++) {
    const r = ratioU8[i]!;
    const mapped = lut[r]!;
    if (r >= cleanPaperGate) {
      // Blend toward smoothed background on confirmed empty paper to remove JPEG blotches/grain.
      const sm = lut[bgData[i]!]!;
      outL[i] = Math.round(mapped * 0.35 + sm * 0.65);
    } else {
      outL[i] = mapped;
    }
  }

  return scope.track(cv.matFromArray(height, width, cv.CV_8UC1, outL));
}

/**
 * Performs conservative, non-destructive CIE LAB `L`-channel enhancement inside OpenCV,
 * leaving `a` and `b` color channels strictly untouched.
 *
 * Automatically chooses between:
 * - `scan-clean` (colour-preserving Magic Color for confirmed white/light-neutral documents)
 * - `gentle-safe` (conservative LAB-L lift for coloured documents, certificates, IDs, photos)
 *
 * Every enhancement is validated against quality guards; if any guard fails, the
 * candidate is rejected and the exact pre-enhancement buffer is returned.
 */
export function enhanceDocumentSafely(
  cv: any,
  input: { width: number; height: number; rgba: Uint8ClampedArray },
  options?: SafeEnhanceOptions,
): SafeEnhanceResult {
  const t0 = performance.now();
  const warnings: SmartToolsWarning[] = [];
  const appliedSteps: string[] = [];
  const roiInsetRatio = options?.roiInsetRatio ?? 0.04;

  const metricsBefore = assessImageQuality(input.rgba, input.width, input.height, {
    providedSharpness: options?.precomputedSharpness,
    roiInsetRatio,
  });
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

    // Step 1: Automatic profile-based illumination normalization & paper cleaning
    if (plan.profile === 'id-safe') {
      // ID-card & photo-safe profile: VERY gentle shadow/lighting lift ONLY.
      // Preserves portrait skin tones, government symbols, tricolor, security patterns, QR codes,
      // and avoids amplifying glossy lamination reflections, fabric texture, or JPEG compression noise.
      const illum = buildIlluminationMap(cv, lCurr, scope);
      const lData = lCurr.data as Uint8Array;
      const iData = illum.data as Uint8Array;
      const outL = new Uint8Array(lData.length);
      const targetBg = Math.min(242, Math.max(218, metricsBefore.backgroundLuminance));

      for (let i = 0; i < lData.length; i++) {
        const orig = lData[i]!;
        // Protect bright highlights & portrait background from going chalky or blowing out reflections.
        if (orig >= 218) {
          outL[i] = orig;
          continue;
        }
        const bg = Math.max(85, iData[i]!);
        const gain = Math.min(1.28, targetBg / bg);
        const alpha = orig < 150 ? 0.22 : 0.30;
        const lifted = Math.min(242, orig * gain);
        outL[i] = Math.round(orig * (1 - alpha) + lifted * alpha);
      }

      const lIdMat = scope.track(cv.matFromArray(input.height, input.width, cv.CV_8UC1, outL));
      lCurr = lIdMat;
      appliedSteps.push('id-safe-lighting-balance');
    } else if (plan.profile === 'scan-clean') {
      const illum = buildIlluminationMap(cv, lCurr, scope);
      lCurr = applyScanCleanLuminance(
        cv,
        lCurr,
        illum,
        input.width,
        input.height,
        roiInsetRatio,
        metricsBefore.noiseEstimate,
        scope,
      );
      appliedSteps.push('scan-clean-magic-color');
    } else if (plan.applyIlluminationCorrection) {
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

    // Step 2: Conditional gentle CLAHE (skip on scan-clean & id-safe to avoid texture/glare amplification)
    if (plan.profile !== 'scan-clean' && plan.profile !== 'id-safe' && plan.applyClahe) {
      const clahe = scope.track(new cv.CLAHE(1.4, new cv.Size(8, 8)));
      const lClahe = scope.track(new cv.Mat());
      clahe.apply(lCurr, lClahe);
      const lBlended = scope.track(new cv.Mat());
      cv.addWeighted(lCurr, 1 - plan.claheBlendAlpha, lClahe, plan.claheBlendAlpha, 0, lBlended);
      lCurr = lBlended;
      appliedSteps.push('gentle-clahe');
    }

    // Step 3: Conditional noise-aware unsharp mask (skip on id-safe to avoid magnifying fabric/glare/JPEG grain)
    const shouldSharpen =
      plan.profile !== 'id-safe' &&
      (plan.applyMildSharpen ||
        (plan.profile === 'scan-clean' && metricsBefore.noiseEstimate <= 5.5));
    if (shouldSharpen) {
      const amount = plan.profile === 'scan-clean' ? 0.30 : plan.sharpenAmount;
      const blurred = scope.track(new cv.Mat());
      cv.GaussianBlur(lCurr, blurred, new cv.Size(0, 0), 1.0);
      const sharpened = scope.track(new cv.Mat());
      cv.addWeighted(lCurr, 1 + amount, blurred, -amount, 0, sharpened);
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

  const metricsAfterCandidate = assessImageQuality(candidateRgba!, input.width, input.height, {
    roiInsetRatio,
  });
  const guardResult = checkEnhancementQualityGuards(
    input.rgba,
    input.width,
    input.height,
    candidateRgba!,
    input.width,
    input.height,
    metricsBefore,
    metricsAfterCandidate,
    { profile: plan.profile },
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
