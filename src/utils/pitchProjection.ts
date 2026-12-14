import type {
  AttackDirection,
  CameraAngle,
  DetectedPlayer,
  DlsAnalysisResult,
  FrameEntry,
  PitchPoint,
} from "../types/dls";

/**
 * Standard FIFA pitch dimensions in meters (105m x 68m).
 */
export const PITCH_LENGTH_M = 105;
export const PITCH_WIDTH_M = 68;
export const DEFAULT_PLAYER_SPRINT_MPS = 7.6;
export const TURF_DECEL_MPS2 = 1.85;

export interface Vec2 {
  x: number;
  y: number;
}

export interface PitchHomography {
  /** 3x3 row-major matrix mapping screen percent [0..100]^2 -> pitch meters [0..105]x[0..68] */
  imgToPitch: number[];
  /** 3x3 row-major matrix mapping pitch meters [0..105]x[0..68] -> screen percent [0..100]^2 */
  pitchToImg: number[];
  /** Ordered image-space quad corners used for DLT solve: [TL, TR, BR, BL] */
  imageQuad: [PitchPoint, PitchPoint, PitchPoint, PitchPoint];
  /** Projection solver mode */
  method: "perspective_dlt" | "trapezoid_fallback";
  /** Mean reprojection round-trip residual in screen % units */
  residualPct: number;
}

export interface VelocityVector2D {
  vx: number; // meters / sec along pitch X
  vy: number; // meters / sec along pitch Y
  speedMps: number;
  headingDeg: number; // 0 = +X, 90 = +Y
  screenDxPerSec: number;
  screenDyPerSec: number;
}

export interface TrajectoryWaypoint {
  tSec: number;
  pitchXM: number;
  pitchYM: number;
  pitchNx: number;
  pitchNy: number;
  screenX: number;
  screenY: number;
  speedMps: number;
}

export interface InterceptPrediction {
  interceptorId: string;
  trackId: string;
  team: "ours" | "opponent";
  timeToInterceptSec: number;
  interceptPitchXM: number;
  interceptPitchYM: number;
  interceptScreenX: number;
  interceptScreenY: number;
  advantageMarginSec: number; // opponentTime - ourTime (>0 favors us)
}

export interface BallTrajectoryPrediction {
  source: "multi_frame_kinematics" | "action_preview";
  dtSec: number;
  velocity: VelocityVector2D;
  accelerationMps2: Vec2;
  waypoints: TrajectoryWaypoint[];
  predictedStopPitchM: Vec2;
  predictedStopScreen: Vec2;
  intercept: InterceptPrediction | null;
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return (min + max) / 2;
  return Math.max(min, Math.min(max, val));
}

