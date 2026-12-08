/**
 * Exact geometric 2D-to-3D Theo Jansen linkage solver — Single Serial Row of 26 Legs.
 *
 * Uses Theo Jansen's canonical 11 link lengths ("Holy Numbers") plus the two
 * fixed chassis offsets (a, l), solved analytically via circle-circle
 * intersections with zero physics-engine approximation.
 *
 * All 26 legs share ONE offset crankshaft and identical non-mirrored orientation,
 * shifted in local X so the asymmetric D-shaped flat-bottom foot locus spans
 * squarely beneath the center of gravity (x = 0) of the upper truss and sails.
 */

export const HOLY_NUMBERS = {
  // Fixed chassis offset from crankshaft center O to fixed pivot A (+a, -l)
  a: 38.0,
  l: 7.8,
  // 11 moving link lengths
  b: 41.5, // A - B
  c: 39.3, // A - C
  d: 40.1, // A - D
  e: 55.8, // B - D
  f: 39.4, // D - E
  g: 36.7, // C - E
  h: 65.7, // E - F (foot)
  i: 49.0, // C - F (foot)
  j: 50.0, // P (crank pin) - B
  k: 61.9, // P (crank pin) - C
  m: 15.0, // O - P (crank radius)
} as const;

/** Meters per Jansen unit (100 Jansen units = 1.2 m) */
export const JANSEN_SCALE = 0.012;

/**
 * Horizontal centering offset in Jansen units:
 * The raw foot locus spans X in [3.7, 71.5] (midpoint = 37.6).
 * Shifting by -37.6 places the foot locus squarely beneath x = 0,
 * with the single crankshaft O offset to x = -37.6 * SCALE (-0.451 m)
 * and the fixed pivot axle A near x = +0.4 * SCALE (+0.005 m).
 */
export const LOCUS_CENTER_OFFSET = 37.6;

/** Single serial row of 26 identical-orientation Jansen legs along the spine */
export const NUM_LEGS = 26;

/** Center-to-center spacing between adjacent legs along the Z spine (meters) */
export const LEG_SPACING = 0.12;

/** Full 360° crank phase cycles distributed smoothly across the 26 legs */
export const PHASE_CYCLES = 1.75;

/** Visual radius of the black foot pad (meters) */
export const FOOT_PAD_RADIUS = 0.019;

/**
 * Tolerance above the lowest foot defining the flat ground-contact phase (~31% of each turn,
 * keeping ~8 of the 26 legs planted across both front and back of the locus at every instant).
 */
export const GROUND_CONTACT_TOLERANCE = 0.011;

/** Local X coordinate (meters) of the single offset crankshaft center O */
export const CRANKSHAFT_X = -LOCUS_CENTER_OFFSET * JANSEN_SCALE;

/** Local X coordinate (meters) of the fixed pivot axle A */
export const FIXED_PIVOT_X = (HOLY_NUMBERS.a - LOCUS_CENTER_OFFSET) * JANSEN_SCALE;

/** Local Y coordinate (meters) of the fixed pivot axle A */
export const FIXED_PIVOT_Y = -HOLY_NUMBERS.l * JANSEN_SCALE;

export interface Vec2 {
  x: number;
  y: number;
}

export interface LegJoints2D {
  O: Vec2;
  A: Vec2;
  P: Vec2;
  B: Vec2;
  C: Vec2;
  D: Vec2;
  E: Vec2;
  F: Vec2;
}

export interface LegState {
  legIndex: number; // 0 = Leg 1 (camera-side +Z end), 25 = Leg 26 (ocean-side -Z end)
  z: number;
  crankAngle: number;
  joints: LegJoints2D;
  grounded: boolean;
}

export interface ChassisKinematicsState {
  legs: LegState[];
  chassisY: number;
  deltaWorldX: number;
  groundedCount: number;
}

/**
 * Exact geometric circle-circle intersection.
 * Returns the intersection point on the `sideSign` side of the directed vector p1 -> p2
 * (+1 = left of p1->p2, -1 = right of p1->p2).
 */
export function circleIntersection(
  p1: Vec2,
  r1: number,
  p2: Vec2,
  r2: number,
  sideSign: 1 | -1
): Vec2 {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const distSq = dx * dx + dy * dy;
  const dist = Math.sqrt(distSq);

  if (dist < 1e-9) {
    return { x: p1.x + r1, y: p1.y };
  }

  const aa = (r1 * r1 - r2 * r2 + distSq) / (2 * dist);
  const hSq = r1 * r1 - aa * aa;
  const hh = hSq > 0 ? Math.sqrt(hSq) : 0;

  const invDist = 1 / dist;
  const xm = p1.x + aa * dx * invDist;
  const ym = p1.y + aa * dy * invDist;

  const rx = -dy * hh * invDist * sideSign;
  const ry = dx * hh * invDist * sideSign;

  return {
    x: xm + rx,
    y: ym + ry,
  };
}

