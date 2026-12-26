import type { NormalizedPoint, SmartToolsWarning } from './types.js';

export interface Point2D {
  x: number;
  y: number;
}

/**
 * Four ordered corners of a document quadrilateral: [TL, TR, BR, BL].
 */
export type Quad = [Point2D, Point2D, Point2D, Point2D];

export type BoundaryOutcome =
  | 'warped'
  | 'no_crop_full_frame'
  | 'no_crop_aligned'
  | 'fallback_original';

export type DetectionPass =
  | 'canny-normal'
  | 'canny-tight'
  | 'chroma'
  | 'otsu'
  | 'texture-otsu'
  | 'grabcut';

export interface CandidateMetrics {
  quad: Quad;
  pass: DetectionPass;
  area: number;
  areaRatio: number;
  interiorAnglesDeg: [number, number, number, number];
  minAngleDeg: number;
  maxAngleDeg: number;
  oppositeSideRatio: number;
  edgeTouchCount: number;
  edgesTouching: number;
  edgeGradientScore: number;   // 0..1 heuristic
  contrastScore: number;       // 0..1 heuristic (interior vs exterior)
  outerRingLumaDelta: number;  // 0..255 absolute mean luma delta across boundary
  outerRingChromaDelta: number;// 0..255 color distance across boundary
  /** Fraction of exterior pixels (outside candidate) sharing paper-like brightness/tone with interior (0..1). */
  outsideSamePaperRatio?: number;
  /** Fraction of exterior pixels (outside candidate) containing printed ink/edge content (0..1). */
  outsideContentEdgeDensity?: number;
  /** Uncalibrated heuristic score (0..1), NOT a statistical probability. */
  heuristicScore: number;
}

export interface BoundarySelectionContext {
  width: number;
  height: number;
  sharpnessVariance: number;
  confidenceThreshold: number;
  /** Minimum area ratio to consider a contour a plausible document. Default: 0.12. */
  minAreaRatio?: number;
  /** Full-frame area threshold above which cropping is unnecessary. Default: 0.92. */
  fullFrameAreaRatio?: number;
}

export interface BoundarySelectionResult {
  outcome: BoundaryOutcome;
  /** Selected ordered quad in proxy pixel space, or null on fallback. */
  selectedQuad: Quad | null;
  /** Normalized 0..1 ordered quad, or null on fallback. */
  normalizedQuad: NormalizedPoint[] | null;
  /** Uncalibrated heuristic score (0..1), NOT a statistical probability. */
  heuristicConfidence: number;
  areaRatio: number;
  cornerAngleValid: boolean;
  contrastScore: number;
  candidateCount: number;
  selectedPass: CandidateMetrics['pass'] | null;
  warnings: SmartToolsWarning[];
}

export function distance(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function polygonArea(points: readonly Point2D[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function cross(o: Point2D, a: Point2D, b: Point2D): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function segmentsIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function isSelfIntersectingQuad(q: Quad): boolean {
  return segmentsIntersect(q[0], q[1], q[2], q[3]) || segmentsIntersect(q[1], q[2], q[3], q[0]);
}

export function isConvexQuad(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const o = q[i]!;
    const a = q[(i + 1) % 4]!;
    const b = q[(i + 2) % 4]!;
    const c = cross(o, a, b);
    if (Math.abs(c) < 1e-6) return false;
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return !isSelfIntersectingQuad(q);
}

/**
 * Orders 4 quadrilateral corners into canonical clockwise order: [TL, TR, BR, BL].
 * Uses centroid polar angle sorting first (handles 45°-rotated diamonds cleanly),
 * then rotates the ring so TL (minimum x+y) is at index 0.
 */
export function orderQuadCorners(points: readonly Point2D[]): Quad {
  if (points.length !== 4) {
    throw new Error(`Expected exactly 4 points to order quad corners, got ${points.length}.`);
  }

  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= 4;
  cy /= 4;

  // Sort clockwise in image coords (y increases downward): atan2 gives -PI..PI.
  const sorted = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );

  // Rotate so top-left (smallest x + y) is index 0.
  let tlIndex = 0;
  let minSum = Infinity;
  for (let i = 0; i < 4; i++) {
    const s = sorted[i]!.x + sorted[i]!.y;
    if (s < minSum) {
      minSum = s;
      tlIndex = i;
    }
  }

  return [
    { x: sorted[tlIndex]!.x, y: sorted[tlIndex]!.y },
    { x: sorted[(tlIndex + 1) % 4]!.x, y: sorted[(tlIndex + 1) % 4]!.y },
    { x: sorted[(tlIndex + 2) % 4]!.x, y: sorted[(tlIndex + 2) % 4]!.y },
    { x: sorted[(tlIndex + 3) % 4]!.x, y: sorted[(tlIndex + 3) % 4]!.y },
  ];
}

export function computeInteriorAngles(q: Quad): [number, number, number, number] {
  const angles: number[] = [];
  for (let i = 0; i < 4; i++) {
    const prev = q[(i + 3) % 4]!;
    const curr = q[i]!;
    const next = q[(i + 1) % 4]!;
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const mag = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
    if (mag < 1e-6) {
      angles.push(0);
    } else {
      const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / mag));
      angles.push((Math.acos(cos) * 180) / Math.PI);
    }
  }
  return [angles[0]!, angles[1]!, angles[2]!, angles[3]!];
}

