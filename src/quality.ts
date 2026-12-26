import type { QualityResultStatus } from './types.js';

export interface QualityMetrics {
  width: number;
  height: number;
  /** Mean perceived luminance (0..255). */
  meanBrightness: number;
  p10: number;
  p50: number;
  p90: number;
  /** Global luminance spread (`p90 - p10`). */
  contrastSpread: number;
  /** Normalized coarse-grid illumination variance (0..1 heuristic). */
  unevenIllumination: number;
  /** Estimated background luminance (median of brighter tiles, 0..255). */
  backgroundLuminance: number;
  /** Heuristic local contrast score (0..1). */
  localContrastScore: number;
  /** Document interior ink-to-paper dynamic range (`p85 - p05`). */
  inkContrastDelta?: number;
  /** Gate indicating whether aggressive-safe Scan Clean (white paper) profile is appropriate. */
  isConfirmedWhitePaper?: boolean;
  /** Laplacian variance text-edge sharpness indicator. */
  sharpnessVariance: number;
  /** Percentage of pixels with luminance >= 252 (0..100). */
  highlightClipPct: number;
  /** Percentage of pixels with luminance <= 3 (0..100). */
  shadowClipPct: number;
  /** Percentage of near-white, low-chroma flat glare pixels (0..100). */
  glarePct: number;
  /** Mean HSV-style saturation (0..255). */
  meanSaturation: number;
  /** Heuristic colorfulness index (0..1); separates colored paper/photos from white paper. */
  colorfulnessScore: number;
  /** Fraction of pixels with noticeable chroma (max-min >= 22). */
  chromaRatio?: number;
  /** Fraction of YCbCr skin-tone cluster pixels (portrait/ID-card indicator). */
  skinLikeRatio?: number;
  /** Peak tile saturation across a 6x6 grid (0..1; detects photo/logo/stamp patches on white cards). */
  maxTileSat?: number;
  /** Number of tiles (out of 36) with average saturation > 0.18. */
  satTiles?: number;
  /** Gate indicating whether an ID-card/photo-safe enhancement profile must be used. */
  isPhotographicOrIdCard?: boolean;
  /** High-frequency residual estimate in smooth regions (noise indicator). */
  noiseEstimate: number;
  /** Gate indicating whether safe light-paper illumination normalization is appropriate. */
  isLightPaperBackground: boolean;
  /** Provisional blur indicator. */
  isBlurry: boolean;
  /** Provisional glare/overexposure indicator. */
  isOverexposedOrGlare: boolean;
  /** Provisional noise indicator. */
  isNoisy: boolean;
}

export type EnhancementProfile = 'none' | 'gentle-safe' | 'scan-clean' | 'id-safe';

export interface EnhancementPlan {
  profile: EnhancementProfile;
  applyIlluminationCorrection: boolean;
  illuminationBlendAlpha: number;
  applyClahe: boolean;
  claheBlendAlpha: number;
  applyMildSharpen: boolean;
  sharpenAmount: number;
  isAlreadyGood: boolean;
  skipReason: string | null;
  reasons: string[];
}

export interface EnhancementGuardViolation {
  code:
    | 'DIMENSIONS_CHANGED'
    | 'HIGHLIGHT_CLIPPING_INCREASE'
    | 'SHADOW_CLIPPING_INCREASE'
    | 'SHARPNESS_REGRESSION'
    | 'EXCESSIVE_HALOS'
    | 'NOISE_AMPLIFICATION'
    | 'COLOUR_SHIFT'
    | 'FAINT_STROKE_LOSS'
    | 'CONTRAST_REGRESSION';
  message: string;
  before: number;
  after: number;
}

export interface EnhancementGuardResult {
  passed: boolean;
  violations: EnhancementGuardViolation[];
  chromaDeltaMean: number;
  chromaDeltaP99: number;
  faintStrokeRetentionPct: number;
  haloIncreasePct: number;
}

/**
 * Conservative internal enhancement thresholds.
 * Not exposed as manual editing controls to customers or shop owners.
 * Treat all values as provisional heuristics pending physical photo calibration.
 */
export const DEFAULT_ENHANCE_THRESHOLDS = {
  lightBgMinLuminance: 145,
  lightBgMaxColorfulness: 0.28,
  maxSafeGlarePct: 20,
  maxSafeHighlightClipPct: 30,
  minSafeSharpnessVariance: 15,
  maxSafeNoiseForClahe: 9.5,
  maxSafeNoiseForSharpen: 8.5,
  unevenIlluminationTrigger: 0.085,
  darkPaperTrigger: 214,
  lowContrastTrigger: 138,
  softEdgesMaxSharpness: 165,
  // Guard limits
  maxHighlightClipIncreasePp: 5.5,
  maxShadowClipIncreasePp: 4.5,
  minSharpnessRetentionRatio: 0.85,
  maxHaloIncreasePct: 7.0,
  maxNoiseRatio: 1.75,
  maxNoiseSlack: 2.5,
  maxMeanChromaDelta: 9.5,
  maxP99ChromaDelta: 26.0,
  minFaintStrokeRetentionPct: 82.0,
  minContrastRetentionRatio: 0.90,
} as const;

