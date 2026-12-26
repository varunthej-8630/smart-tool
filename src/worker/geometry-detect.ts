import {
  computeCandidateHeuristicScore,
  computeInteriorAngles,
  computeOppositeSideRatio,
  computePerspectiveOutputSize,
  countBoundaryTouches,
  isConvexQuad,
  isPointInsidePolygon,
  mapQuadFromProxyToWorking,
  orderQuadCorners,
  polygonArea,
  selectBestBoundaryCandidate,
  type BoundaryOutcome,
  type BoundarySelectionResult,
  type CandidateMetrics,
  type Point2D,
  type Quad,
} from '../geometry.js';
import { createMatScope, withMatScope } from './mat-guard.js';

export interface DetectAndWarpOptions {
  /** Provisional uncalibrated heuristic confidence threshold. Default: 0.65. */
  confidenceThreshold?: number;
  /** Maximum output long edge (prevents unnecessary upscaling). Default: 2480. */
  workingMaxEdge?: number;
  /** Default inward crop is strictly 0 px to avoid clipping content. */
  insetPx?: number;
  /** Whether to run OpenCV warpPerspective when outcome is `'warped'`. Default: true. */
  applyWarp?: boolean;
}

export interface DetectAndWarpResult {
  outcome: BoundaryOutcome;
  selection: BoundarySelectionResult;
  /** Working-space ordered quad if detected, or null on fallback. */
  workingQuad: Quad | null;
  /** Optional raw contour hull points in proxy space for dewarp / dev overlay. */
  proxyContour?: Point2D[] | null;
  /** Perspective-corrected RGBA pixels when `outcome === 'warped'`, otherwise null. */
  warped: { width: number; height: number; rgba: Uint8ClampedArray } | null;
  /** Elapsed timing breakdown inside worker (ms). */
  timingsMs: {
    detect: number;
    warp: number;
    total: number;
  };
  /** Debug metrics for dev/test verification only. */
  diagnostics: {
    sharpnessVariance: number;
    rawCandidatesCount: number;
    passesExecuted: CandidateMetrics['pass'][];
    leakedHandles: number;
  };
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(v)));
}

/**
 * Samples median grayscale value from a single-channel 8-bit Mat data array
 * using a fast 256-bin histogram (O(N), zero sorting allocation).
 */
function computeMedianGray(grayData: Uint8Array): number {
  const hist = new Uint32Array(256);
  const step = grayData.length > 200_000 ? 4 : 1;
  let count = 0;
  for (let i = 0; i < grayData.length; i += step) {
    hist[grayData[i]!]!++;
    count++;
  }
  const half = count / 2;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v]!;
    if (acc >= half) return v;
  }
  return 128;
}

/**
 * Estimates the border background RGB color using median samples along the 4 image edges.
 */
function sampleBorderRgb(rgba: Uint8ClampedArray, w: number, h: number): [number, number, number] {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  const step = Math.max(1, Math.floor(Math.min(w, h) / 40));

  const push = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    rs.push(rgba[idx]!);
    gs.push(rgba[idx + 1]!);
    bs.push(rgba[idx + 2]!);
  };

  for (let x = 0; x < w; x += step) {
    push(x, 1);
    push(x, Math.max(0, h - 2));
  }
  for (let y = 0; y < h; y += step) {
    push(1, y);
    push(Math.max(0, w - 2), y);
  }
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  bs.sort((a, b) => a - b);
  const mid = rs.length >> 1;
  return [rs[mid] ?? 128, gs[mid] ?? 128, bs[mid] ?? 128];
}

/**
 * Evaluates edge gradient support and interior-vs-exterior luminance/color contrast
 * along all 4 sides of a candidate quad. Helps reject internal printed borders
 * (bright paper on BOTH sides) and spurious contours inside photos.
 */
