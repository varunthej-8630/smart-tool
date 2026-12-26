import { createMatScope } from './mat-guard.js';

export interface DewarpResult {
  applied: boolean;
  output: { width: number; height: number; rgba: Uint8ClampedArray };
  /** Estimated center-vs-chord vertical bow as fraction of page height (0..1). */
  bowRatio: number;
  /** Number of consistent horizontal curves (ruled lines / edges) supporting the fit. */
  supportingCurves: number;
  /** Minimum vertical Jacobian `d(mapY)/dy` (must stay > 0.78 to prevent foldovers/stretching). */
  minJacobianY: number;
  /** Reason if dewarping was skipped. */
  skipReason: string | null;
  durationMs: number;
  leakedHandles: number;
}

interface QuadraticCurve {
  a: number;
  b: number;
  c: number;
  bowPx: number;
  rmse: number;
  yMean: number;
}

/**
 * Fits a quadratic `y = a*u^2 + b*u + c` where `u = (x - w/2) / (w/2) in [-1, 1]`
 * using ordinary least squares on 3×3 normal equations (exact, zero dependencies).
 */
function fitQuadratic(points: ReadonlyArray<{ u: number; y: number }>): QuadraticCurve | null {
  const n = points.length;
  if (n < 5) return null;

  let s0 = n;
  let s1 = 0;
  let s2 = 0;
  let s3 = 0;
  let s4 = 0;
  let t0 = 0;
  let t1 = 0;
  let t2 = 0;
  for (const p of points) {
    const u = p.u;
    const u2 = u * u;
    s1 += u;
    s2 += u2;
    s3 += u2 * u;
    s4 += u2 * u2;
    t0 += p.y;
    t1 += u * p.y;
    t2 += u2 * p.y;
  }

  // Solve 3x3 symmetric system [s4 s3 s2; s3 s2 s1; s2 s1 s0] * [a, b, c]^T = [t2, t1, t0]^T
  const m = [
    [s4, s3, s2, t2],
    [s3, s2, s1, t1],
    [s2, s1, s0, t0],
  ];
  for (let i = 0; i < 3; i++) {
    let pivot = i;
    for (let r = i + 1; r < 3; r++) {
      if (Math.abs(m[r]![i]!) > Math.abs(m[pivot]![i]!)) pivot = r;
    }
    if (Math.abs(m[pivot]![i]!) < 1e-8) return null;
    if (pivot !== i) {
      const tmp = m[i]!;
      m[i] = m[pivot]!;
      m[pivot] = tmp;
    }
    const div = m[i]![i]!;
    for (let k = i; k < 4; k++) m[i]![k]! /= div;
    for (let r = 0; r < 3; r++) {
      if (r === i) continue;
      const factor = m[r]![i]!;
      for (let k = i; k < 4; k++) m[r]![k]! -= factor * m[i]![k]!;
    }
  }
  const a = m[0]![3]!;
  const b = m[1]![3]!;
  const c = m[2]![3]!;
  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) return null;

  let sqErr = 0;
  for (const p of points) {
    const pred = a * p.u * p.u + b * p.u + c;
    const err = p.y - pred;
    sqErr += err * err;
  }
  const rmse = Math.sqrt(sqErr / n);
  // At u=0 (center) vs average of u=-1 and u=1: center - 0.5*(y(-1)+y(1)) = -a.
  const bowPx = -a;
  return { a, b, c, bowPx, rmse, yMean: t0 / n };
}

/**
 * Traces continuous near-horizontal curve ridges across vertical slices inside
 * a Sobel-Y horizontal-edge response map (detects ruled lines, printed baselines,
 * and bowed paper top/bottom borders).
 */