function luminanceAt(rgba: Uint8ClampedArray, idx4: number): number {
  return 0.299 * rgba[idx4]! + 0.587 * rgba[idx4 + 1]! + 0.114 * rgba[idx4 + 2]!;
}

export interface AssessQualityOptions {
  /** Optional precomputed sharpness variance. */
  providedSharpness?: number;
  /**
   * Optional fractional margin inset (e.g. 0.05 for cropped pages, 0.14 for uncropped fallback)
   * so border edges or surrounding desk pixels do not pollute paper brightness/contrast/sharpness.
   */
  roiInsetRatio?: number;
}

/**
 * Fast, deterministic, pure-JS quality assessment (zero WASM allocation).
 * Scores are uncalibrated heuristics (not statistical probabilities).
 */
export function assessImageQuality(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  providedSharpnessOrOpts?: number | AssessQualityOptions,
): QualityMetrics {
  const pixelCount = width * height;
  if (pixelCount <= 0) {
    throw new Error(`Invalid image dimensions for quality assessment: ${width}x${height}`);
  }

  const opts: AssessQualityOptions =
    typeof providedSharpnessOrOpts === 'number'
      ? { providedSharpness: providedSharpnessOrOpts }
      : (providedSharpnessOrOpts ?? {});
  const providedSharpness = opts.providedSharpness;
  const inset = Math.max(0, Math.min(0.30, opts.roiInsetRatio ?? 0));
  const x0 = Math.floor(width * inset);
  const y0 = Math.floor(height * inset);
  const x1 = Math.max(x0 + 4, Math.ceil(width * (1 - inset)));
  const y1 = Math.max(y0 + 4, Math.ceil(height * (1 - inset)));
  const roiW = Math.max(1, x1 - x0);
  const roiH = Math.max(1, y1 - y0);
  const roiArea = roiW * roiH;

  // Adaptive sampling keeps cost low on 2480 px images while preserving distribution accuracy.
  const stride = Math.max(1, Math.floor(Math.sqrt(roiArea / 65_000)));
  const hist = new Uint32Array(256);

  // Coarse 4x4 grid for illumination evenness (resistant to text strokes via per-tile p80).
  const grid = 4;
  const tileHists: Uint32Array[] = Array.from({ length: grid * grid }, () => new Uint32Array(256));
  const tileCounts = new Uint32Array(grid * grid);

  // Fine 6x6 grid for local photographic/portrait/colour-emblem patch detection (ID cards!).
  const cGrid = 6;
  const cTileSatSum = new Float64Array(cGrid * cGrid);
  const cTileCnt = new Uint32Array(cGrid * cGrid);

  let sampleCount = 0;
  let sumLuma = 0;
  let highlightCount = 0;
  let shadowCount = 0;
  let glareCount = 0;
  let sumSat = 0;
  let chromaticCount = 0;
  let chroma22Count = 0;
  let skinLikeCount = 0;

  for (let y = y0; y < y1; y += stride) {
    const gy = Math.min(grid - 1, Math.floor(((y - y0) * grid) / roiH));
    const cy = Math.min(cGrid - 1, Math.floor(((y - y0) * cGrid) / roiH));
    for (let x = x0; x < x1; x += stride) {
      const gx = Math.min(grid - 1, Math.floor(((x - x0) * grid) / roiW));
      const cx = Math.min(cGrid - 1, Math.floor(((x - x0) * cGrid) / roiW));
      const idx = (y * width + x) * 4;
      const r = rgba[idx]!;
      const g = rgba[idx + 1]!;
      const b = rgba[idx + 2]!;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const li = Math.max(0, Math.min(255, Math.round(l)));

      hist[li]!++;
      const ti = gy * grid + gx;
      tileHists[ti]![li]!++;
      tileCounts[ti]!++;

      sumLuma += l;
      if (l >= 252) highlightCount++;
      if (l <= 3) shadowCount++;

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;
      const sat = maxC > 0 ? (chroma * 255) / maxC : 0;
      sumSat += sat;
      if (chroma >= 26) chromaticCount++;
      if (chroma >= 22) chroma22Count++;
      if (l >= 247 && chroma <= 12) glareCount++;

      const cti = cy * cGrid + cx;
      cTileSatSum[cti]! += maxC > 0 ? chroma / maxC : 0;
      cTileCnt[cti]!++;

      // YCbCr skin-tone cluster (detects portrait photographs inside white ID cards/forms).
      if (r > 65 && g > 40 && b > 20) {
        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        if (cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173) {
          skinLikeCount++;
        }
      }

      sampleCount++;
    }
  }

  const percentile = (h: Uint32Array, total: number, p: number): number => {
    if (total === 0) return 128;
    const target = total * p;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += h[i]!;
      if (acc >= target) return i;
    }
    return 255;
  };

  const p10 = percentile(hist, sampleCount, 0.10);
  const p50 = percentile(hist, sampleCount, 0.50);
  const p85 = percentile(hist, sampleCount, 0.85);
  const p90 = percentile(hist, sampleCount, 0.90);
  const p02 = percentile(hist, sampleCount, 0.02);
  const p05 = percentile(hist, sampleCount, 0.05);
  const p98 = percentile(hist, sampleCount, 0.98);
  const meanBrightness = sampleCount > 0 ? sumLuma / sampleCount : 128;
  // Use p98 - p02 so sparse dark text (3-8% of page area) on white paper is not misread as zero contrast.
  const contrastSpread = p98 - p02;
  const inkContrastDelta = p85 - p05;

  // Per-tile upper-quartile (p80) approximates local paper background beneath text/shadows.
  const tileBgs: number[] = [];
  let sumTileRange = 0;
  for (let i = 0; i < grid * grid; i++) {
    const cnt = tileCounts[i]!;
    if (cnt === 0) continue;
    const th = tileHists[i]!;
    tileBgs.push(percentile(th, cnt, 0.80));
    sumTileRange += percentile(th, cnt, 0.90) - percentile(th, cnt, 0.10);
  }
  tileBgs.sort((a, b) => a - b);
  const backgroundLuminance = tileBgs[Math.floor(tileBgs.length * 0.65)] ?? p90;
  const tileMean = tileBgs.reduce((a, b) => a + b, 0) / Math.max(1, tileBgs.length);
  const tileVar = tileBgs.reduce((a, v) => a + (v - tileMean) * (v - tileMean), 0) / Math.max(1, tileBgs.length);
  const tileStd = Math.sqrt(tileVar);
  const tileSpan = tileBgs.length > 0 ? tileBgs[tileBgs.length - 1]! - tileBgs[0]! : 0;
  const unevenIllumination = Math.max(0, Math.min(1, Math.max(tileStd / 60, tileSpan / 110)));
  const localContrastScore = Math.max(0, Math.min(1, (sumTileRange / Math.max(1, tileBgs.length)) / 140));

  const highlightClipPct = sampleCount > 0 ? (highlightCount / sampleCount) * 100 : 0;
  const shadowClipPct = sampleCount > 0 ? (shadowCount / sampleCount) * 100 : 0;
  const glarePct = sampleCount > 0 ? (glareCount / sampleCount) * 100 : 0;
  const meanSaturation = sampleCount > 0 ? sumSat / sampleCount : 0;
  const colorfulnessScore = sampleCount > 0
    ? Math.max(0, Math.min(1, 0.65 * (chromaticCount / sampleCount) + 0.35 * (meanSaturation / 180)))
    : 0;

  // Estimate sharpness (Laplacian variance) and smooth-region noise (Immersed high-freq residual).
  let lapSum = 0;
  let lapSq = 0;
  let lapN = 0;
  const smoothDiffs: number[] = [];
  const stepN = Math.max(1, Math.floor(Math.sqrt(roiArea / 40_000)));
  const sy0 = Math.max(stepN, y0);
  const sy1 = Math.min(height - stepN, y1);
  const sx0 = Math.max(stepN, x0);
  const sx1 = Math.min(width - stepN, x1);
  for (let y = sy0; y < sy1; y += stepN) {
    for (let x = sx0; x < sx1; x += stepN) {
      const c = luminanceAt(rgba, (y * width + x) * 4);
      const l = luminanceAt(rgba, (y * width + (x - 1)) * 4);
      const r = luminanceAt(rgba, (y * width + (x + 1)) * 4);
      const u = luminanceAt(rgba, ((y - 1) * width + x) * 4);
      const d = luminanceAt(rgba, ((y + 1) * width + x) * 4);
      const lap = l + r + u + d - 4 * c;
      lapSum += lap;
      lapSq += lap * lap;
      lapN++;

      // Smooth-region noise: only count pixels where macro gradient across +-2 px is small.
      if (x >= 2 && x < width - 2 && y >= 2 && y < height - 2) {
        const l2 = luminanceAt(rgba, (y * width + (x - 2)) * 4);
        const r2 = luminanceAt(rgba, (y * width + (x + 2)) * 4);
        if (Math.abs(r2 - l2) < 12 && Math.abs(d - u) < 12) {
          smoothDiffs.push(Math.abs(lap));
        }
      }
    }
  }
  const lapMean = lapN > 0 ? lapSum / lapN : 0;
  const computedSharpness = lapN > 0 ? Math.max(0, lapSq / lapN - lapMean * lapMean) : 0;
  const sharpnessVariance = providedSharpness ?? computedSharpness;

  let noiseEstimate = 0;
  if (smoothDiffs.length > 20) {
    smoothDiffs.sort((a, b) => a - b);
    // Robust median absolute deviation of Laplacian in flat areas, normalized.
    noiseEstimate = (smoothDiffs[smoothDiffs.length >> 1]! ?? 0) * 0.55;
  }

  const chromaRatio = sampleCount > 0 ? chroma22Count / sampleCount : 0;
  const skinLikeRatio = sampleCount > 0 ? skinLikeCount / sampleCount : 0;
  let maxTileSat = 0;
  let satTiles = 0;
  for (let i = 0; i < cGrid * cGrid; i++) {
    const cnt = cTileCnt[i]!;
    if (cnt === 0) continue;
    const avg = cTileSatSum[i]! / cnt;
    if (avg > maxTileSat) maxTileSat = avg;
    if (avg > 0.18) satTiles++;
  }

  // Photographic / ID-card detector (document-agnostic):
  // True when an image contains substantial localized colour patches (portraits, emblems,
  // banners, coloured stamps/logos) or a skin-tone photo patch on a light background.
  const isPhotographicOrIdCard =
    (satTiles >= 2 && maxTileSat >= 0.25) ||
    (skinLikeRatio >= 0.045 && chromaRatio >= 0.08);

  const isLightPaperBackground =
    backgroundLuminance >= DEFAULT_ENHANCE_THRESHOLDS.lightBgMinLuminance &&
    colorfulnessScore < DEFAULT_ENHANCE_THRESHOLDS.lightBgMaxColorfulness &&
    highlightClipPct < 75;
  // Stronger gate for Scan Clean (Magic Color) profile: strictly neutral/white-paper documents
  // (notebooks, printed A4, bills, forms) — EXCLUDES ID cards, portrait photos, cream/coloured
  // paper, certificates, and natural photographs.
  const isConfirmedWhitePaper =
    !isPhotographicOrIdCard &&
    backgroundLuminance >= 132 &&
    colorfulnessScore < 0.20 &&
    meanSaturation < 48 &&
    highlightClipPct < 60 &&
    p50 >= 115;
  const isBlurry = sharpnessVariance < DEFAULT_ENHANCE_THRESHOLDS.minSafeSharpnessVariance;
  const isOverexposedOrGlare =
    highlightClipPct > DEFAULT_ENHANCE_THRESHOLDS.maxSafeHighlightClipPct &&
    p50 > 215 &&
    contrastSpread < 90;
  const isNoisy = noiseEstimate > DEFAULT_ENHANCE_THRESHOLDS.maxSafeNoiseForClahe;

  return {
    width,
    height,
    meanBrightness: Number(meanBrightness.toFixed(2)),
    p10,
    p50,
    p90,
    contrastSpread,
    unevenIllumination: Number(unevenIllumination.toFixed(4)),
    backgroundLuminance: Number(backgroundLuminance.toFixed(2)),
    localContrastScore: Number(localContrastScore.toFixed(4)),
    inkContrastDelta,
    isConfirmedWhitePaper,
    sharpnessVariance: Number(sharpnessVariance.toFixed(2)),
    highlightClipPct: Number(highlightClipPct.toFixed(2)),
    shadowClipPct: Number(shadowClipPct.toFixed(2)),
    glarePct: Number(glarePct.toFixed(2)),
    meanSaturation: Number(meanSaturation.toFixed(2)),
    colorfulnessScore: Number(colorfulnessScore.toFixed(4)),
    chromaRatio: Number(chromaRatio.toFixed(4)),
    skinLikeRatio: Number(skinLikeRatio.toFixed(4)),
    maxTileSat: Number(maxTileSat.toFixed(4)),
    satTiles,
    isPhotographicOrIdCard,
    noiseEstimate: Number(noiseEstimate.toFixed(2)),
    isLightPaperBackground,
    isBlurry,
    isOverexposedOrGlare,
    isNoisy,
  };
}