export function computeOppositeSideRatio(q: Quad): number {
  const top = distance(q[0], q[1]);
  const right = distance(q[1], q[2]);
  const bottom = distance(q[2], q[3]);
  const left = distance(q[3], q[0]);
  const horizRatio = Math.max(top, bottom) > 1e-6 ? Math.min(top, bottom) / Math.max(top, bottom) : 0;
  const vertRatio = Math.max(left, right) > 1e-6 ? Math.min(left, right) / Math.max(left, right) : 0;
  return Math.min(horizRatio, vertRatio);
}

export function countBoundaryTouches(
  q: Quad,
  width: number,
  height: number,
  marginPx = 4,
): { cornersTouching: number; edgesTouching: number } {
  let cornersTouching = 0;
  for (const p of q) {
    if (p.x <= marginPx || p.y <= marginPx || p.x >= width - 1 - marginPx || p.y >= height - 1 - marginPx) {
      cornersTouching++;
    }
  }
  let edgesTouching = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!;
    const b = q[(i + 1) % 4]!;
    const nearLeft = a.x <= marginPx && b.x <= marginPx;
    const nearRight = a.x >= width - 1 - marginPx && b.x >= width - 1 - marginPx;
    const nearTop = a.y <= marginPx && b.y <= marginPx;
    const nearBottom = a.y >= height - 1 - marginPx && b.y >= height - 1 - marginPx;
    if (nearLeft || nearRight || nearTop || nearBottom) {
      edgesTouching++;
    }
  }
  return { cornersTouching, edgesTouching };
}

export function isPointInsidePolygon(pt: Point2D, poly: readonly Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const pi = poly[i]!;
    const pj = poly[j]!;
    const intersect =
      pi.y > pt.y !== pj.y > pt.y &&
      pt.x < ((pj.x - pi.x) * (pt.y - pi.y)) / (pj.y - pi.y + 1e-9) + pi.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function isQuadMostlyContainedIn(inner: Quad, outer: Quad): boolean {
  let contained = 0;
  for (const p of inner) {
    if (isPointInsidePolygon(p, outer)) contained++;
  }
  return contained >= 4 && polygonArea(outer) > polygonArea(inner) * 1.06;
}

export function quadBoundingBox(q: Quad): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of q) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Fast axis-aligned bounding-box IoU for candidate deduplication and accuracy evaluation.
 */
export function computeQuadBboxIoU(a: Quad, b: Quad): number {
  const ba = quadBoundingBox(a);
  const bb = quadBoundingBox(b);
  const ix1 = Math.max(ba.minX, bb.minX);
  const iy1 = Math.max(ba.minY, bb.minY);
  const ix2 = Math.min(ba.maxX, bb.maxX);
  const iy2 = Math.min(ba.maxY, bb.maxY);
  if (ix2 <= ix1 || iy2 <= iy1) return 0;
  const inter = (ix2 - ix1) * (iy2 - iy1);
  const areaA = (ba.maxX - ba.minX) * (ba.maxY - ba.minY);
  const areaB = (bb.maxX - bb.minX) * (bb.maxY - bb.minY);
  const union = areaA + areaB - inter;
  return union > 0 ? inter / union : 0;
}

/**
 * Exact corner-to-corner RMSE between two ordered quads (in pixels).
 */