function traceHorizontalCurves(
  edgeData: Uint8Array,
  sw: number,
  sh: number,
): QuadraticCurve[] {
  const numCols = 14;
  const xStart = Math.round(sw * 0.12);
  const xEnd = Math.round(sw * 0.88);
  const colSpan = (xEnd - xStart) / (numCols - 1);
  const colXs: number[] = [];
  for (let i = 0; i < numCols; i++) colXs.push(Math.round(xStart + i * colSpan));

  // Find candidate horizontal peak Y positions in the central column.
  const midX = colXs[Math.floor(numCols / 2)]!;
  const minGap = Math.max(8, Math.round(sh * 0.03));
  const peaks: number[] = [];
  const topPad = Math.round(sh * 0.03);
  const botPad = Math.round(sh * 0.97);

  for (let y = topPad; y < botPad; y++) {
    let sum = 0;
    for (let dx = -4; dx <= 4; dx++) {
      const xx = Math.max(0, Math.min(sw - 1, midX + dx));
      sum += edgeData[y * sw + xx]!;
    }
    const val = sum / 9;
    if (val < 38) continue;

    // Local vertical peak check.
    let isPeak = true;
    for (let dy = -3; dy <= 3; dy++) {
      if (dy === 0) continue;
      let nSum = 0;
      const yy = Math.max(0, Math.min(sh - 1, y + dy));
      for (let dx = -4; dx <= 4; dx++) {
        const xx = Math.max(0, Math.min(sw - 1, midX + dx));
        nSum += edgeData[yy * sw + xx]!;
      }
      if (nSum / 9 > val) {
        isPeak = false;
        break;
      }
    }
    if (isPeak && (peaks.length === 0 || y - peaks[peaks.length - 1]! >= minGap)) {
      peaks.push(y);
    }
  }

  const curves: QuadraticCurve[] = [];
  const maxStepY = Math.max(4, Math.round(sh * 0.018));

  for (const seedY of peaks.slice(0, 28)) {
    const pts: Array<{ u: number; y: number }> = [];
    const midIdx = Math.floor(numCols / 2);

    const traceDir = (step: 1 | -1) => {
      let curY = seedY;
      for (let ci = midIdx + (step === 1 ? 0 : -1); ci >= 0 && ci < numCols; ci += step) {
        const x = colXs[ci]!;
        let bestY = -1;
        let bestScore = 26;
        for (let y = Math.max(1, curY - maxStepY); y <= Math.min(sh - 2, curY + maxStepY); y++) {
          let sum = 0;
          for (let dx = -3; dx <= 3; dx++) {
            const xx = Math.max(0, Math.min(sw - 1, x + dx));
            sum += edgeData[y * sw + xx]!;
          }
          const score = sum / 7;
          if (score > bestScore) {
            bestScore = score;
            bestY = y;
          }
        }
        if (bestY < 0) break;
        curY = bestY;
        const u = (x - sw * 0.5) / (sw * 0.5);
        pts.push({ u, y: bestY });
      }
    };

    traceDir(1);
    traceDir(-1);
    if (pts.length < Math.ceil(numCols * 0.72)) continue;

    const fit = fitQuadratic(pts);
    if (!fit) continue;
    // Reject noisy jagged traces or steeply tilted lines.
    if (fit.rmse > Math.max(2.6, sh * 0.006)) continue;
    if (Math.abs(fit.b) > sh * 0.05) continue;
    curves.push(fit);
  }

  return curves;
}

/**
 * Conservative curved-page dewarping using OpenCV `cv.remap`.
 *
 * Only activates when:
 * 1. At least 3 consistent horizontal curves (ruled lines / text rows / borders)
 *    agree on the curvature sign and magnitude.
 * 2. Measured vertical bow is meaningful (`1.0%`–`6.5%` of page height).
 * 3. Remap Jacobian stays strictly monotone (`d(mapY)/dy >= 0.78`) with zero foldovers.
 *
 * Straight documents (A4 printouts, receipts, flat ID cards, QR codes, barcodes) are
 * returned untouched with zero extra resampling.
 */
