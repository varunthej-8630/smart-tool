import { describe, expect, it } from 'vitest';
import {
  assessImageQuality,
  checkEnhancementQualityGuards,
  evaluateEnhancementPlan,
  isEligibleForFullFrameEnhancement,
  resolveQualityResultStatus,
} from '../../src/index.js';

function makeSolid(w: number, h: number, r: number, g: number, b: number): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
  }
  return buf;
}

function drawCrispLines(buf: Uint8ClampedArray, w: number, h: number, fg: [number, number, number]) {
  for (let y = 16; y < h - 16; y += 16) {
    for (let t = 0; t < 3; t++) {
      for (let x = 16; x < w - 16; x++) {
        const i = ((y + t) * w + x) * 4;
        buf[i] = fg[0];
        buf[i + 1] = fg[1];
        buf[i + 2] = fg[2];
        buf[i + 3] = 255;
      }
    }
  }
}

describe('quality assessment & enhancement plan (M4)', () => {
  it('classifies a crisp, bright, even white document as already_good', () => {
    const buf = makeSolid(160, 160, 245, 245, 243);
    drawCrispLines(buf, 160, 160, [20, 20, 24]);
    const metrics = assessImageQuality(buf, 160, 160);
    expect(metrics.isLightPaperBackground).toBe(true);
    expect(metrics.isBlurry).toBe(false);
    expect(metrics.isOverexposedOrGlare).toBe(false);

    const plan = evaluateEnhancementPlan(metrics);
    expect(plan.applyIlluminationCorrection).toBe(false);
    expect(plan.applyClahe).toBe(false);
    expect(plan.applyMildSharpen).toBe(false);
    expect(plan.isAlreadyGood).toBe(true);
  });

  it('triggers conservative illumination correction on uneven shadowed light paper', () => {
    const buf = new Uint8ClampedArray(160 * 160 * 4);
    for (let y = 0; y < 160; y++) {
      for (let x = 0; x < 160; x++) {
        const shade = Math.round(130 + (x / 159) * 115);
        const i = (y * 160 + x) * 4;
        buf[i] = shade;
        buf[i + 1] = shade;
        buf[i + 2] = shade;
        buf[i + 3] = 255;
      }
    }
    drawCrispLines(buf, 160, 160, [20, 20, 20]);
    const metrics = assessImageQuality(buf, 160, 160);
    expect(metrics.unevenIllumination).toBeGreaterThan(0.2);
    expect(metrics.isLightPaperBackground).toBe(true);

    const plan = evaluateEnhancementPlan(metrics);
    expect(plan.applyIlluminationCorrection).toBe(true);
    expect(plan.illuminationBlendAlpha).toBeLessThanOrEqual(0.65);
    expect(plan.isAlreadyGood).toBe(false);
  });

  it('does NOT whiten colored paper backgrounds', () => {
    const buf = makeSolid(160, 160, 190, 225, 255); // pastel blue paper
    drawCrispLines(buf, 160, 160, [15, 25, 45]);
    const metrics = assessImageQuality(buf, 160, 160);
    expect(metrics.colorfulnessScore).toBeGreaterThan(0.28);
    expect(metrics.isLightPaperBackground).toBe(false);

    const plan = evaluateEnhancementPlan(metrics);
    expect(plan.applyIlluminationCorrection).toBe(false);
  });

  it('triggers gentle CLAHE on low-contrast non-noisy documents', () => {
    const buf = makeSolid(160, 160, 185, 185, 185);
    drawCrispLines(buf, 160, 160, [130, 130, 130]);
    const metrics = assessImageQuality(buf, 160, 160);
    expect(metrics.contrastSpread).toBeLessThan(138);

    const plan = evaluateEnhancementPlan(metrics);
    expect(plan.applyClahe).toBe(true);
    expect(plan.claheBlendAlpha).toBeLessThanOrEqual(0.6);
  });

  it('skips enhancement on severely blurry and overexposed/glare documents', () => {
    const flat = makeSolid(120, 120, 180, 180, 180);
    const blurryMetrics = assessImageQuality(flat, 120, 120);
    expect(evaluateEnhancementPlan(blurryMetrics).skipReason).toBe('SEVERE_BLUR');

    const glare = makeSolid(120, 120, 254, 254, 254);
    const glareMetrics = assessImageQuality(glare, 120, 120, 120);
    expect(glareMetrics.isOverexposedOrGlare).toBe(true);
    expect(evaluateEnhancementPlan(glareMetrics).skipReason).toBe('OVEREXPOSED_OR_GLARE');
  });

  it('never labels an unchanged document as enhanced', () => {
    expect(
      resolveQualityResultStatus({ boundaryOutcome: 'no_crop_aligned', enhancementApplied: false, isAlreadyGood: true }),
    ).toBe('already_good');
    expect(
      resolveQualityResultStatus({ boundaryOutcome: 'no_crop_full_frame', enhancementApplied: true, isAlreadyGood: false }),
    ).toBe('enhanced_no_crop');
    expect(
      resolveQualityResultStatus({ boundaryOutcome: 'warped', enhancementApplied: false, isAlreadyGood: false }),
    ).toBe('enhanced');
    expect(
      resolveQualityResultStatus({ boundaryOutcome: 'fallback_original', enhancementApplied: false, isAlreadyGood: false }),
    ).toBe('fallback_original');
    expect(
      resolveQualityResultStatus({ boundaryOutcome: 'no_crop_aligned', enhancementApplied: false, isAlreadyGood: false }),
    ).toBe('fallback_original');
  });

  it('gates full-frame enhancement eligibility cleanly (accepts dim doc, rejects blur/vivid photo)', () => {
    // Dim ruled-paper-like image with dark text
    const dimDoc = makeSolid(160, 160, 168, 168, 164);
    drawCrispLines(dimDoc, 160, 160, [50, 50, 60]);
    expect(isEligibleForFullFrameEnhancement(assessImageQuality(dimDoc, 160, 160)).eligible).toBe(true);

    // Flat blurry scene rejected
    const flat = makeSolid(120, 120, 180, 180, 180);
    expect(isEligibleForFullFrameEnhancement(assessImageQuality(flat, 120, 120)).eligible).toBe(false);

    // Vivid colourful non-paper scene rejected
    const vivid = makeSolid(160, 160, 10, 140, 230);
    expect(isEligibleForFullFrameEnhancement(assessImageQuality(vivid, 160, 160, 100)).eligible).toBe(false);
  });
});