export function computeQuadCornerRmse(detected: Quad, expected: Quad): number {
  let sumSq = 0;
  for (let i = 0; i < 4; i++) {
    const dx = detected[i]!.x - expected[i]!.x;
    const dy = detected[i]!.y - expected[i]!.y;
    sumSq += dx * dx + dy * dy;
  }
  return Math.sqrt(sumSq / 4);
}

/**
 * Maps a quad from proxy pixel coordinates to working-resolution pixel coordinates.
 * Clamps safely within `[0, workingWidth - 1]` × `[0, workingHeight - 1]`.
 */
export function mapQuadFromProxyToWorking(
  proxyQuad: Quad,
  proxyWidth: number,
  proxyHeight: number,
  workingWidth: number,
  workingHeight: number,
): Quad {
  const sx = proxyWidth > 0 ? workingWidth / proxyWidth : 1;
  const sy = proxyHeight > 0 ? workingHeight / proxyHeight : 1;
  const mapPoint = (p: Point2D): Point2D => ({
    x: Math.max(0, Math.min(workingWidth - 1, p.x * sx)),
    y: Math.max(0, Math.min(workingHeight - 1, p.y * sy)),
  });
  return [
    mapPoint(proxyQuad[0]),
    mapPoint(proxyQuad[1]),
    mapPoint(proxyQuad[2]),
    mapPoint(proxyQuad[3]),
  ];
}

export function normalizeQuad(quad: Quad, width: number, height: number): NormalizedPoint[] {
  return quad.map((p) => ({
    x: Math.max(0, Math.min(1, width > 0 ? p.x / width : 0)),
    y: Math.max(0, Math.min(1, height > 0 ? p.y / height : 0)),
  }));
}

/**
 * Calculates perspective-corrected output pixel dimensions from a working-space quad.
 * Never infers physical paper dimensions (e.g. A4 vs ID card).
 * Never upscales beyond `maxLongEdge` or the source quad's own measured spans.
 */
export function computePerspectiveOutputSize(
  workingQuad: Quad,
  maxLongEdge: number,
): { width: number; height: number } {
  const topW = distance(workingQuad[0], workingQuad[1]);
  const bottomW = distance(workingQuad[2], workingQuad[3]);
  const leftH = distance(workingQuad[3], workingQuad[0]);
  const rightH = distance(workingQuad[1], workingQuad[2]);

  // Use max opposite edge to avoid compressing text on foreshortened edges.
  let outW = Math.max(1, Math.round(Math.max(topW, bottomW)));
  let outH = Math.max(1, Math.round(Math.max(leftH, rightH)));

  const longEdge = Math.max(outW, outH);
  if (longEdge > maxLongEdge) {
    const scale = maxLongEdge / longEdge;
    outW = Math.max(1, Math.round(outW * scale));
    outH = Math.max(1, Math.round(outH * scale));
  }
  return { width: outW, height: outH };
}

/**
 * Detects whether a quad tightly covers essentially the entire image frame.
 */
export function isFullFrameQuad(
  q: Quad,
  width: number,
  height: number,
  fullFrameAreaRatio = 0.92,
): boolean {
  const areaRatio = polygonArea(q) / (width * height);
  const touches = countBoundaryTouches(q, width, height, Math.max(6, Math.round(Math.min(width, height) * 0.02)));
  return areaRatio >= fullFrameAreaRatio && touches.cornersTouching >= 4;
}

/**
 * Detects whether a quad is already straight / axis-aligned (no perspective warp needed).
 */
export function isAlreadyAlignedQuad(q: Quad, maxSkewDeg = 2.0): boolean {
  const topAngle = Math.abs((Math.atan2(q[1].y - q[0].y, q[1].x - q[0].x) * 180) / Math.PI);
  const bottomAngle = Math.abs((Math.atan2(q[2].y - q[3].y, q[2].x - q[3].x) * 180) / Math.PI);
  const leftAngle = Math.abs((Math.atan2(q[3].x - q[0].x, q[3].y - q[0].y) * 180) / Math.PI);
  const rightAngle = Math.abs((Math.atan2(q[2].x - q[1].x, q[2].y - q[1].y) * 180) / Math.PI);
  const angles = computeInteriorAngles(q);
  const rectOk = angles.every((a) => Math.abs(a - 90) <= maxSkewDeg * 1.5);
  return rectOk && topAngle <= maxSkewDeg && bottomAngle <= maxSkewDeg && leftAngle <= maxSkewDeg && rightAngle <= maxSkewDeg;
}