export function maybeDewarpCurvedPage(
  cv: any,
  input: { width: number; height: number; rgba: Uint8ClampedArray },
): DewarpResult {
  const t0 = performance.now();
  const { width: w, height: h } = input;
  if (w < 120 || h < 120) {
    return {
      applied: false,
      output: input,
      bowRatio: 0,
      supportingCurves: 0,
      minJacobianY: 1,
      skipReason: 'IMAGE_TOO_SMALL',
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles: 0,
    };
  }

  const maxWork = 640;
  const scale = Math.min(1, maxWork / Math.max(w, h));
  const sw = Math.max(64, Math.round(w * scale));
  const sh = Math.max(64, Math.round(h * scale));

  let curves: QuadraticCurve[] = [];
  const scope = createMatScope();
  try {
    const src = scope.track(cv.matFromArray(h, w, cv.CV_8UC4, input.rgba));
    const smallRgba = scope.track(new cv.Mat());
    cv.resize(src, smallRgba, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA);
    const gray = scope.track(new cv.Mat());
    cv.cvtColor(smallRgba, gray, cv.COLOR_RGBA2GRAY);
    const blur = scope.track(new cv.Mat());
    cv.GaussianBlur(gray, blur, new cv.Size(3, 3), 0);

    // Emphasize horizontal edges (ruled lines, printed baselines, page top/bottom).
    const gradY = scope.track(new cv.Mat());
    cv.Sobel(blur, gradY, cv.CV_16S, 0, 1, 3);
    const absY = scope.track(new cv.Mat());
    cv.convertScaleAbs(gradY, absY);

    curves = traceHorizontalCurves(new Uint8Array(absY.data), sw, sh);
  } finally {
    scope.releaseAll();
  }

  if (curves.length < 3) {
    return {
      applied: false,
      output: input,
      bowRatio: 0,
      supportingCurves: curves.length,
      minJacobianY: 1,
      skipReason: 'INSUFFICIENT_HORIZONTAL_CURVES',
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles: scope.count,
    };
  }

  // Filter curves agreeing with the median bow direction & reject outliers.
  const bows = curves.map((c) => c.bowPx).sort((a, b) => a - b);
  const medianBow = bows[bows.length >> 1]!;
  const medianBowRatio = Math.abs(medianBow) / sh;

  // Flat pages (< 0.9% bow) or severely crumpled pages (> 6.5% bow) stay untouched.
  if (medianBowRatio < 0.009) {
    return {
      applied: false,
      output: input,
      bowRatio: Number(medianBowRatio.toFixed(4)),
      supportingCurves: curves.length,
      minJacobianY: 1,
      skipReason: 'FLAT_PAGE_NO_DEWARP_NEEDED',
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles: scope.count,
    };
  }
  if (medianBowRatio > 0.065) {
    return {
      applied: false,
      output: input,
      bowRatio: Number(medianBowRatio.toFixed(4)),
      supportingCurves: curves.length,
      minJacobianY: 1,
      skipReason: 'CURVATURE_TOO_EXTREME',
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles: scope.count,
    };
  }

  const sign = medianBow >= 0 ? 1 : -1;
  const consistent = curves.filter(
    (c) => Math.sign(c.bowPx) === sign && Math.abs(c.bowPx - medianBow) <= Math.max(4, Math.abs(medianBow) * 0.75),
  );
  if (consistent.length < 3 || consistent.length / curves.length < 0.60) {
    return {
      applied: false,
      output: input,
      bowRatio: Number(medianBowRatio.toFixed(4)),
      supportingCurves: consistent.length,
      minJacobianY: 1,
      skipReason: 'INCONSISTENT_CURVATURE',
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles: scope.count,
    };
  }

  // Fit a smooth vertical variation of curvature amplitude `a(v) = a0 + a1*v`, v in [0, 1].
  // This naturally handles notebooks whose top/bottom edges bow differently.
  let sv0 = consistent.length;
  let sv1 = 0;
  let sv2 = 0;
  let sa0 = 0;
  let sa1 = 0;
  for (const c of consistent) {
    const v = Math.max(0, Math.min(1, c.yMean / sh));
    const aOrig = c.a / scale; // scale from small height back to full height
    sv1 += v;
    sv2 += v * v;
    sa0 += aOrig;
    sa1 += v * aOrig;
  }
  const det = sv0 * sv2 - sv1 * sv1;
  let a0 = sa0 / Math.max(1, sv0);
  let a1 = 0;
  if (Math.abs(det) > 1e-6 && consistent.length >= 4) {
    const fa0 = (sv2 * sa0 - sv1 * sa1) / det;
    const fa1 = (-sv1 * sa0 + sv0 * sa1) / det;
    // Cap variation so extrapolated top/bottom edges never overshoot or fold.
    if (Number.isFinite(fa0) && Number.isFinite(fa1) && Math.abs(fa1) <= Math.abs(a0) * 1.4) {
      a0 = fa0;
      a1 = fa1;
    }
  }

  // Build validated remap grids (`mapX`, `mapY`) with strict Jacobian check.
  // For each destination (x, y), source sample is at y_src = y + a(v) * (u^2 - 0.5)
  // so edges flatten smoothly with zero net vertical crop shift.
  const mapXData = new Float32Array(w * h);
  const mapYData = new Float32Array(w * h);
  let minJacobianY = Infinity;
  const invHalfW = 1 / (w * 0.5);
  const invH = 1 / Math.max(1, h - 1);

  for (let y = 0; y < h; y++) {
    const v = y * invH;
    const aAtY = a0 + a1 * v;
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const u = (x - w * 0.5) * invHalfW;
      const arch = u * u - 0.5;
      const srcY = y + aAtY * arch;
      mapXData[rowOff + x] = x;
      mapYData[rowOff + x] = srcY;
      if (y > 0) {
        const jac = srcY - mapYData[(y - 1) * w + x]!;
        if (jac < minJacobianY) minJacobianY = jac;
      }
    }
  }

  if (!Number.isFinite(minJacobianY) || minJacobianY < 0.78) {
    return {
      applied: false,
      output: input,
      bowRatio: Number(medianBowRatio.toFixed(4)),
      supportingCurves: consistent.length,
      minJacobianY: Number((Number.isFinite(minJacobianY) ? minJacobianY : 0).toFixed(4)),
      skipReason: 'REMAP_JACOBIAN_UNSAFE',
      durationMs: Number((performance.now() - t0).toFixed(2)),
      leakedHandles: scope.count,
    };
  }

  let outRgba: Uint8ClampedArray;
  const remapScope = createMatScope();
  try {
    const src = remapScope.track(cv.matFromArray(h, w, cv.CV_8UC4, input.rgba));
    const mapX = remapScope.track(cv.matFromArray(h, w, cv.CV_32FC1, mapXData));
    const mapY = remapScope.track(cv.matFromArray(h, w, cv.CV_32FC1, mapYData));
    const dst = remapScope.track(new cv.Mat());
    cv.remap(src, dst, mapX, mapY, cv.INTER_CUBIC, cv.BORDER_REPLICATE);
    outRgba = new Uint8ClampedArray(dst.data);
  } finally {
    remapScope.releaseAll();
  }

  return {
    applied: true,
    output: { width: w, height: h, rgba: outRgba },
    bowRatio: Number(medianBowRatio.toFixed(4)),
    supportingCurves: consistent.length,
    minJacobianY: Number(minJacobianY.toFixed(4)),
    skipReason: null,
    durationMs: Number((performance.now() - t0).toFixed(2)),
    leakedHandles: remapScope.count,
  };
}