describe('enhancement quality guards (M4)', () => {
  it('passes when image is unchanged', () => {
    const img = makeSolid(120, 120, 240, 240, 240);
    drawCrispLines(img, 120, 120, [20, 20, 20]);
    const m = assessImageQuality(img, 120, 120);
    const g = checkEnhancementQualityGuards(img, 120, 120, img, 120, 120, m, m);
    expect(g.passed).toBe(true);
    expect(g.violations).toHaveLength(0);
  });

  it('rejects dimension changes', () => {
    const a = makeSolid(100, 100, 200, 200, 200);
    const b = makeSolid(98, 100, 200, 200, 200);
    const ma = assessImageQuality(a, 100, 100);
    const mb = assessImageQuality(b, 98, 100);
    const g = checkEnhancementQualityGuards(a, 100, 100, b, 98, 100, ma, mb);
    expect(g.passed).toBe(false);
    expect(g.violations.map((v) => v.code)).toContain('DIMENSIONS_CHANGED');
  });

  it('rejects severe colour shift (protects stamps/signatures/colored paper)', () => {
    const before = makeSolid(120, 120, 220, 60, 60); // red stamp tone
    const after = makeSolid(120, 120, 140, 140, 140); // desaturated gray
    const mb = assessImageQuality(before, 120, 120, 100);
    const ma = assessImageQuality(after, 120, 120, 100);
    const g = checkEnhancementQualityGuards(before, 120, 120, after, 120, 120, mb, ma);
    expect(g.passed).toBe(false);
    expect(g.violations.map((v) => v.code)).toContain('COLOUR_SHIFT');
  });

  it('rejects excessive highlight clipping increase and faint-stroke erasure', () => {
    const before = makeSolid(120, 120, 232, 232, 232);
    // Faint pencil-like gray strokes
    drawCrispLines(before, 120, 120, [195, 195, 195]);
    const after = makeSolid(120, 120, 255, 255, 255); // completely blown out!
    const mb = assessImageQuality(before, 120, 120, 120);
    const ma = assessImageQuality(after, 120, 120, 120);
    const g = checkEnhancementQualityGuards(before, 120, 120, after, 120, 120, mb, ma);
    expect(g.passed).toBe(false);
    const codes = g.violations.map((v) => v.code);
    expect(codes).toContain('HIGHLIGHT_CLIPPING_INCREASE');
    expect(codes).toContain('FAINT_STROKE_LOSS');
  });

  it('rejects sharpness regression and contrast regression', () => {
    const before = makeSolid(120, 120, 240, 240, 240);
    drawCrispLines(before, 120, 120, [20, 20, 20]);
    const after = makeSolid(120, 120, 160, 160, 160);
    drawCrispLines(after, 120, 120, [145, 145, 145]);
    const mb = assessImageQuality(before, 120, 120, 400);
    const ma = assessImageQuality(after, 120, 120, 100);
    const g = checkEnhancementQualityGuards(before, 120, 120, after, 120, 120, mb, ma);
    expect(g.passed).toBe(false);
    expect(g.violations.map((v) => v.code)).toContain('SHARPNESS_REGRESSION');
  });
});