export function vecAdd(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function vecSub(a: Vec2, b: Vec2): Vec2 {
  return { x: a.x - b.x, y: a.y - b.y };
}

export function vecScale(v: Vec2, s: number): Vec2 {
  return { x: v.x * s, y: v.y * s };
}

export function vecDot(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

export function vecCross2D(a: Vec2, b: Vec2): number {
  return a.x * b.y - a.y * b.x;
}

export function vecLength(v: Vec2): number {
  return Math.hypot(v.x, v.y);
}

export function vecNormalize(v: Vec2): Vec2 {
  const len = Math.hypot(v.x, v.y);
  if (len < 1e-6) return { x: 0, y: 0 };
  return { x: v.x / len, y: v.y / len };
}

/**
 * Closest point and perpendicular distance from point P to segment AB in Euclidean space.
 */
export function pointToSegmentMetrics(
  p: Vec2,
  a: Vec2,
  b: Vec2
): { distance: number; t: number; closest: Vec2 } {
  const ab = vecSub(b, a);
  const lenSq = vecDot(ab, ab);
  if (lenSq < 1e-8) {
    return { distance: vecLength(vecSub(p, a)), t: 0, closest: a };
  }
  const t = clamp(vecDot(vecSub(p, a), ab) / lenSq, 0, 1);
  const closest = { x: a.x + ab.x * t, y: a.y + ab.y * t };
  return {
    distance: Math.hypot(p.x - closest.x, p.y - closest.y),
    t,
    closest,
  };
}

/**
 * Extracts a convex/extreme 4-corner quad [Top-Left, Top-Right, Bottom-Right, Bottom-Left]
 * from an arbitrary pitch boundary polygon (with >= 4 vertices), or falls back to a
 * camera-angle-aware trapezoid model when polygon vertices are sparse.
 */
export function extractOrderedPitchQuad(
  polygon?: PitchPoint[],
  cameraAngle: CameraAngle = "broadcast_wide"
): {
  quad: [PitchPoint, PitchPoint, PitchPoint, PitchPoint];
  isFromPolygon: boolean;
} {
  if (polygon && polygon.length >= 4) {
    // Score vertices along the 4 image diagonals to find TL, TR, BR, BL reliably
    // regardless of polygon vertex winding or extra perimeter vertices.
    let tl = polygon[0];
    let tr = polygon[0];
    let br = polygon[0];
    let bl = polygon[0];

    let minSum = Infinity;
    let maxDiffTR = -Infinity;
    let maxSum = -Infinity;
    let minDiffBL = Infinity;

    for (const pt of polygon) {
      const sum = pt.x + pt.y;
      const diff = pt.x - pt.y;
      if (sum < minSum) {
        minSum = sum;
        tl = pt;
      }
      if (diff > maxDiffTR) {
        maxDiffTR = diff;
        tr = pt;
      }
      if (sum > maxSum) {
        maxSum = sum;
        br = pt;
      }
      if (diff < minDiffBL) {
        minDiffBL = diff;
        bl = pt;
      }
    }

    // Ensure non-degenerate quad span
    const topWidth = Math.hypot(tr.x - tl.x, tr.y - tl.y);
    const bottomWidth = Math.hypot(br.x - bl.x, br.y - bl.y);
    const leftHeight = Math.hypot(bl.x - tl.x, bl.y - tl.y);
    const rightHeight = Math.hypot(br.x - tr.x, br.y - tr.y);

    if (
      topWidth > 12 &&
      bottomWidth > 12 &&
      leftHeight > 12 &&
      rightHeight > 12
    ) {
      return {
        quad: [
          { x: clamp(tl.x, 0, 100), y: clamp(tl.y, 0, 100) },
          { x: clamp(tr.x, 0, 100), y: clamp(tr.y, 0, 100) },
          { x: clamp(br.x, 0, 100), y: clamp(br.y, 0, 100) },
          { x: clamp(bl.x, 0, 100), y: clamp(bl.y, 0, 100) },
        ],
        isFromPolygon: true,
      };
    }
  }

  // Camera-angle-aware trapezoid fallback
  if (cameraAngle === "tele_angled") {
    return {
      quad: [
        { x: 14, y: 20 },
        { x: 88, y: 20 },
        { x: 98, y: 94 },
        { x: 2, y: 94 },
      ],
      isFromPolygon: false,
    };
  }
  if (cameraAngle === "goal_line") {
    return {
      quad: [
        { x: 22, y: 18 },
        { x: 78, y: 18 },
        { x: 96, y: 95 },
        { x: 4, y: 95 },
      ],
      isFromPolygon: false,
    };
  }
  return {
    quad: [
      { x: 10, y: 18 },
      { x: 90, y: 18 },
      { x: 97, y: 94 },
      { x: 3, y: 94 },
    ],
    isFromPolygon: false,
  };
}

/**
 * Solves an NxN linear system A * x = b using Gaussian elimination with partial pivoting.
 */
function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, idx) => [...row, b[idx]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(M[col][col]);
    for (let row = col + 1; row < n; row++) {
      const candidate = Math.abs(M[row][col]);
      if (candidate > maxVal) {
        maxVal = candidate;
        pivotRow = row;
      }
    }
    if (maxVal < 1e-10) return null;

    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }

    const pivot = M[col][col];
    for (let j = col; j <= n; j++) {
      M[col][j] /= pivot;
    }

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = M[row][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j <= n; j++) {
        M[row][j] -= factor * M[col][j];
      }
    }
  }

  return M.map((row) => row[n]);
}