export interface FullFrameEligibility {
  eligible: boolean;
  reason: string | null;
}

/**
 * Decides whether a document whose boundary detection fell back (e.g. curved notebook,
 * textured desk, partial edge touch, or rejected internal box) is still safe for
 * conservative, full-frame readability enhancement without cropping.
 *
 * Rejects severely blurry/blank images, glare/overexposure, noisy images, and clearly
 * colourful natural photographs (e.g. outdoor landscapes, portraits).
 */
export function isEligibleForFullFrameEnhancement(metrics: QualityMetrics): FullFrameEligibility {
  if (metrics.isBlurry) {
    return { eligible: false, reason: 'SEVERE_BLUR' };
  }
  if (metrics.isOverexposedOrGlare) {
    return { eligible: false, reason: 'OVEREXPOSED_OR_GLARE' };
  }
  if (metrics.isNoisy) {
    return { eligible: false, reason: 'NOISY_IMAGE' };
  }
  // Reject vividly colourful non-paper photos (landscapes, food, colourful snapshots).
  // Allow low-to-moderate chroma (white/cream/ruled notebooks, faint ink, coloured stamps,
  // warm indoor tungsten lighting) and pastel paper documents.
  if (!metrics.isLightPaperBackground && metrics.colorfulnessScore >= 0.40 && metrics.localContrastScore < 0.65) {
    return { eligible: false, reason: 'NON_DOCUMENT_COLOUR_SCENE' };
  }
  // Require real visual detail (text/lines) — skip smooth gradients/solid walls.
  if (metrics.sharpnessVariance < 65 && metrics.localContrastScore < 0.25) {
    return { eligible: false, reason: 'INSUFFICIENT_DOCUMENT_DETAIL' };
  }
  return { eligible: true, reason: null };
}