function measureBoundarySupport(
  q: Quad,
  rgba: Uint8ClampedArray,
  gray: Uint8Array,
  w: number,
  h: number,
  excludeBands?: { top: number; bottom: number },
): {
  edgeGradientScore: number;
  contrastScore: number;
  outerRingLumaDelta: number;
  outerRingChromaDelta: number;
  outsideSamePaperRatio: number;
  outsideContentEdgeDensity: number;
} {
  let cx = 0;
  let cy = 0;
  for (const p of q) {
    cx += p.x;
    cy += p.y;
  }
  cx /= 4;
  cy /= 4;

  const samplesPerEdge = 16;
  const ringOffset = Math.max(5, Math.min(12, Math.round(Math.min(w, h) * 0.015)));
  const edgeStrong = [0, 0, 0, 0];
  let totalLumaDelta = 0;
  let totalChromaDelta = 0;
  let validPairs = 0;
  let sideScores: number[] = [];

  for (let e = 0; e < 4; e++) {
    const a = q[e]!;
    const b = q[(e + 1) % 4]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 8) {
      sideScores.push(0);
      continue;
    }

    // Outward unit normal relative to centroid.
    let nx = -dy / len;
    let ny = dx / len;
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    if (nx * (mx - cx) + ny * (my - cy) < 0) {
      nx = -nx;
      ny = -ny;
    }

    let edgeHits = 0;
    let edgePairs = 0;
    const bandOffsets = [-10, -8, -6, -4, -2, 0, 2, 4, 6, 8, 10];
    for (let s = 1; s < samplesPerEdge; s++) {
      const t = s / samplesPerEdge;
      const px = mx + (t - 0.5) * dx;
      const py = my + (t - 0.5) * dy;

      // Search a narrow perpendicular band around the chord so soft or mildly curved
      // paper edges (e.g. open notebooks) still register true normal gradient strength.
      let maxGrad = 0;
      for (const d of bandOffsets) {
        const sx = px + nx * d;
        const sy = py + ny * d;
        const gx = clampInt(sx + nx * 3, 0, w - 1);
        const gy = clampInt(sy + ny * 3, 0, h - 1);
        const hx = clampInt(sx - nx * 3, 0, w - 1);
        const hy = clampInt(sy - ny * 3, 0, h - 1);
        const grad = Math.abs(gray[gy * w + gx]! - gray[hy * w + hx]!);
        if (grad > maxGrad) maxGrad = grad;
      }
      if (maxGrad >= 10) edgeHits++;

      const ox = clampInt(px + nx * ringOffset, 0, w - 1);
      const oy = clampInt(py + ny * ringOffset, 0, h - 1);
      const ix = clampInt(px - nx * ringOffset, 0, w - 1);
      const iy = clampInt(py - ny * ringOffset, 0, h - 1);
      const oIdx = oy * w + ox;
      const iIdx = iy * w + ix;

      // Skip border pairs where outward sample clipped onto the image boundary itself.
      const outInBounds =
        px + nx * ringOffset >= 1 &&
        px + nx * ringOffset <= w - 2 &&
        py + ny * ringOffset >= 1 &&
        py + ny * ringOffset <= h - 2;

      if (outInBounds) {
        const lumaDiff = Math.abs(gray[iIdx]! - gray[oIdx]!);
        const o4 = oIdx * 4;
        const i4 = iIdx * 4;
        const dr = rgba[i4]! - rgba[o4]!;
        const dg = rgba[i4 + 1]! - rgba[o4 + 1]!;
        const db = rgba[i4 + 2]! - rgba[o4 + 2]!;
        const chromaDist = Math.sqrt(dr * dr + dg * dg + db * db) / Math.sqrt(3);

        totalLumaDelta += lumaDiff;
        totalChromaDelta += chromaDist;
        validPairs++;
      }
      edgePairs++;
    }
    edgeStrong[e] = edgePairs > 0 ? edgeHits / edgePairs : 0;
    sideScores.push(edgeStrong[e]!);
  }

  // Average + minimum-edge blend ensures a weak/broken 4th side reduces score honestly.
  const meanEdge = sideScores.reduce((a, b) => a + b, 0) / 4;
  const minEdge = Math.min(...sideScores);
  const edgeGradientScore = Math.max(0, Math.min(1, 0.7 * meanEdge + 0.3 * minEdge));

  const outerRingLumaDelta = validPairs > 0 ? totalLumaDelta / validPairs : 0;
  const outerRingChromaDelta = validPairs > 0 ? totalChromaDelta / validPairs : 0;

  // If the candidate hugs the frame edge (`validPairs === 0`), give neutral contrast credit
  // so genuine full-frame documents aren't penalized for lacking exterior border pixels.
  const contrastScore =
    validPairs === 0
      ? 0.75
      : Math.max(0, Math.min(1, Math.max(outerRingLumaDelta / 55, outerRingChromaDelta / 48)));

  // Measure exterior page continuity & printed content density outside the candidate quad.
  // Helps distinguish internal boxes (barcode/QR quiet zones, tables, passport-photo frames,
  // printed IDs on A4) from genuine standalone documents or narrow receipts on a desk.
  let outsideTotal = 0;
  let outsideSamePaper = 0;
  let outsideInkEdges = 0;
  const padMargin = Math.max(8, Math.round(Math.min(w, h) * 0.02));
  const stepOut = Math.max(2, Math.round(Math.min(w, h) / 140));
  const expandedQuad: Quad = [
    { x: q[0].x + (q[0].x - cx >= 0 ? padMargin : -padMargin), y: q[0].y + (q[0].y - cy >= 0 ? padMargin : -padMargin) },
    { x: q[1].x + (q[1].x - cx >= 0 ? padMargin : -padMargin), y: q[1].y + (q[1].y - cy >= 0 ? padMargin : -padMargin) },
    { x: q[2].x + (q[2].x - cx >= 0 ? padMargin : -padMargin), y: q[2].y + (q[2].y - cy >= 0 ? padMargin : -padMargin) },
    { x: q[3].x + (q[3].x - cx >= 0 ? padMargin : -padMargin), y: q[3].y + (q[3].y - cy >= 0 ? padMargin : -padMargin) },
  ];

  // Sample exterior luminance baseline to check if a bright neutral paper continues outside.
  // Exclude detected white scanner-app header/footer bars so artificial margins never masquerade
  // as surrounding document paper (which falsely rejected real laminated ID cards as internal boxes).
  const yMinOut = Math.max(4, excludeBands?.top ?? 0);
  const yMaxOut = Math.min(h - 4, h - (excludeBands?.bottom ?? 0));
  for (let y = yMinOut; y < yMaxOut; y += stepOut) {
    for (let x = 4; x < w - 4; x += stepOut) {
      if (isPointInsidePolygon({ x, y }, expandedQuad)) continue;
      const gIdx = y * w + x;
      const l = gray[gIdx]!;
      const p4 = gIdx * 4;
      const r = rgba[p4]!;
      const gr = rgba[p4 + 1]!;
      const b = rgba[p4 + 2]!;
      const chroma = Math.max(r, gr, b) - Math.min(r, gr, b);
      // Light neutral/cream paper surface outside candidate?
      if (l >= 160 && chroma <= 42) {
        outsideSamePaper++;
      }
      // Sharp printed stroke/edge transition outside candidate?
      const gx = Math.abs(gray[y * w + (x + 2)]! - gray[y * w + (x - 2)]!);
      const gy = Math.abs(gray[(y + 2) * w + x]! - gray[(y - 2) * w + x]!);
      if (gx >= 32 || gy >= 32) {
        outsideInkEdges++;
      }
      outsideTotal++;
    }
  }
  const outsideSamePaperRatio = outsideTotal > 0 ? outsideSamePaper / outsideTotal : 0;
  const outsideContentEdgeDensity = outsideTotal > 0 ? outsideInkEdges / outsideTotal : 0;

  return {
    edgeGradientScore: Number(edgeGradientScore.toFixed(4)),
    contrastScore: Number(contrastScore.toFixed(4)),
    outerRingLumaDelta: Number(outerRingLumaDelta.toFixed(2)),
    outerRingChromaDelta: Number(outerRingChromaDelta.toFixed(2)),
    outsideSamePaperRatio: Number(outsideSamePaperRatio.toFixed(4)),
    outsideContentEdgeDensity: Number(outsideContentEdgeDensity.toFixed(4)),
  };
}

