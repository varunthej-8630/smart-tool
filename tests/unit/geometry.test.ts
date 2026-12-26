import { describe, expect, it } from 'vitest';
import {
  areSamePhysicalPage,
  computeInteriorAngles,
  computeOppositeSideRatio,
  computePerspectiveOutputSize,
  computeQuadBboxIoU,
  computeQuadCornerRmse,
  createMatScope,
  isAlreadyAlignedQuad,
  isConvexQuad,
  isFullFrameQuad,
  isSelfIntersectingQuad,
  mapQuadFromProxyToWorking,
  orderQuadCorners,
  polygonArea,
  selectBestBoundaryCandidate,
  withMatScope,
  type CandidateMetrics,
  type Quad,
} from '../../src/index.js';

function makeCandidate(overrides: Partial<CandidateMetrics> & { quad: Quad }): CandidateMetrics {
  const area = polygonArea(overrides.quad);
  const angles = computeInteriorAngles(overrides.quad);
  return {
    pass: 'canny-normal',
    area,
    areaRatio: area / (1000 * 800),
    interiorAnglesDeg: angles,
    minAngleDeg: Math.min(...angles),
    maxAngleDeg: Math.max(...angles),
    oppositeSideRatio: computeOppositeSideRatio(overrides.quad),
    edgeTouchCount: 0,
    edgesTouching: 0,
    edgeGradientScore: 0.9,
    contrastScore: 0.85,
    outerRingLumaDelta: 120,
    outerRingChromaDelta: 120,
    heuristicScore: 0.92,
    ...overrides,
  };
}