/**
 * Computes a 3x3 planar homography matrix H mapping 4 source points -> 4 destination points
 * using normalized Direct Linear Transform (8-DOF inhomogeneous system with h33 = 1).
 */
function computeHomography3x3(
  src: [Vec2, Vec2, Vec2, Vec2],
  dst: [Vec2, Vec2, Vec2, Vec2]
): number[] | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: u, y: v } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }

  const h = solveLinearSystem(A, b);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

function invert3x3(m: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const H = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const invDet = 1 / det;
  return [
    A * invDet,
    D * invDet,
    G * invDet,
    B * invDet,
    E * invDet,
    H * invDet,
    C * invDet,
    F * invDet,
    I * invDet,
  ];
}

export function applyHomography(H: number[], pt: Vec2): Vec2 {
  const w = H[6] * pt.x + H[7] * pt.y + H[8];
  const safeW = Math.abs(w) < 1e-6 ? (w >= 0 ? 1e-6 : -1e-6) : w;
  return {
    x: (H[0] * pt.x + H[1] * pt.y + H[2]) / safeW,
    y: (H[3] * pt.x + H[4] * pt.y + H[5]) / safeW,
  };
}

/**
 * Builds bidirectional projective homography between 16:9 image coordinates [0..100]%
 * and canonical metric FIFA pitch coordinates ([0..105m] x [0..68m]).
 */
export function buildPitchHomography(
  polygon?: PitchPoint[],
  cameraAngle: CameraAngle = "broadcast_wide"
): PitchHomography {
  const { quad, isFromPolygon } = extractOrderedPitchQuad(polygon, cameraAngle);
  const canonicalPitchCorners: [Vec2, Vec2, Vec2, Vec2] = [
    { x: 0, y: 0 },
    { x: PITCH_LENGTH_M, y: 0 },
    { x: PITCH_LENGTH_M, y: PITCH_WIDTH_M },
    { x: 0, y: PITCH_WIDTH_M },
  ];

  const imgToPitch = computeHomography3x3(quad, canonicalPitchCorners);
  const pitchToImg = imgToPitch ? invert3x3(imgToPitch) : null;

  if (imgToPitch && pitchToImg) {
    let errSum = 0;
    for (let i = 0; i < 4; i++) {
      const p = applyHomography(imgToPitch, quad[i]);
      const back = applyHomography(pitchToImg, p);
      errSum += Math.hypot(back.x - quad[i].x, back.y - quad[i].y);
    }
    return {
      imgToPitch,
      pitchToImg,
      imageQuad: quad,
      method: isFromPolygon ? "perspective_dlt" : "trapezoid_fallback",
      residualPct: Number((errSum / 4).toFixed(4)),
    };
  }

  // Degenerate safe affine fallback
  const fallbackScale: number[] = [
    PITCH_LENGTH_M / 100,
    0,
    0,
    0,
    PITCH_WIDTH_M / 100,
    0,
    0,
    0,
    1,
  ];
  const fallbackInv: number[] = [
    100 / PITCH_LENGTH_M,
    0,
    0,
    0,
    100 / PITCH_WIDTH_M,
    0,
    0,
    0,
    1,
  ];
  return {
    imgToPitch: fallbackScale,
    pitchToImg: fallbackInv,
    imageQuad: quad,
    method: "trapezoid_fallback",
    residualPct: 0,
  };
}

/**
 * Returns a player's turf-contact ground point in screen percentage coordinates.
 * Because bounding boxes stand vertically on the grass, bbox.yMax reflects true pitch-plane contact
 * better than torso center y (falling back to player.y when bbox is tight or absent).
 */
export function getPlayerGroundPoint(player: Pick<DetectedPlayer, "x" | "y" | "bbox">): Vec2 {
  if (
    player.bbox &&
    Number.isFinite(player.bbox.yMax) &&
    Number.isFinite(player.bbox.yMin) &&
    player.bbox.yMax - player.bbox.yMin > 2.2
  ) {
    // Blend 85% toward yMax (feet) + 15% body center to stay within turf plane cleanly
    const footY = player.bbox.yMin + (player.bbox.yMax - player.bbox.yMin) * 0.88;
    return {
      x: clamp(player.x, 0, 100),
      y: clamp(footY, 0, 100),
    };
  }
  return {
    x: clamp(player.x, 0, 100),
    y: clamp(player.y, 0, 100),
  };
}