/**
 * Fits an infinite line `a*x + b*y + c = 0` via OpenCV `fitLine` (or fallback endpoints)
 * and intersects two adjacent sides to recover sharp corners from curved/rounded contours.
 */
function intersectLines(
  l1: { vx: number; vy: number; x0: number; y0: number },
  l2: { vx: number; vy: number; x0: number; y0: number },
): Point2D | null {
  const det = l1.vx * l2.vy - l1.vy * l2.vx;
  if (Math.abs(det) < 1e-4) return null;
  const dx = l2.x0 - l1.x0;
  const dy = l2.y0 - l1.y0;
  const t = (dx * l2.vy - dy * l2.vx) / det;
  const x = l1.x0 + t * l1.vx;
  const y = l1.y0 + t * l1.vy;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

/**
 * Reconstructs a clean convex quadrilateral from a contour whose curved edges or minor
 * shadows caused `approxPolyDP` to yield >4 vertices. Uses `convexHull` + dominant-side
 * `cv.fitLine` intersections, then safely expands edges outward slightly if the contour
 * bows past a straight side (preventing clipping of handwritten margins).
 */
function fitQuadFromHullContour(
  cv: any,
  hullPoints: readonly Point2D[],
  w: number,
  h: number,
): Quad | null {
  if (hullPoints.length < 4) return null;
  let cx = 0;
  let cy = 0;
  for (const p of hullPoints) {
    cx += p.x;
    cy += p.y;
  }
  cx /= hullPoints.length;
  cy /= hullPoints.length;

  // Assign each hull segment midpoint to one of 4 cardinal edge buckets relative to rotated rect axes
  // by finding the 4 extreme corners of the convex hull: min/max (x+y) and min/max (x-y).
  let tl = hullPoints[0]!;
  let br = hullPoints[0]!;
  let tr = hullPoints[0]!;
  let bl = hullPoints[0]!;
  for (const p of hullPoints) {
    if (p.x + p.y < tl.x + tl.y) tl = p;
    if (p.x + p.y > br.x + br.y) br = p;
    if (p.x - p.y > tr.x - tr.y) tr = p;
    if (p.x - p.y < bl.x - bl.y) bl = p;
  }
  const seed: Quad = [tl, tr, br, bl];
  if (!isConvexQuad(seed)) return null;

  // Group hull points belonging to each of the 4 sides (within 15%..85% along side, or close to side)
  // and refine each edge with cv.fitLine (HUBER robust M-estimator ignores rounded corners!).
  const sideBuckets: Point2D[][] = [[], [], [], []];
  for (const p of hullPoints) {
    let bestSide = 0;
    let bestDist = Infinity;
    for (let s = 0; s < 4; s++) {
      const a = seed[s]!;
      const b = seed[(s + 1) % 4]!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      if (len < 1e-3) continue;
      const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (len * len);
      if (t < -0.05 || t > 1.05) continue;
      const dist = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
      if (dist < bestDist) {
        bestDist = dist;
        bestSide = s;
      }
    }
    sideBuckets[bestSide]!.push(p);
  }

  const lines: Array<{ vx: number; vy: number; x0: number; y0: number }> = [];
  for (let s = 0; s < 4; s++) {
    const a = seed[s]!;
    const b = seed[(s + 1) % 4]!;
    const pts = sideBuckets[s]!;
    if (pts.length >= 3) {
      const flat: number[] = [];
      for (const p of pts) {
        flat.push(p.x, p.y);
      }
      const ptsMat = cv.matFromArray(pts.length, 1, cv.CV_32FC2, flat);
      const lineOut = new cv.Mat();
      try {
        cv.fitLine(ptsMat, lineOut, cv.DIST_HUBER, 0, 0.01, 0.01);
        const vx = lineOut.data32F[0]!;
        const vy = lineOut.data32F[1]!;
        const x0 = lineOut.data32F[2]!;
        const y0 = lineOut.data32F[3]!;
        lines.push({ vx, vy, x0, y0 });
      } finally {
        ptsMat.delete();
        lineOut.delete();
      }
    } else {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      lines.push({ vx: dx / len, vy: dy / len, x0: a.x, y0: a.y });
    }
  }

  const pTL = intersectLines(lines[3]!, lines[0]!);
  const pTR = intersectLines(lines[0]!, lines[1]!);
  const pBR = intersectLines(lines[1]!, lines[2]!);
  const pBL = intersectLines(lines[2]!, lines[3]!);
  if (!pTL || !pTR || !pBR || !pBL) return seed;

  const fitted: Quad = orderQuadCorners([pTL, pTR, pBR, pBL]);
  if (!isConvexQuad(fitted)) return seed;

  // Reject runaway intersections far outside frame.
  const pad = Math.max(w, h) * 0.08;
  for (const p of fitted) {
    if (p.x < -pad || p.x > w - 1 + pad || p.y < -pad || p.y > h - 1 + pad) {
      return seed;
    }
  }
  const clamped: Quad = fitted.map((p) => ({
    x: Math.max(0, Math.min(w - 1, p.x)),
    y: Math.max(0, Math.min(h - 1, p.y)),
  })) as Quad;
  return isConvexQuad(clamped) ? clamped : seed;
}

/**
 * Detects thin solid near-white border / scanner-app footer bars along the top and bottom
 * of an image (e.g., "Scanned with ..." strips) so they can be masked OUT during contour
 * detection without blindly cropping the document itself.
 */
function detectScannerBorderMask(
  rgba: Uint8ClampedArray,
  w: number,
  h: number,
): { top: number; bottom: number } {
  const rowWhiteFraction = (y: number): number => {
    let white = 0;
    let total = 0;
    const step = Math.max(1, Math.floor(w / 120));
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const r = rgba[i]!;
      const g = rgba[i + 1]!;
      const b = rgba[i + 2]!;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const c = Math.max(r, g, b) - Math.min(r, g, b);
      if (l >= 232 && c <= 22) white++;
      total++;
    }
    return total > 0 ? white / total : 0;
  };
  // Scanner-app header/footer bars are near-white strips containing a thin text/logo line
  // (row white fraction ~0.65..1.00) followed abruptly by the dark/textured photograph (<0.35).
  const isBorderStripRow = (y: number): boolean => rowWhiteFraction(y) >= 0.65;

  const maxTop = Math.floor(h * 0.08);
  const maxBot = Math.floor(h * 0.12);
  let top = 0;
  while (top < maxTop && isBorderStripRow(top)) top++;
  let bottom = 0;
  while (bottom < maxBot && isBorderStripRow(h - 1 - bottom)) bottom++;

  // Confirm the strip ends at a real non-white photograph/background boundary,
  // NOT blank white margins of an already-clean full-frame white document.
  if (top >= 3 && top < maxTop) {
    const insideWhite = Math.max(
      rowWhiteFraction(Math.min(h - 1, top + 2)),
      rowWhiteFraction(Math.min(h - 1, top + 4)),
    );
    if (insideWhite >= 0.45) top = 0;
  } else {
    top = 0;
  }
  if (bottom >= 3 && bottom < maxBot) {
    const insideWhite = Math.max(
      rowWhiteFraction(Math.max(0, h - 3 - bottom)),
      rowWhiteFraction(Math.max(0, h - 5 - bottom)),
    );
    if (insideWhite >= 0.45) bottom = 0;
  } else {
    bottom = 0;
  }
  return { top, bottom };
}