describe('MatScope cleanup (M3)', () => {
  it('releases tracked objects in reverse order even when an error is thrown', () => {
    const order: string[] = [];
    expect(() =>
      withMatScope((scope) => {
        scope.track({ delete: () => order.push('first') });
        scope.track({ delete: () => order.push('second') });
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(order).toEqual(['second', 'first']);
  });

  it('reports zero remaining handles after releaseAll and rejects tracking after release', () => {
    const scope = createMatScope();
    let deleted = false;
    scope.track({ delete: () => { deleted = true; } });
    expect(scope.count).toBe(1);
    scope.releaseAll();
    expect(deleted).toBe(true);
    expect(scope.count).toBe(0);
    expect(() => scope.track({ delete: () => {} })).toThrow();
  });
});

describe('geometry helpers (M3)', () => {
  it('orders corners consistently [TL, TR, BR, BL] including shuffled and rotated quads', () => {
    const shuffled = [
      { x: 300, y: 400 },
      { x: 100, y: 120 },
      { x: 110, y: 410 },
      { x: 320, y: 100 },
    ];
    const ordered = orderQuadCorners(shuffled);
    expect(ordered[0]).toEqual({ x: 100, y: 120 });
    expect(ordered[1]).toEqual({ x: 320, y: 100 });
    expect(ordered[2]).toEqual({ x: 300, y: 400 });
    expect(ordered[3]).toEqual({ x: 110, y: 410 });
    expect(isConvexQuad(ordered)).toBe(true);
  });

  it('detects bowtie self-intersecting and concave quads', () => {
    const bowtie: Quad = [
      { x: 0, y: 0 },
      { x: 100, y: 100 },
      { x: 100, y: 0 },
      { x: 0, y: 100 },
    ];
    expect(isSelfIntersectingQuad(bowtie)).toBe(true);
    expect(isConvexQuad(bowtie)).toBe(false);
  });

  it('maps proxy coordinates accurately to working resolution and clamps safely', () => {
    const proxyQuad: Quad = [
      { x: -10, y: 100 },
      { x: 900, y: 120 },
      { x: 920, y: 680 },
      { x: 80, y: 800 },
    ];
    const mapped = mapQuadFromProxyToWorking(proxyQuad, 1000, 750, 2000, 1500);
    expect(mapped[0]).toEqual({ x: 0, y: 200 });
    expect(mapped[1]).toEqual({ x: 1800, y: 240 });
    expect(mapped[2]).toEqual({ x: 1840, y: 1360 });
    expect(mapped[3]).toEqual({ x: 160, y: 1499 });
  });

  it('computes perspective output dimensions without upscaling or inferring paper size', () => {
    const quad: Quad = [
      { x: 100, y: 100 },
      { x: 1100, y: 120 },
      { x: 1150, y: 900 },
      { x: 80, y: 880 },
    ];
    const out = computePerspectiveOutputSize(quad, 2480);
    expect(out.width).toBeGreaterThan(1000);
    expect(out.width).toBeLessThan(1120);
    expect(out.height).toBeGreaterThan(770);
    expect(out.height).toBeLessThan(800);

    const capped = computePerspectiveOutputSize(
      [
        { x: 0, y: 0 },
        { x: 3000, y: 0 },
        { x: 3000, y: 2000 },
        { x: 0, y: 2000 },
      ],
      2480,
    );
    expect(capped).toEqual({ width: 2480, height: 1653 });
  });

  it('computes IoU and corner RMSE accurately', () => {
    const a: Quad = [
      { x: 100, y: 100 },
      { x: 500, y: 100 },
      { x: 500, y: 700 },
      { x: 100, y: 700 },
    ];
    expect(computeQuadBboxIoU(a, a)).toBe(1);
    expect(computeQuadCornerRmse(a, a)).toBe(0);
    const shifted: Quad = a.map((p) => ({ x: p.x + 3, y: p.y + 4 })) as Quad;
    expect(computeQuadCornerRmse(shifted, a)).toBeCloseTo(5, 5);
  });

  it('identifies full-frame and already-aligned quads cleanly', () => {
    const full: Quad = [
      { x: 2, y: 2 },
      { x: 997, y: 2 },
      { x: 997, y: 797 },
      { x: 2, y: 797 },
    ];
    expect(isFullFrameQuad(full, 1000, 800, 0.92)).toBe(true);
    expect(isAlreadyAlignedQuad(full, 2)).toBe(true);
  });
  it('prevents an edge-leaked partial quad from vetoing a clean interior page quad', () => {
    const cleanInterior = makeCandidate({
      pass: 'otsu',
      quad: [
        { x: 150, y: 120 },
        { x: 850, y: 140 },
        { x: 830, y: 690 },
        { x: 130, y: 680 },
      ],
      edgesTouching: 0,
      edgeTouchCount: 0,
      contrastScore: 0.95,
      edgeGradientScore: 0.65,
      heuristicScore: 0.879,
    });
    const edgeLeaked = makeCandidate({
      pass: 'canny-tight',
      quad: [
        { x: 145, y: 118 },
        { x: 852, y: 140 },
        { x: 930, y: 798 },
        { x: 95, y: 798 },
      ],
      edgesTouching: 1,
      edgeTouchCount: 2,
      contrastScore: 0.83,
      edgeGradientScore: 0.50,
      heuristicScore: 0.857,
    });
    const res = selectBestBoundaryCandidate([edgeLeaked, cleanInterior], {
      width: 1000,
      height: 800,
      sharpnessVariance: 400,
      confidenceThreshold: 0.65,
    });
    expect(res.outcome).toBe('warped');
    expect(res.selectedPass).toBe('otsu');
  });

  it('merges duplicate detections of the same physical page across passes', () => {
    const passA: Quad = [
      { x: 150, y: 120 },
      { x: 850, y: 130 },
      { x: 840, y: 680 },
      { x: 140, y: 675 },
    ];
    const passB: Quad = [
      { x: 144, y: 108 },
      { x: 856, y: 122 },
      { x: 848, y: 686 },
      { x: 136, y: 682 },
    ];
    expect(areSamePhysicalPage(passA, passB)).toBe(true);
    const res = selectBestBoundaryCandidate(
      [
        makeCandidate({ pass: 'otsu', quad: passA, heuristicScore: 0.86 }),
        makeCandidate({ pass: 'texture-otsu', quad: passB, heuristicScore: 0.84 }),
      ],
      { width: 1000, height: 800, sharpnessVariance: 400, confidenceThreshold: 0.65 },
    );
    expect(res.outcome).toBe('warped');
  });
});

describe('selectBestBoundaryCandidate safety gates (M3)', () => {
  const ctx = { width: 1000, height: 800, sharpnessVariance: 400, confidenceThreshold: 0.65 };

  it('returns warped for a clear perspective-distorted document', () => {
    const cand = makeCandidate({
      quad: [
        { x: 180, y: 110 },
        { x: 820, y: 80 },
        { x: 860, y: 700 },
        { x: 140, y: 690 },
      ],
    });
    const res = selectBestBoundaryCandidate([cand], ctx);
    expect(res.outcome).toBe('warped');
    expect(res.normalizedQuad).toHaveLength(4);
  });

  it('prefers outer page over inner decorative certificate border', () => {
    const outer = makeCandidate({
      quad: [
        { x: 120, y: 80 },
        { x: 880, y: 80 },
        { x: 880, y: 720 },
        { x: 120, y: 720 },
      ],
      heuristicScore: 0.85,
      contrastScore: 0.70,
    });
    const inner = makeCandidate({
      quad: [
        { x: 180, y: 140 },
        { x: 820, y: 140 },
        { x: 820, y: 660 },
        { x: 180, y: 660 },
      ],
      heuristicScore: 0.95, // Even if inner border looked sharper, outer page wins!
      contrastScore: 0.90,
    });
    const res = selectBestBoundaryCandidate([inner, outer], ctx);
    expect(res.selectedQuad).toEqual(outer.quad);
  });

  it('rejects multiple documents in one photo', () => {
    const doc1 = makeCandidate({
      quad: [
        { x: 60, y: 120 },
        { x: 430, y: 120 },
        { x: 430, y: 680 },
        { x: 60, y: 680 },
      ],
    });
    const doc2 = makeCandidate({
      quad: [
        { x: 540, y: 140 },
        { x: 920, y: 140 },
        { x: 920, y: 690 },
        { x: 540, y: 690 },
      ],
      heuristicScore: 0.89,
    });
    const res = selectBestBoundaryCandidate([doc1, doc2], ctx);
    expect(res.outcome).toBe('fallback_original');
    expect(res.warnings.map((w) => w.code)).toContain('MULTIPLE_DOCUMENTS_DETECTED');
  });

  it('rejects internal boxes surrounded by bright paper with printed ink content', () => {
    const internalBox = makeCandidate({
      quad: [
        { x: 110, y: 450 },
        { x: 690, y: 450 },
        { x: 690, y: 580 },
        { x: 110, y: 580 },
      ],
      outsideSamePaperRatio: 0.92,
      outsideContentEdgeDensity: 0.045,
    });
    const res = selectBestBoundaryCandidate([internalBox], ctx);
    expect(res.outcome).toBe('fallback_original');
    expect(res.warnings.map((w) => w.code)).toContain('NON_DOCUMENT_PHOTO');
  });

  it('allows legitimate narrow standalone receipt on plain desk (low outside ink)', () => {
    const receipt = makeCandidate({
      quad: [
        { x: 320, y: 80 },
        { x: 680, y: 80 },
        { x: 680, y: 720 },
        { x: 320, y: 720 },
      ],
      outsideSamePaperRatio: 0.02,
      outsideContentEdgeDensity: 0.001,
    });
    const res = selectBestBoundaryCandidate([receipt], ctx);
    expect(res.outcome).toBe('warped');
  });

  it('rejects partial/cut-off document touching image border', () => {
    const partial = makeCandidate({
      quad: [
        { x: 400, y: 120 },
        { x: 998, y: 120 },
        { x: 998, y: 680 },
        { x: 400, y: 680 },
      ],
      edgesTouching: 1,
      edgeTouchCount: 2,
    });
    const res = selectBestBoundaryCandidate([partial], ctx);
    expect(res.outcome).toBe('fallback_original');
    expect(res.warnings.map((w) => w.code)).toContain('INCOMPLETE_DOCUMENT_DETECTED');
  });

  it('returns no_crop_full_frame when quad cleanly fills frame', () => {
    const full = makeCandidate({
      quad: [
        { x: 4, y: 4 },
        { x: 995, y: 4 },
        { x: 995, y: 795 },
        { x: 4, y: 795 },
      ],
      edgeTouchCount: 4,
      edgesTouching: 4,
    });
    const res = selectBestBoundaryCandidate([full], ctx);
    expect(res.outcome).toBe('no_crop_full_frame');
    expect(res.warnings.map((w) => w.code)).toContain('FULL_FRAME_SKIPPED_CROP');
  });

  it('returns no_crop_aligned (not already_good) for large straight aligned document', () => {
    const aligned = makeCandidate({
      quad: [
        { x: 50, y: 40 },
        { x: 950, y: 40 },
        { x: 950, y: 760 },
        { x: 50, y: 760 },
      ],
    });
    const res = selectBestBoundaryCandidate([aligned], ctx);
    expect(res.outcome).toBe('no_crop_aligned');
  });

  it('rejects tiny documents, extreme perspective, severe blur, and ambiguous ties', () => {
    const tiny = makeCandidate({
      quad: [
        { x: 400, y: 300 },
        { x: 550, y: 300 },
        { x: 550, y: 450 },
        { x: 400, y: 450 },
      ],
    });
    expect(selectBestBoundaryCandidate([tiny], ctx).warnings.map((w) => w.code)).toContain('DOCUMENT_TOO_SMALL');

    const extreme = makeCandidate({
      quad: [
        { x: 350, y: 120 },
        { x: 650, y: 120 },
        { x: 940, y: 690 },
        { x: 60, y: 690 },
      ],
      minAngleDeg: 35,
      maxAngleDeg: 145,
      oppositeSideRatio: 0.30,
    });
    expect(selectBestBoundaryCandidate([extreme], ctx).warnings.map((w) => w.code)).toContain('EXTREME_PERSPECTIVE');

    const blurry = selectBestBoundaryCandidate([makeCandidate({ quad: [{ x: 150, y: 100 }, { x: 850, y: 100 }, { x: 850, y: 700 }, { x: 150, y: 700 }] })], {
      ...ctx,
      sharpnessVariance: 4,
    });
    expect(blurry.outcome).toBe('fallback_original');
    expect(blurry.warnings.map((w) => w.code)).toContain('SEVERE_BLUR');

    const a = makeCandidate({
      quad: [
        { x: 100, y: 100 },
        { x: 600, y: 100 },
        { x: 600, y: 600 },
        { x: 100, y: 600 },
      ],
      heuristicScore: 0.80,
      contrastScore: 0.25,
      edgeGradientScore: 0.25,
    });
    const b = makeCandidate({
      quad: [
        { x: 300, y: 150 },
        { x: 850, y: 150 },
        { x: 850, y: 650 },
        { x: 300, y: 650 },
      ],
      heuristicScore: 0.78,
      contrastScore: 0.25,
      edgeGradientScore: 0.25,
    });
    const tied = selectBestBoundaryCandidate([a, b], ctx);
    expect(tied.outcome).toBe('fallback_original');
    expect(tied.warnings.map((w) => w.code)).toContain('LOW_CONFIDENCE_BOUNDARY');
  });
});