/**
 * Projects a screen-space coordinate (0..100%) to metric FIFA pitch coordinates [0..105m x 0..68m]
 * and normalized [0..1]^2 pitch coordinates.
 */
export function projectScreenToPitch(
  homography: PitchHomography,
  screenX: number,
  screenY: number
): { pitchXM: number; pitchYM: number; pitchNx: number; pitchNy: number } {
  const projected = applyHomography(homography.imgToPitch, {
    x: clamp(screenX, -15, 115),
    y: clamp(screenY, -15, 115),
  });
  const pitchXM = clamp(projected.x, 0, PITCH_LENGTH_M);
  const pitchYM = clamp(projected.y, 0, PITCH_WIDTH_M);
  return {
    pitchXM: Number(pitchXM.toFixed(2)),
    pitchYM: Number(pitchYM.toFixed(2)),
    pitchNx: Number((pitchXM / PITCH_LENGTH_M).toFixed(3)),
    pitchNy: Number((pitchYM / PITCH_WIDTH_M).toFixed(3)),
  };
}

/**
 * Inverse-projects metric FIFA pitch coordinates [0..105m x 0..68m] back onto
 * 16:9 image-space percentage coordinates [0..100]%.
 */
export function projectPitchToScreen(
  homography: PitchHomography,
  pitchXM: number,
  pitchYM: number
): Vec2 {
  const imgPt = applyHomography(homography.pitchToImg, {
    x: clamp(pitchXM, -10, PITCH_LENGTH_M + 10),
    y: clamp(pitchYM, -10, PITCH_WIDTH_M + 10),
  });
  return {
    x: Number(clamp(imgPt.x, 1, 99).toFixed(2)),
    y: Number(clamp(imgPt.y, 1, 99).toFixed(2)),
  };
}

/**
 * Computes true metric distance in meters on the unwarped pitch plane.
 */
export function pitchDistanceMeters(a: Vec2, b: Vec2): number {
  return Number(Math.hypot(b.x - a.x, b.y - a.y).toFixed(2));
}

/**
 * Parses a timestamp string such as "00:02.4" or "Frame 2" into elapsed seconds.
 */
export function parseFrameTimestampSec(label: string | undefined, fallbackIdx: number): number {
  if (!label) return fallbackIdx * 0.5;
  const mmss = label.match(/(\d+):(\d+(?:\.\d+)?)/);
  if (mmss) {
    return Number(mmss[1]) * 60 + Number(mmss[2]);
  }
  const secOnly = label.match(/(\d+(?:\.\d+)?)\s*s\b/i);
  if (secOnly) return Number(secOnly[1]);
  return fallbackIdx * 0.5;
}

/**
 * Computes velocity vector between two pitch-plane observations over dtSec.
 */
export function computeVelocityVector(
  prevPitchM: Vec2,
  currPitchM: Vec2,
  prevScreen: Vec2,
  currScreen: Vec2,
  dtSec: number
): VelocityVector2D {
  const safeDt = Math.max(0.08, dtSec);
  const vx = (currPitchM.x - prevPitchM.x) / safeDt;
  const vy = (currPitchM.y - prevPitchM.y) / safeDt;
  const speedMps = Math.hypot(vx, vy);
  const headingDeg =
    speedMps > 0.05 ? ((Math.atan2(vy, vx) * 180) / Math.PI + 360) % 360 : 0;

  return {
    vx: Number(vx.toFixed(2)),
    vy: Number(vy.toFixed(2)),
    speedMps: Number(speedMps.toFixed(2)),
    headingDeg: Number(headingDeg.toFixed(1)),
    screenDxPerSec: Number(((currScreen.x - prevScreen.x) / safeDt).toFixed(2)),
    screenDyPerSec: Number(((currScreen.y - prevScreen.y) / safeDt).toFixed(2)),
  };
}