/**
 * Computes an uncalibrated heuristic candidate score (0..1).
 * Not a statistical probability — used solely to rank and gate candidates.
 */
export function computeCandidateHeuristicScore(params: {
  areaRatio: number;
  minAngleDeg: number;
  maxAngleDeg: number;
  oppositeSideRatio: number;
  edgeGradientScore: number;
  contrastScore: number;
  pass: CandidateMetrics['pass'];
}): number {
  const {
    areaRatio,
    minAngleDeg,
    maxAngleDeg,
    oppositeSideRatio,
    edgeGradientScore,
    contrastScore,
    pass,
  } = params;

  // Area preference: sweet spot 0.22..0.90; gentle ramp below/above.
  let areaScore = 0;
  if (areaRatio >= 0.22 && areaRatio <= 0.90) areaScore = 1;
  else if (areaRatio > 0.90) areaScore = Math.max(0.75, 1 - (areaRatio - 0.90) * 2);
  else if (areaRatio >= 0.12) areaScore = (areaRatio - 0.12) / 0.10;

  // Angle plausibility: ideal ~90°, strong penalty below 55° or above 125°.
  const worstDeviation = Math.max(Math.abs(90 - minAngleDeg), Math.abs(maxAngleDeg - 90));
  const angleScore = Math.max(0, Math.min(1, 1 - Math.max(0, worstDeviation - 12) / 40));

  // Edge & exterior contrast support.
  const sideScore = Math.max(0, Math.min(1, (oppositeSideRatio - 0.25) / 0.65));

  // Slight preference for primary Canny edges when tied with threshold passes.
  const passBonus = pass === 'canny-normal' ? 0.03 : pass === 'canny-tight' ? 0.015 : 0;

  const raw =
    0.26 * areaScore +
    0.22 * angleScore +
    0.10 * sideScore +
    0.22 * edgeGradientScore +
    0.20 * contrastScore +
    passBonus;

  return Math.max(0, Math.min(1, Number(raw.toFixed(4))));
}

/**
 * Checks whether two candidate quads represent the same physical page
 * (e.g., same notebook detected by Canny, Otsu, texture-smoothed Otsu, or GrabCut
 * with slight corner variance from curved edges or shadows).
 */
export function areSamePhysicalPage(a: Quad, b: Quad): boolean {
  const iou = computeQuadBboxIoU(a, b);
  if (iou > 0.78) return true;
  if (iou < 0.58) return false;
  let caX = 0;
  let caY = 0;
  let cbX = 0;
  let cbY = 0;
  for (let i = 0; i < 4; i++) {
    caX += a[i]!.x;
    caY += a[i]!.y;
    cbX += b[i]!.x;
    cbY += b[i]!.y;
  }
  caX /= 4;
  caY /= 4;
  cbX /= 4;
  cbY /= 4;
  const ba = quadBoundingBox(a);
  const diag = Math.hypot(ba.maxX - ba.minX, ba.maxY - ba.minY) || 1;
  const centroidShift = Math.hypot(caX - cbX, caY - cbY) / diag;
  const areaA = polygonArea(a);
  const areaB = polygonArea(b);
  const areaRatio = Math.min(areaA, areaB) / Math.max(1, Math.max(areaA, areaB));
  return centroidShift < 0.08 && areaRatio > 0.78;
}

/**
 * Deduplicates overlapping candidates, suppresses internal decorative borders enclosed
 * by a valid outer page, detects multiple-document / partial / ambiguous / non-document
 * cases, and selects either a safe crop quad or explicit fallback.
 */