/**
 * Gently expands straight quad edges outward if the raw hull contour bows outward
 * (curved notebook pages), capped conservatively so surrounding desk or glossy lamination
 * pouches aren't pulled in.
 */
function expandQuadToPreserveCurvedEdges(
  quad: Quad,
  hullPoints: readonly Point2D[],
  w: number,
  h: number,
  isCrispQuad = false,
): Quad {
  if (hullPoints.length < 4) return quad;
  let cx = 0;
  let cy = 0;
  for (const p of quad) {
    cx += p.x;
    cy += p.y;
  }
  cx /= 4;
  cy /= 4;

  // Use a tighter cap on already-rectangular 4-vertex quads (e.g. laminated ID cards)
  // so translucent rounded pouch glare doesn't inflate the corners into surrounding fabric.
  const maxPush = Math.round(Math.min(w, h) * (isCrispQuad ? 0.012 : 0.035));
  const edgeShift = [0, 0, 0, 0];
  const normals: Array<{ nx: number; ny: number }> = [];

  for (let s = 0; s < 4; s++) {
    const a = quad[s]!;
    const b = quad[(s + 1) % 4]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len;
    let ny = dx / len;
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    if (nx * (mx - cx) + ny * (my - cy) < 0) {
      nx = -nx;
      ny = -ny;
    }
    normals.push({ nx, ny });

    let overhang = 0;
    for (const p of hullPoints) {
      const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (len * len);
      if (t < 0.08 || t > 0.92) continue;
      const distOut = (p.x - a.x) * nx + (p.y - a.y) * ny;
      if (distOut > overhang && distOut <= maxPush) {
        overhang = distOut;
      }
    }
    edgeShift[s] = overhang > 1 ? Math.min(maxPush, overhang + 2) : 0;
  }

  // Push each corner along its two adjacent side normals.
  const out: Quad = [
    { x: quad[0].x, y: quad[0].y },
    { x: quad[1].x, y: quad[1].y },
    { x: quad[2].x, y: quad[2].y },
    { x: quad[3].x, y: quad[3].y },
  ];
  for (let i = 0; i < 4; i++) {
    const prevSide = (i + 3) % 4;
    const nextSide = i;
    const p = out[i]!;
    const shiftX = normals[prevSide]!.nx * edgeShift[prevSide]! + normals[nextSide]!.nx * edgeShift[nextSide]!;
    const shiftY = normals[prevSide]!.ny * edgeShift[prevSide]! + normals[nextSide]!.ny * edgeShift[nextSide]!;
    p.x = Math.max(0, Math.min(w - 1, p.x + shiftX));
    p.y = Math.max(0, Math.min(h - 1, p.y + shiftY));
  }
  return isConvexQuad(out) ? out : quad;
}