/**
 * Simulates rolling ball kinematics with turf deceleration friction:
 * v(t) = max(0, |v0| - mu * t) * dir + 0.5 * a_spin * t^2
 */
export function simulateBallTrajectoryWaypoints(params: {
  homography: PitchHomography;
  startPitchM: Vec2;
  velocityMps: Vec2;
  accelerationMps2?: Vec2;
  horizonSec?: number;
  stepSec?: number;
  frictionMps2?: number;
}): {
  waypoints: TrajectoryWaypoint[];
  stopPitchM: Vec2;
  stopScreen: Vec2;
} {
  const {
    homography,
    startPitchM,
    velocityMps,
    accelerationMps2 = { x: 0, y: 0 },
    horizonSec = 1.4,
    stepSec = 0.2,
    frictionMps2 = TURF_DECEL_MPS2,
  } = params;

  const v0 = Math.hypot(velocityMps.x, velocityMps.y);
  const dir = v0 > 0.05 ? { x: velocityMps.x / v0, y: velocityMps.y / v0 } : { x: 0, y: 0 };

  const waypoints: TrajectoryWaypoint[] = [];
  let px = startPitchM.x;
  let py = startPitchM.y;
  let vx = velocityMps.x;
  let vy = velocityMps.y;

  const steps = Math.max(1, Math.round(horizonSec / stepSec));
  for (let i = 0; i <= steps; i++) {
    const t = Number((i * stepSec).toFixed(2));
    const speed = Math.hypot(vx, vy);
    const clampedX = clamp(px, 0, PITCH_LENGTH_M);
    const clampedY = clamp(py, 0, PITCH_WIDTH_M);
    const scr = projectPitchToScreen(homography, clampedX, clampedY);

    waypoints.push({
      tSec: t,
      pitchXM: Number(clampedX.toFixed(2)),
      pitchYM: Number(clampedY.toFixed(2)),
      pitchNx: Number((clampedX / PITCH_LENGTH_M).toFixed(3)),
      pitchNy: Number((clampedY / PITCH_WIDTH_M).toFixed(3)),
      screenX: scr.x,
      screenY: scr.y,
      speedMps: Number(speed.toFixed(2)),
    });

    if (i < steps) {
      if (speed > 0.05) {
        const curDir = { x: vx / speed, y: vy / speed };
        const nextSpeed = Math.max(0, speed - frictionMps2 * stepSec);
        vx = curDir.x * nextSpeed + accelerationMps2.x * stepSec * 0.25;
        vy = curDir.y * nextSpeed + accelerationMps2.y * stepSec * 0.25;
        const avgVx = (curDir.x * speed + vx) * 0.5;
        const avgVy = (curDir.y * speed + vy) * 0.5;
        px = clamp(px + avgVx * stepSec, 0, PITCH_LENGTH_M);
        py = clamp(py + avgVy * stepSec, 0, PITCH_WIDTH_M);
      } else {
        vx = 0;
        vy = 0;
      }
    }
  }

  // Analytical resting distance under friction v0^2 / (2 * mu)
  const stopDist = v0 > 0.05 ? Math.min(48, (v0 * v0) / (2 * frictionMps2)) : 0;
  const stopPitchM = {
    x: Number(clamp(startPitchM.x + dir.x * stopDist, 0, PITCH_LENGTH_M).toFixed(2)),
    y: Number(clamp(startPitchM.y + dir.y * stopDist, 0, PITCH_WIDTH_M).toFixed(2)),
  };
  const stopScreen = projectPitchToScreen(homography, stopPitchM.x, stopPitchM.y);

  return { waypoints, stopPitchM, stopScreen };
}

/**
 * Predicts which player (ours vs opponent) intercepts the projected ball trajectory first.
 */