/**
 * Determines conservative enhancement steps from measured quality metrics.
 * Avoids unnecessary enhancement of already readable, colored, blurry, or overexposed inputs.
 */
export function evaluateEnhancementPlan(metrics: QualityMetrics): EnhancementPlan {
  const t = DEFAULT_ENHANCE_THRESHOLDS;
  const reasons: string[] = [];

  if (metrics.isBlurry) {
    return {
      profile: 'none',
      applyIlluminationCorrection: false,
      illuminationBlendAlpha: 0,
      applyClahe: false,
      claheBlendAlpha: 0,
      applyMildSharpen: false,
      sharpenAmount: 0,
      isAlreadyGood: false,
      skipReason: 'SEVERE_BLUR',
      reasons: ['Image is too blurry for safe automatic enhancement.'],
    };
  }

  if (metrics.isOverexposedOrGlare) {
    return {
      profile: 'none',
      applyIlluminationCorrection: false,
      illuminationBlendAlpha: 0,
      applyClahe: false,
      claheBlendAlpha: 0,
      applyMildSharpen: false,
      sharpenAmount: 0,
      isAlreadyGood: false,
      skipReason: 'OVEREXPOSED_OR_GLARE',
      reasons: ['Image is severely overexposed or dominated by glare; enhancement skipped to avoid losing detail.'],
    };
  }

  let applyIlluminationCorrection = false;
  let illuminationBlendAlpha = 0;
  if (
    metrics.isLightPaperBackground &&
    metrics.highlightClipPct < 60 &&
    (metrics.unevenIllumination >= t.unevenIlluminationTrigger || metrics.backgroundLuminance < t.darkPaperTrigger)
  ) {
    applyIlluminationCorrection = true;
    // Scale conservatively between 0.45 and 0.65 — never aggressively whiten background.
    illuminationBlendAlpha = Math.max(0.45, Math.min(0.65, 0.40 + metrics.unevenIllumination * 0.45));
    if (metrics.unevenIllumination >= t.unevenIlluminationTrigger) {
      reasons.push('uneven-illumination');
    }
    if (metrics.backgroundLuminance < t.darkPaperTrigger) {
      reasons.push('dark-background');
    }
  }

  let applyClahe = false;
  let claheBlendAlpha = 0;
  if (
    metrics.contrastSpread < t.lowContrastTrigger &&
    metrics.noiseEstimate <= t.maxSafeNoiseForClahe &&
    metrics.highlightClipPct < 45
  ) {
    applyClahe = true;
    claheBlendAlpha = metrics.contrastSpread < 75 ? 0.55 : 0.40;
    reasons.push('low-contrast');
  }

  let applyMildSharpen = false;
  let sharpenAmount = 0;
  if (
    metrics.sharpnessVariance >= t.minSafeSharpnessVariance &&
    metrics.sharpnessVariance < t.softEdgesMaxSharpness &&
    metrics.noiseEstimate <= t.maxSafeNoiseForSharpen
  ) {
    applyMildSharpen = true;
    sharpenAmount = 0.25;
    reasons.push('soft-edges');
  }

  const anyAction = applyIlluminationCorrection || applyClahe || applyMildSharpen;
  const isAlreadyGood = !anyAction && !metrics.isNoisy && metrics.contrastSpread >= 95 && metrics.shadowClipPct < 15;

  // Choose Scan Clean (colour-preserving Magic Color) ONLY when paper is confirmed neutral white
  // AND genuinely needs background cleaning or ink contrast boost. Coloured documents, certificates,
  // laminated IDs, security patterns, and already-clean scans stay untouched or on `gentle-safe`.
  const inkDelta = metrics.inkContrastDelta ?? metrics.contrastSpread;
  const needsScanClean =
    metrics.isConfirmedWhitePaper === true &&
    !isAlreadyGood &&
    !metrics.isNoisy &&
    (metrics.backgroundLuminance < 228 ||
      metrics.unevenIllumination >= 0.095 ||
      inkDelta < 115);

  const profile: EnhancementProfile = !anyAction
    ? 'none'
    : metrics.isPhotographicOrIdCard
      ? 'id-safe'
      : needsScanClean
        ? 'scan-clean'
        : 'gentle-safe';

  if (profile === 'scan-clean') {
    reasons.push('scan-clean-white-paper');
  } else if (profile === 'id-safe') {
    reasons.push('id-card-photo-safe');
  }

  return {
    profile,
    applyIlluminationCorrection,
    illuminationBlendAlpha: Number(illuminationBlendAlpha.toFixed(2)),
    applyClahe,
    claheBlendAlpha,
    applyMildSharpen,
    sharpenAmount,
    isAlreadyGood,
    skipReason: !anyAction && metrics.isNoisy ? 'NOISY_IMAGE' : null,
    reasons,
  };
}