export function selectBestBoundaryCandidate(
  rawCandidates: readonly CandidateMetrics[],
  ctx: BoundarySelectionContext,
): BoundarySelectionResult {
  const warnings: SmartToolsWarning[] = [];
  const minAreaRatio = ctx.minAreaRatio ?? 0.12;
  const fullFrameAreaRatio = ctx.fullFrameAreaRatio ?? 0.92;

  // Severe blur safety gate (provisional threshold).
  if (ctx.sharpnessVariance < 12) {
    warnings.push({
      code: 'SEVERE_BLUR',
      severity: 'warning',
      message: 'This image appears severely blurry or blank, so the original file was kept unchanged.',
    });
    return {
      outcome: 'fallback_original',
      selectedQuad: null,
      normalizedQuad: null,
      heuristicConfidence: 0,
      areaRatio: 0,
      cornerAngleValid: false,
      contrastScore: 0,
      candidateCount: rawCandidates.length,
      selectedPass: null,
      warnings,
    };
  }

  // Consistent ranking function used for deduplication, primary selection, AND runner-up ambiguity checks:
  // Clean interior quads (`edgesTouching === 0`) and valid full-frame quads outrank edge-leaked partial quads.
  // Frame-touching quads are NOT discarded — if no clean interior quad exists, they remain evaluated below
  // for full-frame / incomplete-document handling.
  const isEdgeLeakedPartial = (c: CandidateMetrics): boolean => {
    if (isFullFrameQuad(c.quad, ctx.width, ctx.height, fullFrameAreaRatio)) return false;
    return c.edgesTouching >= 1 && c.areaRatio < fullFrameAreaRatio;
  };

  const rankCompare = (a: CandidateMetrics, b: CandidateMetrics): number => {
    const aLeaked = isEdgeLeakedPartial(a);
    const bLeaked = isEdgeLeakedPartial(b);
    if (aLeaked !== bLeaked) return aLeaked ? 1 : -1;
    const scoreDiff = b.heuristicScore - a.heuristicScore;
    if (Math.abs(scoreDiff) > 0.0001) return scoreDiff;
    return b.contrastScore - a.contrastScore;
  };

  // Deduplicate detections of the same physical page across passes using consistent ranking.
  const sorted = [...rawCandidates].sort(rankCompare);
  const deduped: CandidateMetrics[] = [];
  for (const cand of sorted) {
    const dup = deduped.some((existing) => areSamePhysicalPage(existing.quad, cand.quad));
    if (!dup) deduped.push(cand);
  }

  // Internal-content-box discrimination:
  // If a candidate does NOT fill the frame, check whether the exterior surrounding area
  // shares a similar bright paper tone AND contains substantial printed ink/edge content.
  // Distinguishes barcode/QR quiet-zone boxes, tables, passport-photo frames, hall-ticket
  // sections, and printed ID cards inside an A4 page from legitimate standalone receipts
  // sitting on a plain desk (which have low outside ink density / distinct desk color).
  const isSuspiciousInternalBox = (c: CandidateMetrics): boolean => {
    if (c.areaRatio >= 0.85) return false;
    const samePaper = c.outsideSamePaperRatio ?? 0;
    const extInk = c.outsideContentEdgeDensity ?? 0;
    // Strong evidence: similar paper surface continues outside AND carries printed strokes/edges.
    if (samePaper >= 0.35 && extInk >= 0.012) return true;
    // Even if inner box is brighter white on cream paper (or a colored ID photo printed on white A4),
    // very strong outside ink/text density across a large bright paper surround indicates an embedded region.
    if (samePaper >= 0.20 && extInk >= 0.024) return true;
    return false;
  };

  // Suppress internal printed/decorative borders enclosed inside a valid outer document quad,
  // AND reject standalone internal boxes surrounded by printed page content.
  // Never let an edge-leaked partial contour swallow a clean interior page boundary.
  const outerFiltered = deduped.filter((cand) => {
    const candLeaked = isEdgeLeakedPartial(cand);
    const enclosing = deduped.find(
      (outer) =>
        outer !== cand &&
        (!isEdgeLeakedPartial(outer) || candLeaked) &&
        isQuadMostlyContainedIn(cand.quad, outer.quad) &&
        outer.areaRatio <= 0.98 &&
        outer.minAngleDeg >= 45 &&
        outer.maxAngleDeg <= 135 &&
        outer.contrastScore >= 0.25 &&
        outer.edgeGradientScore >= 0.25,
    );
    if (enclosing) return false;
    if (isSuspiciousInternalBox(cand)) return false;
    return true;
  });

  if (outerFiltered.length === 0) {
    warnings.push({
      code: 'NON_DOCUMENT_PHOTO',
      severity: 'warning',
      message: 'No clear document boundary was detected, so the original file was kept unchanged.',
    });
    return {
      outcome: 'fallback_original',
      selectedQuad: null,
      normalizedQuad: null,
      heuristicConfidence: 0,
      areaRatio: 0,
      cornerAngleValid: false,
      contrastScore: 0,
      candidateCount: 0,
      selectedPass: null,
      warnings,
    };
  }

  // Multi-document detection: look for >= 2 spatially separated substantial document candidates.
  const substantial = outerFiltered.filter(
    (c) =>
      c.areaRatio >= minAreaRatio &&
      c.minAngleDeg >= 45 &&
      c.maxAngleDeg <= 135 &&
      c.contrastScore >= 0.30 &&
      c.edgeGradientScore >= 0.28,
  );
  if (substantial.length >= 2) {
    const primary = substantial[0]!;
    for (let i = 1; i < substantial.length; i++) {
      const other = substantial[i]!;
      const iou = computeQuadBboxIoU(primary.quad, other.quad);
      const ratioToPrimary = other.area / Math.max(1, primary.area);
      if (iou < 0.35 && ratioToPrimary >= 0.25 && !isQuadMostlyContainedIn(other.quad, primary.quad)) {
        warnings.push({
          code: 'MULTIPLE_DOCUMENTS_DETECTED',
          severity: 'warning',
          message: 'Multiple documents appear in this photograph, so no automatic crop was applied.',
        });
        return {
          outcome: 'fallback_original',
          selectedQuad: null,
          normalizedQuad: null,
          heuristicConfidence: Math.min(primary.heuristicScore, 0.45),
          areaRatio: primary.areaRatio,
          cornerAngleValid: false,
          contrastScore: primary.contrastScore,
          candidateCount: outerFiltered.length,
          selectedPass: primary.pass,
          warnings,
        };
      }
    }
  }

  // Consistent ranked list: clean interior/full-frame candidates always precede edge-leaked ones.
  const rankedCandidates = [...outerFiltered].sort(rankCompare);

  const best = rankedCandidates[0]!;
  const angleValid = best.minAngleDeg >= 45 && best.maxAngleDeg <= 135;

  // Tiny document safety gate.
  if (best.areaRatio < minAreaRatio) {
    warnings.push({
      code: 'DOCUMENT_TOO_SMALL',
      severity: 'warning',
      message: 'The detected document occupies too little of the frame for safe cropping.',
    });
    return {
      outcome: 'fallback_original',
      selectedQuad: null,
      normalizedQuad: null,
      heuristicConfidence: best.heuristicScore,
      areaRatio: best.areaRatio,
      cornerAngleValid: angleValid,
      contrastScore: best.contrastScore,
      candidateCount: outerFiltered.length,
      selectedPass: best.pass,
      warnings,
    };
  }

  // Full-frame document requiring no crop (must touch all 4 corners cleanly).
  if (isFullFrameQuad(best.quad, ctx.width, ctx.height, fullFrameAreaRatio)) {
    warnings.push({
      code: 'FULL_FRAME_SKIPPED_CROP',
      severity: 'info',
      message: 'Document already fills the frame; skipping crop.',
    });
    return {
      outcome: 'no_crop_full_frame',
      selectedQuad: best.quad,
      normalizedQuad: normalizeQuad(best.quad, ctx.width, ctx.height),
      heuristicConfidence: best.heuristicScore,
      areaRatio: best.areaRatio,
      cornerAngleValid: angleValid,
      contrastScore: best.contrastScore,
      candidateCount: outerFiltered.length,
      selectedPass: best.pass,
      warnings,
    };
  }

  // Partial / incomplete document touching image boundaries (not full-frame).
  // Use neutral LOW_CONFIDENCE_BOUNDARY when the candidate looks ambiguous or spans most of the frame
  // rather than misleadingly asserting an incomplete document on non-document photos.
  if (best.edgesTouching >= 1 && best.areaRatio < fullFrameAreaRatio) {
    const clearlyCutOffDoc = best.areaRatio >= minAreaRatio && best.areaRatio <= 0.72 && best.edgeGradientScore >= 0.45 && best.contrastScore >= 0.45;
    warnings.push({
      code: clearlyCutOffDoc ? 'INCOMPLETE_DOCUMENT_DETECTED' : 'LOW_CONFIDENCE_BOUNDARY',
      severity: 'warning',
      message: clearlyCutOffDoc
        ? 'The document boundary touches the photograph edge and may be cut off; original kept unchanged.'
        : 'Document boundary is uncertain; keeping the original photograph unchanged to avoid an incorrect crop.',
    });
    return {
      outcome: 'fallback_original',
      selectedQuad: null,
      normalizedQuad: null,
      heuristicConfidence: Math.min(best.heuristicScore, 0.50),
      areaRatio: best.areaRatio,
      cornerAngleValid: angleValid,
      contrastScore: best.contrastScore,
      candidateCount: outerFiltered.length,
      selectedPass: best.pass,
      warnings,
    };
  }

  // Extreme perspective distortion safety gate.
  if (!angleValid || best.oppositeSideRatio < 0.35) {
    warnings.push({
      code: 'EXTREME_PERSPECTIVE',
      severity: 'warning',
      message: 'The document angle is too extreme for safe perspective correction; original kept unchanged.',
    });
    return {
      outcome: 'fallback_original',
      selectedQuad: null,
      normalizedQuad: null,
      heuristicConfidence: Math.min(best.heuristicScore, 0.55),
      areaRatio: best.areaRatio,
      cornerAngleValid: false,
      contrastScore: best.contrastScore,
      candidateCount: outerFiltered.length,
      selectedPass: best.pass,
      warnings,
    };
  }

  // Ambiguous competing candidates: compare `best` against genuinely competing candidates
  // from the SAME `rankedCandidates` ordering. An edge-leaked partial quad cannot veto a clean
  // interior page boundary, and duplicate detections of the same page are already merged above.
  if (rankedCandidates.length >= 2) {
    const bestLeaked = isEdgeLeakedPartial(best);
    const runnerUp = rankedCandidates.slice(1).find((cand) => {
      if (!bestLeaked && isEdgeLeakedPartial(cand)) return false;
      if (cand.areaRatio < minAreaRatio) return false;
      if (areSamePhysicalPage(cand.quad, best.quad)) return false;
      if (isQuadMostlyContainedIn(cand.quad, best.quad)) return false;
      return true;
    });
    if (runnerUp && best.heuristicScore - runnerUp.heuristicScore < 0.08) {
      warnings.push({
        code: 'LOW_CONFIDENCE_BOUNDARY',
        severity: 'warning',
        message: 'Competing document boundaries were detected; keeping original to avoid an incorrect crop.',
      });
      return {
        outcome: 'fallback_original',
        selectedQuad: null,
        normalizedQuad: null,
        heuristicConfidence: Math.min(best.heuristicScore, 0.58),
        areaRatio: best.areaRatio,
        cornerAngleValid: angleValid,
        contrastScore: best.contrastScore,
        candidateCount: rankedCandidates.length,
        selectedPass: best.pass,
        warnings,
      };
    }
  }

  // Low contrast / non-document rejection (e.g., busy photo or faint white-on-white).
  if (best.heuristicScore < ctx.confidenceThreshold || best.contrastScore < 0.22 || best.edgeGradientScore < 0.22) {
    warnings.push({
      code: best.contrastScore < 0.22 ? 'NON_DOCUMENT_PHOTO' : 'LOW_CONFIDENCE_BOUNDARY',
      severity: 'warning',
      message: 'Boundary confidence is too low for a safe automatic crop; keeping original unchanged.',
    });
    return {
      outcome: 'fallback_original',
      selectedQuad: null,
      normalizedQuad: null,
      heuristicConfidence: best.heuristicScore,
      areaRatio: best.areaRatio,
      cornerAngleValid: angleValid,
      contrastScore: best.contrastScore,
      candidateCount: outerFiltered.length,
      selectedPass: best.pass,
      warnings,
    };
  }

  // Already straight / axis-aligned document filling most of the frame (> 80%) needs no warp.
  if (isAlreadyAlignedQuad(best.quad, 2.0) && best.areaRatio >= 0.80) {
    return {
      outcome: 'no_crop_aligned',
      selectedQuad: best.quad,
      normalizedQuad: normalizeQuad(best.quad, ctx.width, ctx.height),
      heuristicConfidence: best.heuristicScore,
      areaRatio: best.areaRatio,
      cornerAngleValid: angleValid,
      contrastScore: best.contrastScore,
      candidateCount: outerFiltered.length,
      selectedPass: best.pass,
      warnings,
    };
  }

  return {
    outcome: 'warped',
    selectedQuad: best.quad,
    normalizedQuad: normalizeQuad(best.quad, ctx.width, ctx.height),
    heuristicConfidence: best.heuristicScore,
    areaRatio: best.areaRatio,
    cornerAngleValid: angleValid,
    contrastScore: best.contrastScore,
    candidateCount: outerFiltered.length,
    selectedPass: best.pass,
    warnings,
  };
}