export function predictFirstBallIntercept(params: {
  homography: PitchHomography;
  waypoints: TrajectoryWaypoint[];
  players: Array<{
    playerId: string;
    trackId: string;
    team: "ours" | "opponent";
    pitchXM: number;
    pitchYM: number;
    velocity?: VelocityVector2D | null;
  }>;
}): InterceptPrediction | null {
  const { homography, waypoints, players } = params;
  if (waypoints.length < 2 || players.length === 0) return null;

  let bestOur: {
    playerId: string;
    trackId: string;
    time: number;
    wp: TrajectoryWaypoint;
  } | null = null;
  let bestOpp: {
    playerId: string;
    trackId: string;
    time: number;
    wp: TrajectoryWaypoint;
  } | null = null;

  for (const player of players) {
    let playerBestTime = Infinity;
    let playerBestWp: TrajectoryWaypoint | null = null;

    for (const wp of waypoints) {
      if (wp.tSec === 0) continue;
      const vx = player.velocity?.vx ?? 0;
      const vy = player.velocity?.vy ?? 0;
      // Player position shifted partially by current momentum + remaining sprint effort
      const momentumX = player.pitchXM + vx * Math.min(0.45, wp.tSec * 0.45);
      const momentumY = player.pitchYM + vy * Math.min(0.45, wp.tSec * 0.45);
      const distNeeded = Math.hypot(wp.pitchXM - momentumX, wp.pitchYM - momentumY);
      const runTime = distNeeded / DEFAULT_PLAYER_SPRINT_MPS;

      if (runTime <= wp.tSec + 0.12) {
        const interceptT = Math.max(wp.tSec, runTime);
        if (interceptT < playerBestTime) {
          playerBestTime = interceptT;
          playerBestWp = wp;
        }
        break;
      }
    }

    if (playerBestWp) {
      if (player.team === "ours") {
        if (!bestOur || playerBestTime < bestOur.time) {
          bestOur = {
            playerId: player.playerId,
            trackId: player.trackId,
            time: playerBestTime,
            wp: playerBestWp,
          };
        }
      } else {
        if (!bestOpp || playerBestTime < bestOpp.time) {
          bestOpp = {
            playerId: player.playerId,
            trackId: player.trackId,
            time: playerBestTime,
            wp: playerBestWp,
          };
        }
      }
    }
  }

  const winner =
    bestOur && bestOpp
      ? bestOur.time <= bestOpp.time
        ? { ...bestOur, team: "ours" as const }
        : { ...bestOpp, team: "opponent" as const }
      : bestOur
        ? { ...bestOur, team: "ours" as const }
        : bestOpp
          ? { ...bestOpp, team: "opponent" as const }
          : null;

  if (!winner) return null;

  const oppTime = bestOpp ? bestOpp.time : 2.5;
  const ourTime = bestOur ? bestOur.time : 2.5;
  const scr = projectPitchToScreen(homography, winner.wp.pitchXM, winner.wp.pitchYM);

  return {
    interceptorId: winner.playerId,
    trackId: winner.trackId,
    team: winner.team,
    timeToInterceptSec: Number(winner.time.toFixed(2)),
    interceptPitchXM: winner.wp.pitchXM,
    interceptPitchYM: winner.wp.pitchYM,
    interceptScreenX: scr.x,
    interceptScreenY: scr.y,
    advantageMarginSec: Number((oppTime - ourTime).toFixed(2)),
  };
}

/**
 * Solves the quadratic lead-pass intercept point so a pass at speed `passSpeedMps`
 * meets a moving/sprinting teammate in stride along their attacking vector.
 *
 * Equation: |P_t + V_t * t - B|^2 = (v_pass * t)^2
 */
