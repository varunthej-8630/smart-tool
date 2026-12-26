import { createMatScope } from './mat-guard.js';

export type SemanticAxis = 'horizontal' | 'vertical' | 'ambiguous';
export type UprightConfidence = 'high' | 'medium' | 'low';

export interface SemanticOrientationResult {
  applied: boolean;
  /** Clockwise rotation applied in degrees (`0`, `90`, `180`, `270`). */
  rotationDeg: 0 | 90 | 180 | 270;
  /** Detected reading axis of text lines prior to rotation. */
  axis: SemanticAxis;
  /** Column/row raw adaptive-threshold projection variance ratio (>1 = vertical text). */
  rawAxisRatio: number;
  /** Column/row morphologically smeared line projection variance ratio (>1 = vertical text). */
  smearAxisRatio: number;
  /** Confidence in the 0° vs 180° upright polarity choice (without OCR). */
  uprightConfidence: UprightConfidence;
  /** True when the document appears sideways/rotated but 180° polarity could not be confirmed safely. */
  orientationUncertain: boolean;
  reason: string;
  output: { width: number; height: number; rgba: Uint8ClampedArray };
  durationMs: number;
  leakedHandles: number;
}

function variance(arr: Float32Array): number {
  if (arr.length === 0) return 0;
  let mean = 0;
  for (let i = 0; i < arr.length; i++) mean += arr[i]!;
  mean /= arr.length;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i]! - mean;
    sum += d * d;
  }
  return sum / arr.length;
}

/**
 * Evaluates general, document-agnostic header-vs-footer asymmetry cues for a
 * candidate horizontal orientation (top vs bottom):
 * - Header/title banners tend to have higher chromatic content & slightly larger
 *   upper clean margins than dense footer codes.
 * - Dense square 2D barcode/QR blocks more commonly appear in the lower half of
 *   forms and identity cards than along the very top header strip.
 *
 * Returns a signed score in roughly `[-1, +1]`:
 *   positive -> current orientation (`top` is header) looks more upright
 *   negative -> 180° flip (`bottom` is header) looks more upright
 */
function scoreUprightPolarity(rgba: Uint8ClampedArray, w: number, h: number): number {
  const bandH = Math.max(12, Math.round(h * 0.24));
  const x0 = Math.round(w * 0.06);
  const x1 = Math.round(w * 0.94);

  const measureBand = (yStart: number, yEnd: number) => {
    let chromaSum = 0;
    let total = 0;
    let highFreqRight = 0;
    let hfTotal = 0;
    let darkStrokeSum = 0;
    const midX = Math.round(w * 0.5);

    for (let y = yStart; y < yEnd; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        const i = (y * w + x) * 4;
        const r = rgba[i]!;
        const g = rgba[i + 1]!;
        const b = rgba[i + 2]!;
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        chromaSum += (mx - mn) / 255;
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        if (l < 110) darkStrokeSum++;
        total++;

        // Dense monochrome 2D checkerboard transitions (QR/barcode indicator)
        if (x >= midX && x + 2 < w) {
          const iR = i + 8;
          const lR = 0.299 * rgba[iR]! + 0.587 * rgba[iR + 1]! + 0.114 * rgba[iR + 2]!;
          if (Math.abs(l - lR) > 70 && mx - mn < 30) highFreqRight++;
          hfTotal++;
        }
      }
    }
    return {
      chromaMean: total > 0 ? chromaSum / total : 0,
      darkDensity: total > 0 ? darkStrokeSum / total : 0,
      hfDensityRight: hfTotal > 0 ? highFreqRight / hfTotal : 0,
    };
  };

  const top = measureBand(Math.round(h * 0.04), bandH);
  const bot = measureBand(Math.max(bandH, h - bandH), Math.round(h * 0.96));

  // Header banners often carry more clean colour accent than bottom text margins.
  const chromaCue = Math.max(-0.5, Math.min(0.5, (top.chromaMean - bot.chromaMean) * 4.0));
  // Dense monochrome 2D code blocks (QR/barcode) appear more often in the bottom band.
  const qrCue = Math.max(-0.5, Math.min(0.5, (bot.hfDensityRight - top.hfDensityRight) * 3.0));
  // Avoid counting a nearly blank margin edge as a strong cue.
  const totalSignal = Math.abs(chromaCue) + Math.abs(qrCue);
  if (totalSignal < 0.06) return 0;

  return Math.max(-1, Math.min(1, chromaCue + qrCue));
}