/**
 * Solves a single canonical Jansen leg in meters, centered in local X so the
 * flat-bottom foot locus spans symmetrically beneath x = 0.
 */
export function solveLeg2D(theta: number): LegJoints2D {
  const { a, b, c, d, e, f, g, h, i, j, k, l, m } = HOLY_NUMBERS;

  const O: Vec2 = { x: 0, y: 0 };
  const A: Vec2 = { x: a, y: -l };
  const P: Vec2 = { x: m * Math.cos(theta), y: m * Math.sin(theta) };

  const B = circleIntersection(P, j, A, b, 1);
  const C = circleIntersection(P, k, A, c, -1);
  const D = circleIntersection(A, d, B, e, -1);
  const E = circleIntersection(D, f, C, g, 1);
  const F = circleIntersection(E, h, C, i, 1);

  const shift = (pt: Vec2): Vec2 => ({
    x: (pt.x - LOCUS_CENTER_OFFSET) * JANSEN_SCALE,
    y: pt.y * JANSEN_SCALE,
  });

  return {
    O: shift(O),
    A: shift(A),
    P: shift(P),
    B: shift(B),
    C: shift(C),
    D: shift(D),
    E: shift(E),
    F: shift(F),
  };
}

/**
 * Samples the exact closed 2D foot-path trajectory (D-curve) in meters for Mechanism Mode.
 */
export function sampleFootLocus2D(segments = 140): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < segments; i++) {
    const th = (i / segments) * Math.PI * 2;
    pts.push(solveLeg2D(th).F);
  }
  return pts;
}

/**
 * Computes the Z coordinate along the spine for legIndex (0..NUM_LEGS-1).
 * Leg 1 (index 0) sits at the camera-facing +Z end; Leg 26 (index 25) sits at the ocean-facing -Z end.
 */
export function getLegZ(legIndex: number): number {
  return ((NUM_LEGS - 1) / 2 - legIndex) * LEG_SPACING;
}

/**
 * Distributes the 26 crank phases evenly across 1.75 full 360° cycles along the spine.
 */
export function getLegPhaseOffset(legIndex: number): number {
  return (legIndex / NUM_LEGS) * Math.PI * 2 * PHASE_CYCLES;
}

/**
 * Solves all 26 serial legs for a step from `prevCrankAngle` to `crankAngle`,
 * computing exact chassis elevation and non-slip horizontal forward translation
 * directly from the horizontal velocity of all feet currently in ground contact.
 */
export function solveChassisStep(
  prevCrankAngle: number,
  crankAngle: number
): ChassisKinematicsState {
  const legs: LegState[] = [];
  const prevFootX: number[] = [];

  let minFootY = Infinity;

  for (let idx = 0; idx < NUM_LEGS; idx++) {
    const z = getLegZ(idx);
    const phase = getLegPhaseOffset(idx);
    const thetaNow = crankAngle + phase;
    const thetaPrev = prevCrankAngle + phase;

    const jointsNow = solveLeg2D(thetaNow);
    const jointsPrev = solveLeg2D(thetaPrev);

    if (jointsNow.F.y < minFootY) {
      minFootY = jointsNow.F.y;
    }

    legs.push({
      legIndex: idx,
      z,
      crankAngle: thetaNow,
      joints: jointsNow,
      grounded: false,
    });
    prevFootX.push(jointsPrev.F.x);
  }

  let weightedNegDx = 0;
  let totalWeight = 0;
  let groundedCount = 0;

  for (let idx = 0; idx < legs.length; idx++) {
    const leg = legs[idx];
    const heightAboveLowest = leg.joints.F.y - minFootY;

    if (heightAboveLowest <= GROUND_CONTACT_TOLERANCE) {
      leg.grounded = true;
      groundedCount++;

      const weight = 1 - (heightAboveLowest / GROUND_CONTACT_TOLERANCE) * 0.7;
      const dxLocal = leg.joints.F.x - prevFootX[idx];

      weightedNegDx += weight * -dxLocal;
      totalWeight += weight;
    }
  }

  const deltaWorldX = totalWeight > 0 ? weightedNegDx / totalWeight : 0;
  const chassisY = -minFootY + FOOT_PAD_RADIUS;

  return {
    legs,
    chassisY,
    deltaWorldX,
    groundedCount,
  };
}