export function solveLeadPassTargetPitchM(params: {
  ballPitchM: Vec2;
  receiverPitchM: Vec2;
  receiverVelocityMps?: Vec2;
  attackDirection: AttackDirection;
  passSpeedMps?: number;
  isThroughPass?: boolean;
}): {
  leadPitchM: Vec2;
  flightTimeSec: number;
} {
  const {
    ballPitchM,
    receiverPitchM,
    receiverVelocityMps,
    attackDirection,
    passSpeedMps = 19.5,
    isThroughPass = true,
  } = params;

  // If receiver velocity is near zero during a through-pass, assume an attacking sprint bias
  let vx = receiverVelocityMps?.x ?? 0;
  let vy = receiverVelocityMps?.y ?? 0;
  if (isThroughPass && Math.hypot(vx, vy) < 1.5) {
    if (attackDirection === "right_to_left") {
      vx = -5.8;
    } else if (attackDirection === "towards_goal") {
      vy = -5.2;
    } else {
      vx = 5.8;
    }
  }

  const dx = receiverPitchM.x - ballPitchM.x;
  const dy = receiverPitchM.y - ballPitchM.y;

  const a = vx * vx + vy * vy - passSpeedMps * passSpeedMps;
  const b = 2 * (dx * vx + dy * vy);
  const c = dx * dx + dy * dy;

  let t = Math.hypot(dx, dy) / passSpeedMps;

  if (Math.abs(a) < 1e-4) {
    if (Math.abs(b) > 1e-4) {
      const candidate = -c / b;
      if (candidate > 0.05 && candidate < 2.5) t = candidate;
    }
  } else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sqrtDisc = Math.sqrt(disc);
      const t1 = (-b - sqrtDisc) / (2 * a);
      const t2 = (-b + sqrtDisc) / (2 * a);
      const positives = [t1, t2].filter((cand) => cand > 0.05 && cand < 2.5);
      if (positives.length > 0) {
        t = Math.min(...positives);
      }
    }
  }

  t = clamp(t, 0.12, 2.5);

  return {
    leadPitchM: {
      x: Number(clamp(receiverPitchM.x + vx * t, 2, PITCH_LENGTH_M - 2).toFixed(2)),
      y: Number(clamp(receiverPitchM.y + vy * t, 2, PITCH_WIDTH_M - 2).toFixed(2)),
    },
    flightTimeSec: Number(t.toFixed(2)),
  };
}

/**
 * Computes full ball trajectory prediction across sequential frames (or falls back
 * to tactical action vector preview when only a single static screenshot exists).
 */