function rotateRgbaMat(cv: any, input: { width: number; height: number; rgba: Uint8ClampedArray }, deg: 90 | 180 | 270) {
  let output: { width: number; height: number; rgba: Uint8ClampedArray };
  const scope = createMatScope();
  try {
    const src = scope.track(cv.matFromArray(input.height, input.width, cv.CV_8UC4, input.rgba));
    const dst = scope.track(new cv.Mat());
    const code =
      deg === 90
        ? cv.ROTATE_90_CLOCKWISE
        : deg === 180
          ? cv.ROTATE_180
          : cv.ROTATE_90_COUNTERCLOCKWISE;
    cv.rotate(src, dst, code);
    output = { width: dst.cols, height: dst.rows, rgba: new Uint8ClampedArray(dst.data) };
  } finally {
    scope.releaseAll();
  }
  return { output, leakedHandles: scope.count };
}

/**
 * Lightweight, document-agnostic semantic orientation correction for 0° / 90° / 180° / 270°.
 *
 * Uses adaptive-thresholded text-line projection variance (raw + morphologically smeared)
 * to reliably distinguish horizontal text (`0°`/`180°`) from vertical sideways text (`90°`/`270°`).
 *
 * For 0°-vs-180° upright polarity (which cannot be guaranteed universally without OCR),
 * applies general layout cues conservatively and explicitly reports `orientationUncertain: true`
 * whenever polarity cannot be confirmed with sufficient confidence rather than guessing silently.
 */