/**
 * Compares enhanced RGBA pixels against their pre-enhancement source across 9 safety guards.
 * If any guard fails, the caller MUST revert the enhancement.
 */
export function checkEnhancementQualityGuards(
  beforeRgba: Uint8ClampedArray,
  beforeW: number,
  beforeH: number,
  afterRgba: Uint8ClampedArray,
  afterW: number,
  afterH: number,
  beforeMetrics: QualityMetrics,
  afterMetrics: QualityMetrics,
  options?: { profile?: EnhancementProfile },
): EnhancementGuardResult {
  const t = DEFAULT_ENHANCE_THRESHOLDS;
  const violations: EnhancementGuardViolation[] = [];

  if (beforeW !== afterW || beforeH !== afterH || beforeRgba.length !== afterRgba.length) {
    violations.push({
      code: 'DIMENSIONS_CHANGED',
      message: `Enhancement altered image dimensions (${beforeW}x${beforeH} -> ${afterW}x${afterH}).`,
      before: beforeW * beforeH,
      after: afterW * afterH,
    });
    return { passed: false, violations, chromaDeltaMean: 0, chromaDeltaP99: 0, faintStrokeRetentionPct: 0, haloIncreasePct: 0 };
  }

  // 1. Highlight clipping guard
  if (afterMetrics.highlightClipPct - beforeMetrics.highlightClipPct > t.maxHighlightClipIncreasePp) {
    violations.push({
      code: 'HIGHLIGHT_CLIPPING_INCREASE',
      message: `Highlight clipping increased from ${beforeMetrics.highlightClipPct}% to ${afterMetrics.highlightClipPct}%.`,
      before: beforeMetrics.highlightClipPct,
      after: afterMetrics.highlightClipPct,
    });
  }

  // 2. Shadow clipping guard
  if (afterMetrics.shadowClipPct - beforeMetrics.shadowClipPct > t.maxShadowClipIncreasePp) {
    violations.push({
      code: 'SHADOW_CLIPPING_INCREASE',
      message: `Shadow clipping increased from ${beforeMetrics.shadowClipPct}% to ${afterMetrics.shadowClipPct}%.`,
      before: beforeMetrics.shadowClipPct,
      after: afterMetrics.shadowClipPct,
    });
  }

  // 3. Sharpness / detail retention guard
  if (beforeMetrics.sharpnessVariance > 20 && afterMetrics.sharpnessVariance < beforeMetrics.sharpnessVariance * t.minSharpnessRetentionRatio) {
    violations.push({
      code: 'SHARPNESS_REGRESSION',
      message: `Edge sharpness dropped from ${beforeMetrics.sharpnessVariance} to ${afterMetrics.sharpnessVariance}.`,
      before: beforeMetrics.sharpnessVariance,
      after: afterMetrics.sharpnessVariance,
    });
  }

  // Allow higher noise headroom ONLY when Scan Clean intentionally stretched dim paper ink;
  // check edge/stroke preservation strictly on all profiles.
  const maxAllowedNoise =
    options?.profile === 'scan-clean'
      ? Math.max(t.maxNoiseRatio * 1.45, 2.5) * beforeMetrics.noiseEstimate + t.maxNoiseSlack + 2.5
      : beforeMetrics.noiseEstimate * t.maxNoiseRatio + t.maxNoiseSlack;
  if (afterMetrics.noiseEstimate > maxAllowedNoise) {
    violations.push({
      code: 'NOISE_AMPLIFICATION',
      message: `Noise estimate rose from ${beforeMetrics.noiseEstimate} to ${afterMetrics.noiseEstimate}.`,
      before: beforeMetrics.noiseEstimate,
      after: afterMetrics.noiseEstimate,
    });
  }

  // 5. Contrast regression guard (compare p98-p02 spread; allow modest shift if illumination flattening removed shadow range)
  const illuminationImproved =
    afterMetrics.unevenIllumination + 0.08 < beforeMetrics.unevenIllumination;
  if (
    !illuminationImproved &&
    beforeMetrics.contrastSpread > 30 &&
    afterMetrics.contrastSpread < beforeMetrics.contrastSpread * t.minContrastRetentionRatio
  ) {
    violations.push({
      code: 'CONTRAST_REGRESSION',
      message: `Contrast spread dropped from ${beforeMetrics.contrastSpread} to ${afterMetrics.contrastSpread}.`,
      before: beforeMetrics.contrastSpread,
      after: afterMetrics.contrastSpread,
    });
  }

  // 6. Color shift, faint-stroke retention, and sharpening halo scan (strided).
  // For `scan-clean`, allow slightly more relative halo transition when lifting faint dark ink
  // against newly cleaned white paper, while keeping strict faint-stroke retention & colour checks.
  const effectiveHaloLimit =
    options?.profile === 'scan-clean' ? Math.max(t.maxHaloIncreasePct, 14.0) : t.maxHaloIncreasePct;
  const effectiveMeanChroma =
    options?.profile === 'scan-clean' ? Math.max(t.maxMeanChromaDelta, 12.0) : t.maxMeanChromaDelta;
  const effectiveP99Chroma =
    options?.profile === 'scan-clean' ? Math.max(t.maxP99ChromaDelta, 34.0) : t.maxP99ChromaDelta;
  const pixelCount = beforeW * beforeH;
  const stride = Math.max(1, Math.floor(Math.sqrt(pixelCount / 50_000)));
  const chromaDeltas: number[] = [];
  let sumChromaDelta = 0;

  let faintCount = 0;
  let faintRetained = 0;
  let haloBefore = 0;
  let haloAfter = 0;
  let haloTotal = 0;

  const strokeRadius = Math.max(4, Math.min(10, Math.round(Math.min(beforeW, beforeH) * 0.015)));

  for (let y = strokeRadius; y < beforeH - strokeRadius; y += stride) {
    for (let x = strokeRadius; x < beforeW - strokeRadius; x += stride) {
      const i = (y * beforeW + x) * 4;
      const br = beforeRgba[i]!;
      const bg = beforeRgba[i + 1]!;
      const bb = beforeRgba[i + 2]!;
      const ar = afterRgba[i]!;
      const ag = afterRgba[i + 1]!;
      const ab = afterRgba[i + 2]!;

      // Relative chroma shift (difference in R-G and B-G deltas — insensitive to pure luminance gain).
      const bRG = br - bg;
      const bBG = bb - bg;
      const aRG = ar - ag;
      const aBG = ab - ag;
      const cd = Math.hypot(aRG - bRG, aBG - bBG) / Math.SQRT2;
      chromaDeltas.push(cd);
      sumChromaDelta += cd;

      // Local faint-stroke preservation (immune to smooth shadow gradients):
      // compare pixel against its own symmetric +-strokeRadius surround.
      const bl = 0.299 * br + 0.587 * bg + 0.114 * bb;
      const al = 0.299 * ar + 0.587 * ag + 0.114 * ab;
      const bSurrL =
        0.5 *
        (luminanceAt(beforeRgba, (y * beforeW + (x - strokeRadius)) * 4) +
          luminanceAt(beforeRgba, (y * beforeW + (x + strokeRadius)) * 4));
      const bSurrV =
        0.5 *
        (luminanceAt(beforeRgba, ((y - strokeRadius) * beforeW + x) * 4) +
          luminanceAt(beforeRgba, ((y + strokeRadius) * beforeW + x) * 4));
      const localSurrBefore = Math.max(bSurrL, bSurrV);
      const localContrastBefore = localSurrBefore - bl;
      if (
        localContrastBefore >= 14 &&
        localContrastBefore <= 75 &&
        Math.max(br, bg, bb) - Math.min(br, bg, bb) < 28
      ) {
        const aSurrL =
          0.5 *
          (luminanceAt(afterRgba, (y * beforeW + (x - strokeRadius)) * 4) +
            luminanceAt(afterRgba, (y * beforeW + (x + strokeRadius)) * 4));
        const aSurrV =
          0.5 *
          (luminanceAt(afterRgba, ((y - strokeRadius) * beforeW + x) * 4) +
            luminanceAt(afterRgba, ((y + strokeRadius) * beforeW + x) * 4));
        const localContrastAfter = Math.max(aSurrL, aSurrV) - al;
        faintCount++;
        if (localContrastAfter >= localContrastBefore * 0.60) {
          faintRetained++;
        }
      }

      // Extreme halo check: compare center vs immediate neighbor jump.
      const blR = luminanceAt(beforeRgba, i + 4);
      const alR = luminanceAt(afterRgba, i + 4);
      if (Math.abs(bl - blR) > 105) haloBefore++;
      if (Math.abs(al - alR) > 105) haloAfter++;
      haloTotal++;
    }
  }

  chromaDeltas.sort((a, b) => a - b);
  const chromaDeltaMean = chromaDeltas.length > 0 ? sumChromaDelta / chromaDeltas.length : 0;
  const chromaDeltaP99 = chromaDeltas.length > 0 ? (chromaDeltas[Math.floor(chromaDeltas.length * 0.99)] ?? 0) : 0;
  const faintStrokeRetentionPct = faintCount >= 20 ? (faintRetained / faintCount) * 100 : 100;
  const haloIncreasePct = haloTotal > 0 ? ((haloAfter - haloBefore) / haloTotal) * 100 : 0;

  if (chromaDeltaMean > effectiveMeanChroma || chromaDeltaP99 > effectiveP99Chroma) {
    violations.push({
      code: 'COLOUR_SHIFT',
      message: `Colour shift exceeded safe limit (mean=${chromaDeltaMean.toFixed(1)}, p99=${chromaDeltaP99.toFixed(1)}).`,
      before: 0,
      after: Number(chromaDeltaMean.toFixed(2)),
    });
  }

  if (faintCount >= 20 && faintStrokeRetentionPct < t.minFaintStrokeRetentionPct) {
    violations.push({
      code: 'FAINT_STROKE_LOSS',
      message: `Faint stroke retention dropped to ${faintStrokeRetentionPct.toFixed(1)}% (min ${t.minFaintStrokeRetentionPct}%).`,
      before: 100,
      after: Number(faintStrokeRetentionPct.toFixed(2)),
    });
  }

  if (haloIncreasePct > effectiveHaloLimit) {
    violations.push({
      code: 'EXCESSIVE_HALOS',
      message: `Extreme edge transitions increased by ${haloIncreasePct.toFixed(2)}%.`,
      before: 0,
      after: Number(haloIncreasePct.toFixed(2)),
    });
  }

  return {
    passed: violations.length === 0,
    violations,
    chromaDeltaMean: Number(chromaDeltaMean.toFixed(2)),
    chromaDeltaP99: Number(chromaDeltaP99.toFixed(2)),
    faintStrokeRetentionPct: Number(faintStrokeRetentionPct.toFixed(2)),
    haloIncreasePct: Number(haloIncreasePct.toFixed(2)),
  };
}

/**
 * Maps boundary outcome + enhancement outcome into the approved 4-state public QualityResultStatus.
 * Never labels an unchanged document as `enhanced`.
 */
export function resolveQualityResultStatus(params: {
  boundaryOutcome: 'warped' | 'no_crop_full_frame' | 'no_crop_aligned' | 'fallback_original';
  enhancementApplied: boolean;
  isAlreadyGood: boolean;
}): QualityResultStatus {
  const { boundaryOutcome, enhancementApplied, isAlreadyGood } = params;
  if (boundaryOutcome === 'fallback_original') {
    return 'fallback_original';
  }
  if (boundaryOutcome === 'warped') {
    // Perspective correction itself is a genuine enhancement transformation.
    return 'enhanced';
  }
  if (enhancementApplied) {
    return 'enhanced_no_crop';
  }
  if (isAlreadyGood) {
    return 'already_good';
  }
  return 'fallback_original';
}