export function computeBallTrajectoryPrediction(params: {
  homography: PitchHomography;
  analysis: DlsAnalysisResult;
  previousAnalysis?: DlsAnalysisResult | null;
  frames?: FrameEntry[];
  activeFrameIndex?: number;
  projectedPlayers?: Array<{
    playerId: string;
    trackId: string;
    team: "ours" | "opponent";
    pitchXM: number;
    pitchYM: number;
    velocity?: VelocityVector2D | null;
  }>;
}): BallTrajectoryPrediction {
  const {
    homography,
    analysis,
    previousAnalysis = null,
    frames = [],
    activeFrameIndex = 0,
    projectedPlayers = [],
  } = params;

  const currBallPitch = projectScreenToPitch(
    homography,
    analysis.ball.x,
    analysis.ball.y
  );

  // Gather chronological ball observations up to activeFrameIndex
  const historyObs: Array<{
    tSec: number;
    pitchM: Vec2;
    screen: Vec2;
  }> = [];

  if (frames.length >= 2) {
    const slice = frames.slice(0, Math.max(1, activeFrameIndex + 1));
    for (let i = 0; i < slice.length; i++) {
      const f = slice[i];
      if (f.status === "done" && f.analysis?.isValidGameplay) {
        const h = buildPitchHomography(
          f.analysis.pitchSegmentation?.polygon,
          f.analysis.pitchSegmentation?.cameraAngle
        );
        const p = projectScreenToPitch(h, f.analysis.ball.x, f.analysis.ball.y);
        historyObs.push({
          tSec: parseFrameTimestampSec(f.timestampLabel, f.frameIndex),
          pitchM: { x: p.pitchXM, y: p.pitchYM },
          screen: { x: f.analysis.ball.x, y: f.analysis.ball.y },
        });
      }
    }
  } else if (previousAnalysis?.isValidGameplay) {
    const prevH = buildPitchHomography(
      previousAnalysis.pitchSegmentation?.polygon,
      previousAnalysis.pitchSegmentation?.cameraAngle
    );
    const prevBall = projectScreenToPitch(
      prevH,
      previousAnalysis.ball.x,
      previousAnalysis.ball.y
    );
    historyObs.push({
      tSec: 0,
      pitchM: { x: prevBall.pitchXM, y: prevBall.pitchYM },
      screen: { x: previousAnalysis.ball.x, y: previousAnalysis.ball.y },
    });
    historyObs.push({
      tSec: 0.5,
      pitchM: { x: currBallPitch.pitchXM, y: currBallPitch.pitchYM },
      screen: { x: analysis.ball.x, y: analysis.ball.y },
    });
  }

  let source: "multi_frame_kinematics" | "action_preview" = "action_preview";
  let dtSec = 0.5;
  let velMps: Vec2 = { x: 0, y: 0 };
  let accelMps2: Vec2 = { x: 0, y: 0 };
  let velocityObj: VelocityVector2D = {
    vx: 0,
    vy: 0,
    speedMps: 0,
    headingDeg: 0,
    screenDxPerSec: 0,
    screenDyPerSec: 0,
  };

  if (historyObs.length >= 2) {
    const prev = historyObs[historyObs.length - 2];
    const curr = historyObs[historyObs.length - 1];
    dtSec = Math.max(0.15, curr.tSec - prev.tSec || 0.5);
    velocityObj = computeVelocityVector(
      prev.pitchM,
      curr.pitchM,
      prev.screen,
      curr.screen,
      dtSec
    );
    velMps = { x: velocityObj.vx, y: velocityObj.vy };
    source = "multi_frame_kinematics";

    if (historyObs.length >= 3) {
      const older = historyObs[historyObs.length - 3];
      const dt1 = Math.max(0.15, prev.tSec - older.tSec || 0.5);
      const prevVel = computeVelocityVector(
        older.pitchM,
        prev.pitchM,
        older.screen,
        prev.screen,
        dt1
      );
      const avgDt = (dt1 + dtSec) * 0.5;
      accelMps2 = {
        x: Number(((velocityObj.vx - prevVel.vx) / avgDt).toFixed(2)),
        y: Number(((velocityObj.vy - prevVel.vy) / avgDt).toFixed(2)),
      };
    }
  } else {
    // Single static frame: project expected ball flight vector along targetCoordinates
    const targetPitch = projectScreenToPitch(
      homography,
      analysis.recommendation.targetCoordinates.toX,
      analysis.recommendation.targetCoordinates.toY
    );
    const deltaX = targetPitch.pitchXM - currBallPitch.pitchXM;
    const deltaY = targetPitch.pitchYM - currBallPitch.pitchYM;
    const distM = Math.hypot(deltaX, deltaY);
    const previewSpeed =
      analysis.recommendation.action === "SHOOT"
        ? 23.0
        : analysis.recommendation.action === "THROUGH_PASS"
          ? 18.5
          : analysis.recommendation.action === "PASS"
            ? 16.5
            : 6.5;

    if (distM > 0.8) {
      velMps = {
        x: (deltaX / distM) * previewSpeed,
        y: (deltaY / distM) * previewSpeed,
      };
      velocityObj = {
        vx: Number(velMps.x.toFixed(2)),
        vy: Number(velMps.y.toFixed(2)),
        speedMps: previewSpeed,
        headingDeg: Number(
          (((Math.atan2(velMps.y, velMps.x) * 180) / Math.PI + 360) % 360).toFixed(1)
        ),
        screenDxPerSec: Number(
          (
            (analysis.recommendation.targetCoordinates.toX - analysis.ball.x) *
            1.4
          ).toFixed(2)
        ),
        screenDyPerSec: Number(
          (
            (analysis.recommendation.targetCoordinates.toY - analysis.ball.y) *
            1.4
          ).toFixed(2)
        ),
      };
    }
  }

  const sim = simulateBallTrajectoryWaypoints({
    homography,
    startPitchM: { x: currBallPitch.pitchXM, y: currBallPitch.pitchYM },
    velocityMps: velMps,
    accelerationMps2: accelMps2,
    horizonSec: 1.2,
    stepSec: 0.2,
  });

  const intercept = predictFirstBallIntercept({
    homography,
    waypoints: sim.waypoints,
    players: projectedPlayers,
  });

  return {
    source,
    dtSec: Number(dtSec.toFixed(2)),
    velocity: velocityObj,
    accelerationMps2: accelMps2,
    waypoints: sim.waypoints,
    predictedStopPitchM: sim.stopPitchM,
    predictedStopScreen: sim.stopScreen,
    intercept,
  };
}