export function detectAndCorrectSemanticOrientation(
  cv: any,
  input: { width: number; height: number; rgba: Uint8ClampedArray },
): SemanticOrientationResult {
  const t0 = performance.now();
  const { width, height, rgba } = input;
  if (width < 80 || height < 80) {
    return {
      applied: false,
      rotationDeg: 0,
      axis: 'ambiguous',
      rawAxisRatio: 1,
      smearAxisRatio: 1,
      uprightConfidence: 'low',
      orientationUncertain: false,
      reason: 'IMAGE_TOO_SMALL',
      output: input,
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles: 0,
    };
  }

  let rawAxisRatio = 1;
  let smearAxisRatio = 1;
  let leakedHandles = 0;

  const maxE = 480;
  const s = Math.min(1, maxE / Math.max(width, height));
  const sw = Math.max(48, Math.round(width * s));
  const sh = Math.max(48, Math.round(height * s));

  const scope = createMatScope();
  try {
    const src = scope.track(cv.matFromArray(height, width, cv.CV_8UC4, rgba));
    const small = scope.track(new cv.Mat());
    cv.resize(src, small, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA);
    const gray = scope.track(new cv.Mat());
    cv.cvtColor(small, gray, cv.COLOR_RGBA2GRAY);
    const bin = scope.track(new cv.Mat());
    cv.adaptiveThreshold(gray, bin, 255, cv.ADAPTIVE_THRESH_GAUSSIAN_C, cv.THRESH_BINARY_INV, 21, 12);

    const x0 = Math.round(sw * 0.08);
    const x1 = Math.round(sw * 0.92);
    const y0 = Math.round(sh * 0.08);
    const y1 = Math.round(sh * 0.92);
    const rw = Math.max(1, x1 - x0);
    const rh = Math.max(1, y1 - y0);
    const bd = bin.data as Uint8Array;

    const rowSums = new Float32Array(rh);
    const colSums = new Float32Array(rw);
    for (let y = y0; y < y1; y++) {
      let rs = 0;
      const rowOff = y * sw;
      for (let x = x0; x < x1; x++) {
        if (bd[rowOff + x]) {
          rs++;
          colSums[x - x0]! += 1;
        }
      }
      rowSums[y - y0] = rs / rw;
    }
    for (let x = 0; x < rw; x++) colSums[x]! /= rh;

    const rawRowVar = variance(rowSums);
    const rawColVar = variance(colSums);
    rawAxisRatio = rawColVar / Math.max(1e-6, rawRowVar);

    // Morphologically smear horizontally vs vertically to reinforce line-direction detection.
    const hK = scope.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(15, 3)));
    const vK = scope.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 15)));
    const hClose = scope.track(new cv.Mat());
    const vClose = scope.track(new cv.Mat());
    cv.morphologyEx(bin, hClose, cv.MORPH_CLOSE, hK);
    cv.morphologyEx(bin, vClose, cv.MORPH_CLOSE, vK);

    const hData = hClose.data as Uint8Array;
    const vData = vClose.data as Uint8Array;
    const hProj = new Float32Array(rh);
    const vProj = new Float32Array(rw);
    for (let y = y0; y < y1; y++) {
      let rs = 0;
      const rowOff = y * sw;
      for (let x = x0; x < x1; x++) {
        if (hData[rowOff + x]) rs++;
        if (vData[rowOff + x]) vProj[x - x0]! += 1;
      }
      hProj[y - y0] = rs / rw;
    }
    for (let x = 0; x < rw; x++) vProj[x]! /= rh;

    smearAxisRatio = variance(vProj) / Math.max(1e-6, variance(hProj));
  } finally {
    scope.releaseAll();
  }
  leakedHandles += scope.count;

  const isStronglyVertical = rawAxisRatio >= 1.9 && smearAxisRatio >= 1.55;
  const isStronglyHorizontal = rawAxisRatio <= 0.55 && smearAxisRatio <= 0.65;
  const axis: SemanticAxis = isStronglyVertical
    ? 'vertical'
    : isStronglyHorizontal
      ? 'horizontal'
      : 'ambiguous';

  if (axis === 'ambiguous') {
    return {
      applied: false,
      rotationDeg: 0,
      axis,
      rawAxisRatio: Number(rawAxisRatio.toFixed(3)),
      smearAxisRatio: Number(smearAxisRatio.toFixed(3)),
      uprightConfidence: 'low',
      orientationUncertain: false,
      reason: 'AXIS_AMBIGUOUS_NO_ROTATION',
      output: input,
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles,
    };
  }

  // Case 1: Text lines already run horizontally (0° or 180°).
  // Without OCR, only flip 180° on very strong multi-cue asymmetry; otherwise keep 0°.
  if (axis === 'horizontal') {
    const score0 = scoreUprightPolarity(rgba, width, height);
    if (score0 < -0.58) {
      const rot = rotateRgbaMat(cv, input, 180);
      return {
        applied: true,
        rotationDeg: 180,
        axis,
        rawAxisRatio: Number(rawAxisRatio.toFixed(3)),
        smearAxisRatio: Number(smearAxisRatio.toFixed(3)),
        uprightConfidence: 'medium',
        orientationUncertain: true,
        reason: 'HORIZONTAL_UPSIDE_DOWN_CUE',
        output: rot.output,
        durationMs: Number((performance.now() - t0).toFixed(2)),
        leakedHandles: leakedHandles + rot.leakedHandles,
      };
    }
    return {
      applied: false,
      rotationDeg: 0,
      axis,
      rawAxisRatio: Number(rawAxisRatio.toFixed(3)),
      smearAxisRatio: Number(smearAxisRatio.toFixed(3)),
      uprightConfidence: score0 > 0.15 ? 'medium' : 'low',
      orientationUncertain: false,
      reason: 'ALREADY_HORIZONTAL',
      output: input,
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles,
    };
  }

  // Case 2: Clearly sideways document (text lines run vertically: 90° CW or 270° / 90° CCW).
  // Evaluate both horizontal rotations using general layout cues (header colour + lower QR/code blocks).
  const rot270 = rotateRgbaMat(cv, input, 270);
  const rot90 = rotateRgbaMat(cv, input, 90);
  leakedHandles += rot270.leakedHandles + rot90.leakedHandles;

  const score270 = scoreUprightPolarity(rot270.output.rgba, rot270.output.width, rot270.output.height);
  const score90 = scoreUprightPolarity(rot90.output.rgba, rot90.output.width, rot90.output.height);
  const diff = score270 - score90;

  if (Math.abs(diff) >= 0.12) {
    const pick270 = diff > 0;
    const confidence: UprightConfidence = Math.abs(diff) >= 0.35 ? 'medium' : 'low';
    return {
      applied: true,
      rotationDeg: pick270 ? 270 : 90,
      axis,
      rawAxisRatio: Number(rawAxisRatio.toFixed(3)),
      smearAxisRatio: Number(smearAxisRatio.toFixed(3)),
      uprightConfidence: confidence,
      orientationUncertain: true,
      reason: pick270 ? 'SIDEWAYS_ROTATED_270_BY_LAYOUT_CUE' : 'SIDEWAYS_ROTATED_90_BY_LAYOUT_CUE',
      output: pick270 ? rot270.output : rot90.output,
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles,
    };
  }

  // Sideways axis is strongly confirmed, but 90° CW vs 270° CCW cannot be distinguished safely
  // without OCR: do NOT silently guess an upside-down flip! Return original with honest flag.
  return {
    applied: false,
    rotationDeg: 0,
    axis,
    rawAxisRatio: Number(rawAxisRatio.toFixed(3)),
    smearAxisRatio: Number(smearAxisRatio.toFixed(3)),
    uprightConfidence: 'low',
    orientationUncertain: true,
    reason: 'SIDEWAYS_DETECTED_POLARITY_AMBIGUOUS',
    output: input,
    durationMs: Number((performance.now() - t0).toFixed(2)),
    leakedHandles,
  };
}