function readMatPoints(mat: any): Point2D[] {
  const pts: Point2D[] = [];
  for (let r = 0; r < mat.rows; r++) {
    pts.push({ x: mat.data32S[r * 2]!, y: mat.data32S[r * 2 + 1]! });
  }
  return pts;
}

function extractCandidatesFromBinary(
  cv: any,
  binaryMat: any,
  pass: CandidateMetrics['pass'],
  proxyRgba: Uint8ClampedArray,
  grayData: Uint8Array,
  w: number,
  h: number,
  out: CandidateMetrics[],
  opts?: { allowHullLineFit?: boolean; excludeBands?: { top: number; bottom: number } },
): void {
  const frameArea = w * h;
  const allowHullLineFit = opts?.allowHullLineFit ?? false;
  withMatScope((scope) => {
    const contours = scope.track(new cv.MatVector());
    const hierarchy = scope.track(new cv.Mat());
    cv.findContours(binaryMat, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    // Sort top 12 largest contours so we evaluate multi-doc + outer-border candidates.
    const ranked: Array<{ idx: number; area: number }> = [];
    for (let i = 0; i < contours.size(); i++) {
      const c = contours.get(i);
      const area = cv.contourArea(c);
      c.delete();
      if (area >= frameArea * 0.06) {
        ranked.push({ idx: i, area });
      }
    }
    ranked.sort((a, b) => b.area - a.area);
    const top = ranked.slice(0, 12);

    for (const item of top) {
      const c = contours.get(item.idx);
      try {
        const peri = cv.arcLength(c, true);
        if (peri < 20) continue;

        let matchedQuad: Quad | null = null;
        let hullPts: Point2D[] | null = null;

        // First try direct convex 4-vertex polygon approximation.
        for (const epsFactor of [0.02, 0.03, 0.04, 0.05]) {
          const approx = new cv.Mat();
          try {
            cv.approxPolyDP(c, approx, epsFactor * peri, true);
            if (approx.rows === 4 && cv.isContourConvex(approx)) {
              const pts = readMatPoints(approx);
              const ordered = orderQuadCorners(pts);
              if (isConvexQuad(ordered)) {
                matchedQuad = ordered;
                break;
              }
            }
          } finally {
            approx.delete();
          }
        }

        // For curved or slightly shadowed/bumpy pages, use convexHull + fitLine 4-side reconstruction.
        if (!matchedQuad && allowHullLineFit) {
          const hull = new cv.Mat();
          try {
            cv.convexHull(c, hull);
            const rawHull = readMatPoints(hull);
            const hullArea = polygonArea(rawHull);
            const solidity = hullArea > 0 ? item.area / hullArea : 0;
            // Require high solidity (>= 0.80) so we don't turn L-shapes/people/desks into quads.
            if (solidity >= 0.80 && rawHull.length >= 4) {
              hullPts = rawHull;
              const fitted = fitQuadFromHullContour(cv, rawHull, w, h);
              if (fitted) {
                matchedQuad = expandQuadToPreserveCurvedEdges(fitted, rawHull, w, h);
              }
            }
          } finally {
            hull.delete();
          }
        } else if (matchedQuad && allowHullLineFit) {
          const hull = new cv.Mat();
          try {
            cv.convexHull(c, hull);
            hullPts = readMatPoints(hull);
            matchedQuad = expandQuadToPreserveCurvedEdges(matchedQuad, hullPts, w, h, true);
          } finally {
            hull.delete();
          }
        }

        if (!matchedQuad) continue;

        const quadArea = polygonArea(matchedQuad);
        const areaRatio = quadArea / frameArea;
        if (areaRatio < 0.06) continue;

        const interiorAnglesDeg = computeInteriorAngles(matchedQuad);
        const minAngleDeg = Math.min(...interiorAnglesDeg);
        const maxAngleDeg = Math.max(...interiorAnglesDeg);
        const oppositeSideRatio = computeOppositeSideRatio(matchedQuad);
        const touches = countBoundaryTouches(
          matchedQuad,
          w,
          h,
          Math.max(4, Math.round(Math.min(w, h) * 0.015)),
        );
        const support = measureBoundarySupport(
          matchedQuad,
          proxyRgba,
          grayData,
          w,
          h,
          opts?.excludeBands,
        );

        const heuristicScore = computeCandidateHeuristicScore({
          areaRatio,
          minAngleDeg,
          maxAngleDeg,
          oppositeSideRatio,
          edgeGradientScore: support.edgeGradientScore,
          contrastScore: support.contrastScore,
          pass,
        });

        out.push({
          quad: matchedQuad,
          pass,
          area: quadArea,
          areaRatio: Number(areaRatio.toFixed(4)),
          interiorAnglesDeg,
          minAngleDeg: Number(minAngleDeg.toFixed(2)),
          maxAngleDeg: Number(maxAngleDeg.toFixed(2)),
          oppositeSideRatio: Number(oppositeSideRatio.toFixed(4)),
          edgeTouchCount: touches.cornersTouching,
          edgesTouching: touches.edgesTouching,
          edgeGradientScore: support.edgeGradientScore,
          contrastScore: support.contrastScore,
          outerRingLumaDelta: support.outerRingLumaDelta,
          outerRingChromaDelta: support.outerRingChromaDelta,
          outsideSamePaperRatio: support.outsideSamePaperRatio,
          outsideContentEdgeDensity: support.outsideContentEdgeDensity,
          heuristicScore,
        });
      } finally {
        c.delete();
      }
    }
  });
}

/**
 * Low-resolution GrabCut pass (runs ONLY when Passes A–C fail to produce a clean interior quad).
 * Uses a fast 240 px downscaled image and 3 iterations so worst-case CPU stays modest.
 */
function extractGrabCutCandidates(
  cv: any,
  proxyRgba: Uint8ClampedArray,
  grayData: Uint8Array,
  w: number,
  h: number,
  out: CandidateMetrics[],
): void {
  const maxGcEdge = 240;
  const scale = Math.min(1, maxGcEdge / Math.max(w, h));
  const gw = Math.max(32, Math.round(w * scale));
  const gh = Math.max(32, Math.round(h * scale));

  withMatScope((scope) => {
    const srcRgba = scope.track(cv.matFromArray(h, w, cv.CV_8UC4, proxyRgba));
    const smallRgba = scope.track(new cv.Mat());
    cv.resize(srcRgba, smallRgba, new cv.Size(gw, gh), 0, 0, cv.INTER_AREA);
    const smallRgb = scope.track(new cv.Mat());
    cv.cvtColor(smallRgba, smallRgb, cv.COLOR_RGBA2RGB);

    const gcMask = scope.track(new cv.Mat(gh, gw, cv.CV_8UC1, new cv.Scalar(0)));
    const bgdModel = scope.track(new cv.Mat());
    const fgdModel = scope.track(new cv.Mat());
    const padX = Math.max(2, Math.round(gw * 0.04));
    const padY = Math.max(2, Math.round(gh * 0.04));
    const rect = new cv.Rect(padX, padY, Math.max(8, gw - padX * 2), Math.max(8, gh - padY * 2));

    cv.grabCut(smallRgb, gcMask, rect, bgdModel, fgdModel, 3, cv.GC_INIT_WITH_RECT);

    // Foreground pixels are GC_FGD (1) or GC_PR_FGD (3).
    const binSmall = new Uint8Array(gw * gh);
    const maskData = gcMask.data as Uint8Array;
    for (let i = 0; i < binSmall.length; i++) {
      binSmall[i] = maskData[i] === 1 || maskData[i] === 3 ? 255 : 0;
    }
    const binSmallMat = scope.track(cv.matFromArray(gh, gw, cv.CV_8UC1, binSmall));
    const openK = scope.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)));
    const cleanSmall = scope.track(new cv.Mat());
    cv.morphologyEx(binSmallMat, cleanSmall, cv.MORPH_OPEN, openK);
    cv.morphologyEx(cleanSmall, cleanSmall, cv.MORPH_CLOSE, openK);

    const binFull = scope.track(new cv.Mat());
    cv.resize(cleanSmall, binFull, new cv.Size(w, h), 0, 0, cv.INTER_NEAREST);
    extractCandidatesFromBinary(cv, binFull, 'grabcut', proxyRgba, grayData, w, h, out, {
      allowHullLineFit: true,
    });
  });
}

function insetQuadInward(q: Quad, insetPx: number): Quad {
  if (insetPx <= 0) return q;
  let cx = 0;
  let cy = 0;
  for (const p of q) {
    cx += p.x;
    cy += p.y;
  }
  cx /= 4;
  cy /= 4;
  const move = (p: Point2D): Point2D => {
    const dx = cx - p.x;
    const dy = cy - p.y;
    const d = Math.hypot(dx, dy);
    if (d <= insetPx + 1) return p;
    return { x: p.x + (dx / d) * insetPx, y: p.y + (dy / d) * insetPx };
  };
  return [move(q[0]), move(q[1]), move(q[2]), move(q[3])];
}

/**
 * Executes automatic document boundary detection (dual-pass) on the detection proxy
 * and optional perspective correction on the working-resolution image.
 *
 * No image enhancement filters (CLAHE/shadow removal/sharpening) are applied in M3.
 * Default inward crop (`insetPx`) is strictly `0`.
 */
export function detectAndWarpDocument(
  cv: any,
  proxy: { width: number; height: number; rgba: Uint8ClampedArray },
  working: { width: number; height: number; rgba: Uint8ClampedArray },
  options?: DetectAndWarpOptions,
): DetectAndWarpResult {
  const tStart = performance.now();
  const confidenceThreshold = options?.confidenceThreshold ?? 0.65;
  const workingMaxEdge = options?.workingMaxEdge ?? 2480;
  const insetPx = options?.insetPx ?? 0;
  const applyWarp = options?.applyWarp ?? true;

  const passesExecuted: CandidateMetrics['pass'][] = [];
  const rawCandidates: CandidateMetrics[] = [];
  let sharpnessVariance = 0;
  let detectMs = 0;
  let warpMs = 0;
  let leakedHandles = 0;

  let selection: BoundarySelectionResult;
  let workingQuad: Quad | null = null;
  let warped: DetectAndWarpResult['warped'] = null;

  const tDetect = performance.now();
  const detectScope = createMatScope();
  try {
    const srcProxy = detectScope.track(cv.matFromArray(proxy.height, proxy.width, cv.CV_8UC4, proxy.rgba));
    const gray = detectScope.track(new cv.Mat());
    cv.cvtColor(srcProxy, gray, cv.COLOR_RGBA2GRAY);

    // Sharpness check (Laplacian variance) for blank / severely blurry rejection.
    const lap = detectScope.track(new cv.Mat());
    cv.Laplacian(gray, lap, cv.CV_64F);
    const lapMean = detectScope.track(new cv.Mat());
    const lapStd = detectScope.track(new cv.Mat());
    cv.meanStdDev(lap, lapMean, lapStd);
    const stdVal = lapStd.data64F[0] ?? 0;
    sharpnessVariance = Number((stdVal * stdVal).toFixed(2));

    const grayData = new Uint8Array(gray.data);
    const blurred = detectScope.track(new cv.Mat());
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);

    const median = computeMedianGray(grayData);
    const closeKernel = detectScope.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(5, 5)));
    const dilateKernel = detectScope.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    // Detect thin pure-white scanner-app header/footer bars (e.g. "Scanned with ...") ONCE
    // and exclude them consistently across Canny, Otsu, and exterior paper continuity checks.
    const borderBars = detectScannerBorderMask(proxy.rgba, proxy.width, proxy.height);
    const maskBorderBands = (mat: any) => {
      if (borderBars.top <= 0 && borderBars.bottom <= 0) return;
      const d = mat.data as Uint8Array;
      if (borderBars.top > 0) d.fill(0, 0, Math.min(d.length, borderBars.top * proxy.width));
      if (borderBars.bottom > 0) {
        const start = Math.max(0, (proxy.height - borderBars.bottom) * proxy.width);
        d.fill(0, start, d.length);
      }
    };

    // --- Pass A1: Primary adaptive Canny ---
    passesExecuted.push('canny-normal');
    const edgesNormal = detectScope.track(new cv.Mat());
    const low1 = Math.max(15, Math.min(100, Math.round(median * 0.55)));
    const high1 = Math.max(low1 + 35, Math.min(220, Math.round(median * 1.35)));
    cv.Canny(blurred, edgesNormal, low1, high1);
    maskBorderBands(edgesNormal);
    const closedNormal = detectScope.track(new cv.Mat());
    cv.morphologyEx(edgesNormal, closedNormal, cv.MORPH_CLOSE, closeKernel);
    cv.dilate(closedNormal, closedNormal, dilateKernel);
    extractCandidatesFromBinary(cv, closedNormal, 'canny-normal', proxy.rgba, grayData, proxy.width, proxy.height, rawCandidates, {
      excludeBands: borderBars,
    });

    // --- Pass A2: Tighter Canny (helps subtle white-on-light & soft edges) ---
    const strongCandidate = rawCandidates.some((c) => c.heuristicScore >= confidenceThreshold + 0.12 && c.areaRatio >= 0.25);
    if (!strongCandidate) {
      passesExecuted.push('canny-tight');
      const edgesTight = detectScope.track(new cv.Mat());
      cv.Canny(blurred, edgesTight, 12, 42);
      maskBorderBands(edgesTight);
      const closedTight = detectScope.track(new cv.Mat());
      cv.morphologyEx(edgesTight, closedTight, cv.MORPH_CLOSE, closeKernel);
      cv.dilate(closedTight, closedTight, dilateKernel);
      extractCandidatesFromBinary(cv, closedTight, 'canny-tight', proxy.rgba, grayData, proxy.width, proxy.height, rawCandidates, {
        excludeBands: borderBars,
      });
    }

    // --- Pass B1: Color-distance segmentation from border median (handles patterned/colored desks & shadows) ---
    // Always run Pass B unless Pass A1 (`canny-normal`) already found a clean, non-edge-leaked quad.
    // On curved/textured scenes (e.g., notebooks on mesh desks), `canny-tight` may leak into the
    // image border while Otsu cleanly isolates the paper sheet.
    const stillNeedsPassB =
      rawCandidates.length === 0 ||
      !rawCandidates.some(
        (c) =>
          c.pass === 'canny-normal' &&
          c.heuristicScore >= confidenceThreshold &&
          c.contrastScore >= 0.35 &&
          c.edgesTouching === 0,
      );
    if (stillNeedsPassB) {
      passesExecuted.push('chroma');
      const bg = sampleBorderRgb(proxy.rgba, proxy.width, proxy.height);
      const mask = new Uint8Array(proxy.width * proxy.height);
      for (let i = 0; i < proxy.width * proxy.height; i++) {
        const idx = i * 4;
        const dr = proxy.rgba[idx]! - bg[0];
        const dg = proxy.rgba[idx + 1]! - bg[1];
        const db = proxy.rgba[idx + 2]! - bg[2];
        const dist = Math.sqrt(dr * dr + dg * dg + db * db);
        mask[i] = dist > 26 ? 255 : 0;
      }
      const chromaMat = detectScope.track(cv.matFromArray(proxy.height, proxy.width, cv.CV_8UC1, mask));
      const openKernel = detectScope.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(7, 7)));
      const cleaned = detectScope.track(new cv.Mat());
      cv.morphologyEx(chromaMat, cleaned, cv.MORPH_OPEN, openKernel);
      cv.morphologyEx(cleaned, cleaned, cv.MORPH_CLOSE, openKernel);
      maskBorderBands(cleaned);
      extractCandidatesFromBinary(cv, cleaned, 'chroma', proxy.rgba, grayData, proxy.width, proxy.height, rawCandidates, {
        allowHullLineFit: true,
        excludeBands: borderBars,
      });

      // --- Pass B2: Otsu luminance thresholding (handles grayscale/shadowed scenes & laminated IDs) ---
      passesExecuted.push('otsu');
      const otsu = detectScope.track(new cv.Mat());
      cv.threshold(blurred, otsu, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
      maskBorderBands(otsu);
      const otsuClean = detectScope.track(new cv.Mat());
      cv.morphologyEx(otsu, otsuClean, cv.MORPH_OPEN, openKernel);
      cv.morphologyEx(otsuClean, otsuClean, cv.MORPH_CLOSE, openKernel);
      extractCandidatesFromBinary(cv, otsuClean, 'otsu', proxy.rgba, grayData, proxy.width, proxy.height, rawCandidates, {
        allowHullLineFit: true,
        excludeBands: borderBars,
      });

      // --- Pass C: Texture-resistant median/bilateral smoothing + Otsu (suppresses mesh desks, wood grain, cloth) ---
      const hasStrongCleanInterior = rawCandidates.some(
        (c) =>
          c.heuristicScore >= confidenceThreshold + 0.08 &&
          c.edgesTouching === 0 &&
          c.contrastScore >= 0.45 &&
          c.edgeGradientScore >= 0.45,
      );
      if (sharpnessVariance >= 12 && !hasStrongCleanInterior) {
        passesExecuted.push('texture-otsu');
        const med = detectScope.track(new cv.Mat());
        cv.medianBlur(gray, med, 7);
        const bilat = detectScope.track(new cv.Mat());
        cv.bilateralFilter(med, bilat, 9, 60, 60);
        const texOtsu = detectScope.track(new cv.Mat());
        cv.threshold(bilat, texOtsu, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU);
        maskBorderBands(texOtsu);
        const texOpenK = detectScope.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(9, 9)));
        const texClean = detectScope.track(new cv.Mat());
        cv.morphologyEx(texOtsu, texClean, cv.MORPH_OPEN, texOpenK);
        cv.morphologyEx(texClean, texClean, cv.MORPH_CLOSE, texOpenK);
        extractCandidatesFromBinary(cv, texClean, 'texture-otsu', proxy.rgba, grayData, proxy.width, proxy.height, rawCandidates, {
          allowHullLineFit: true,
          excludeBands: borderBars,
        });
      }

      // --- Pass D: Low-res GrabCut fallback (only when Passes A–C lack a confident interior candidate) ---
      const hasAnyConfidentInterior = rawCandidates.some(
        (c) =>
          c.heuristicScore >= confidenceThreshold &&
          c.edgesTouching === 0 &&
          c.contrastScore >= 0.35 &&
          c.edgeGradientScore >= 0.30,
      );
      if (sharpnessVariance >= 12 && !hasAnyConfidentInterior) {
        passesExecuted.push('grabcut');
        try {
          extractGrabCutCandidates(cv, proxy.rgba, grayData, proxy.width, proxy.height, rawCandidates);
        } catch {
          // GrabCut can fail on degenerate single-color images; ignore safely and let selection fall back.
        }
      }
    }
  } finally {
    detectScope.releaseAll();
  }
  leakedHandles = detectScope.count;
  detectMs = Number((performance.now() - tDetect).toFixed(2));

  selection = selectBestBoundaryCandidate(rawCandidates, {
    width: proxy.width,
    height: proxy.height,
    sharpnessVariance,
    confidenceThreshold,
  });

  if (selection.selectedQuad) {
    workingQuad = mapQuadFromProxyToWorking(
      selection.selectedQuad,
      proxy.width,
      proxy.height,
      working.width,
      working.height,
    );
  }

  if (selection.outcome === 'warped' && workingQuad && applyWarp) {
    const tWarp = performance.now();
    const effectiveQuad = insetPx > 0 ? insetQuadInward(workingQuad, insetPx) : workingQuad;
    const outSize = computePerspectiveOutputSize(effectiveQuad, workingMaxEdge);

    withMatScope((scope) => {
      const srcWorking = scope.track(cv.matFromArray(working.height, working.width, cv.CV_8UC4, working.rgba));
      const srcTri = scope.track(
        cv.matFromArray(4, 1, cv.CV_32FC2, [
          effectiveQuad[0].x, effectiveQuad[0].y,
          effectiveQuad[1].x, effectiveQuad[1].y,
          effectiveQuad[2].x, effectiveQuad[2].y,
          effectiveQuad[3].x, effectiveQuad[3].y,
        ]),
      );
      const dstTri = scope.track(
        cv.matFromArray(4, 1, cv.CV_32FC2, [
          0, 0,
          outSize.width - 1, 0,
          outSize.width - 1, outSize.height - 1,
          0, outSize.height - 1,
        ]),
      );
      const transform = scope.track(cv.getPerspectiveTransform(srcTri, dstTri));
      const dst = scope.track(new cv.Mat());
      cv.warpPerspective(
        srcWorking,
        dst,
        transform,
        new cv.Size(outSize.width, outSize.height),
        cv.INTER_CUBIC,
        cv.BORDER_REPLICATE,
      );

      warped = {
        width: dst.cols,
        height: dst.rows,
        rgba: new Uint8ClampedArray(dst.data),
      };
    });
    warpMs = Number((performance.now() - tWarp).toFixed(2));
  }

  return {
    outcome: selection.outcome,
    selection,
    workingQuad,
    warped,
    timingsMs: {
      detect: detectMs,
      warp: warpMs,
      total: Number((performance.now() - tStart).toFixed(2)),
    },
    diagnostics: {
      sharpnessVariance,
      rawCandidatesCount: rawCandidates.length,
      passesExecuted,
      leakedHandles,
    },
  };
}
