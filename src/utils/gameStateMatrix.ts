import type {
  DlsAnalysisResult,
  FrameEntry,
  TacticalAction,
} from "../types/dls";
import {
  buildPitchHomography,
  computeBallTrajectoryPrediction,
  computeVelocityVector,
  getPlayerGroundPoint,
  pitchDistanceMeters,
  pointToSegmentMetrics,
  projectPitchToScreen,
  projectScreenToPitch,
  type BallTrajectoryPrediction,
  type PitchHomography,
  type Vec2,
  type VelocityVector2D,
} from "./pitchProjection";

export type LaneOrThreatState =
  | "Ball Carrier"
  | "Open Lane"
  | "Contested Lane"
  | "Marked"
  | "Immediate Press"
  | "Closing"
  | "Recovering";

/**
 * Maps canonical FIFA meters (105m x 68m) into perspective-invariant tactical units `u`
 * calibrated for decision-engine thresholds (<6.2u tight block, <10.5u press, >=14u open grass).
 */
export const METERS_TO_TACTICAL_U = 1.42;

export interface GameStateMatrixRow {
  playerId: string;
  trackId: string;
  team: "ours" | "opponent";
  rawTeam: string;
  role: string;
  label: string;
  x: number;
  y: number;
  groundX: number;
  groundY: number;
  pitchXM: number;
  pitchYM: number;
  pitchNx: number;
  pitchNy: number;
  dxToBall: number;
  dyToBall: number;
  dxPitchM: number;
  dyPitchM: number;
  ballDistanceMeters: number;
  ballDistance: number;
  ballProximityRank: number;
  nearestOpponentDistMeters: number;
  nearestOpponentDist: number;
  nearestTeammateDistMeters: number;
  nearestTeammateDist: number;
  frameDeltaDist: number | null;
  velocity: VelocityVector2D | null;
  projectedPosM: Vec2;
  projectedScreenPos: Vec2;
  markingStatus: string;
  hasBall: boolean;
  isControlled: boolean;
  stateLabel: LaneOrThreatState;
  confidence: number;
}

export interface FrameMatrixSnapshot {
  frameIndex: number;
  timestampLabel: string;
  ballX: number;
  ballY: number;
  ballPitchXM: number;
  ballPitchYM: number;
  ballSpeedMps: number;
  ballCarrier: string;
  nearestOurDist: number;
  nearestOppDist: number;
  openLanesCount: number;
  pressureLevel: string;
  recommendedAction: TacticalAction;
  confidence: number;
}

export interface GameStateMatrix {
  homography: PitchHomography;
  ball: {
    x: number;
    y: number;
    pitchXM: number;
    pitchYM: number;
    pitchNx: number;
    pitchNy: number;
    carrier: string;
    pitchZone: string;
    nearestOurDistMeters: number;
    nearestOppDistMeters: number;
    nearestOurDist: number;
    nearestOppDist: number;
    pressureRatio: number;
  };
  ballTrajectory: BallTrajectoryPrediction;
  teamSummary: {
    oursCount: number;
    opponentCount: number;
    oursCentroid: { x: number; y: number };
    oursCentroidMeters: { x: number; y: number };
    opponentCentroid: { x: number; y: number };
    opponentCentroidMeters: { x: number; y: number };
    oursSpreadMeters: number;
    opponentSpreadMeters: number;
    oursSpread: number;
    opponentSpread: number;
    openPassingLanes: number;
    bestOpenTarget: GameStateMatrixRow | null;
    closestChallenger: GameStateMatrixRow | null;
  };
  rows: GameStateMatrixRow[];
}

// Legacy screen aspect distance helper preserved for quick screen-overlay telemetry
const ASPECT_X_SCALE = 1.6;
const ASPECT_Y_SCALE = 0.9;

export function aspectDistance(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = (x2 - x1) * ASPECT_X_SCALE;
  const dy = (y2 - y1) * ASPECT_Y_SCALE;
  return Number(Math.hypot(dx, dy).toFixed(1));
}

export function buildGameStateMatrix(
  analysis: DlsAnalysisResult,
  previousAnalysis?: DlsAnalysisResult | null,
  frames?: FrameEntry[],
  activeFrameIndex?: number
): GameStateMatrix {
  const homography = buildPitchHomography(
    analysis.pitchSegmentation?.polygon,
    analysis.pitchSegmentation?.cameraAngle || "broadcast_wide"
  );

  const ballX = analysis.ball.x;
  const ballY = analysis.ball.y;
  const ballPitch = projectScreenToPitch(homography, ballX, ballY);

  // Build previous frame pitch-plane track lookup for accurate velocity vectors
  const prevByTrack = new Map<
    string,
    { screen: Vec2; pitchM: Vec2 }
  >();
  if (previousAnalysis?.isValidGameplay) {
    const prevHomography = buildPitchHomography(
      previousAnalysis.pitchSegmentation?.polygon,
      previousAnalysis.pitchSegmentation?.cameraAngle || "broadcast_wide"
    );
    for (const p of previousAnalysis.players) {
      if (p.trackId) {
        const gp = getPlayerGroundPoint(p);
        const proj = projectScreenToPitch(prevHomography, gp.x, gp.y);
        prevByTrack.set(p.trackId, {
          screen: gp,
          pitchM: { x: proj.pitchXM, y: proj.pitchYM },
        });
      }
    }
  }

  const players = analysis.players || [];

  // First project all players onto canonical metric pitch plane
  const projectedList = players.map((p) => {
    const isOurs = p.team === "ours" || p.team === "goalkeeper_ours";
    const gp = getPlayerGroundPoint(p);
    const proj = projectScreenToPitch(homography, gp.x, gp.y);
    return {
      player: p,
      isOurs,
      team: (isOurs ? "ours" : "opponent") as "ours" | "opponent",
      groundX: gp.x,
      groundY: gp.y,
      pitchXM: proj.pitchXM,
      pitchYM: proj.pitchYM,
      pitchNx: proj.pitchNx,
      pitchNy: proj.pitchNy,
    };
  });

  const ourProjected = projectedList.filter((item) => item.isOurs);
  const oppProjected = projectedList.filter((item) => !item.isOurs);

  const draftRows: GameStateMatrixRow[] = projectedList.map((item) => {
    const { player: p, isOurs, team, groundX, groundY, pitchXM, pitchYM } = item;
    const oppList = isOurs ? oppProjected : ourProjected;
    const sameList = (isOurs ? ourProjected : oppProjected).filter(
      (other) => other.player.id !== p.id
    );

    const ballDistanceMeters = pitchDistanceMeters(
      { x: ballPitch.pitchXM, y: ballPitch.pitchYM },
      { x: pitchXM, y: pitchYM }
    );
    const ballDistance = Number(
      (ballDistanceMeters * METERS_TO_TACTICAL_U).toFixed(1)
    );
    const dxToBall = Number((p.x - ballX).toFixed(1));
    const dyToBall = Number((p.y - ballY).toFixed(1));
    const dxPitchM = Number((pitchXM - ballPitch.pitchXM).toFixed(2));
    const dyPitchM = Number((pitchYM - ballPitch.pitchYM).toFixed(2));

    let nearestOpponentDistMeters = 99.9;
    for (const opp of oppList) {
      const dm = pitchDistanceMeters(
        { x: pitchXM, y: pitchYM },
        { x: opp.pitchXM, y: opp.pitchYM }
      );
      if (dm < nearestOpponentDistMeters) nearestOpponentDistMeters = dm;
    }
    const nearestOpponentDist = Number(
      (nearestOpponentDistMeters * METERS_TO_TACTICAL_U).toFixed(1)
    );

    let nearestTeammateDistMeters = 99.9;
    for (const mate of sameList) {
      const dm = pitchDistanceMeters(
        { x: pitchXM, y: pitchYM },
        { x: mate.pitchXM, y: mate.pitchYM }
      );
      if (dm < nearestTeammateDistMeters) nearestTeammateDistMeters = dm;
    }
    const nearestTeammateDist = Number(
      (nearestTeammateDistMeters * METERS_TO_TACTICAL_U).toFixed(1)
    );

    const prevObs = p.trackId ? prevByTrack.get(p.trackId) : undefined;
    const dtSec = 0.5;
    const velocity = prevObs
      ? computeVelocityVector(
          prevObs.pitchM,
          { x: pitchXM, y: pitchYM },
          prevObs.screen,
          { x: groundX, y: groundY },
          dtSec
        )
      : null;

    const frameDeltaDist = prevObs
      ? Number(
          (
            pitchDistanceMeters(prevObs.pitchM, { x: pitchXM, y: pitchYM }) *
            METERS_TO_TACTICAL_U
          ).toFixed(1)
        )
      : null;

    const lookaheadSec = 0.45;
    const projectedPosM = velocity
      ? {
          x: Number(
            Math.max(0, Math.min(105, pitchXM + velocity.vx * lookaheadSec)).toFixed(
              2
            )
          ),
          y: Number(
            Math.max(0, Math.min(68, pitchYM + velocity.vy * lookaheadSec)).toFixed(
              2
            )
          ),
        }
      : { x: pitchXM, y: pitchYM };
    const projectedScreenPos = projectPitchToScreen(
      homography,
      projectedPosM.x,
      projectedPosM.y
    );

    // Passing lane / threat classification in UNWARPED METRIC PITCH COORDINATES
    let stateLabel: LaneOrThreatState;
    if (p.hasBall || ballDistance < 3.5) {
      stateLabel = isOurs ? "Ball Carrier" : "Immediate Press";
    } else if (isOurs) {
      let minLaneObstructionM = 99.9;
      for (const opp of oppProjected) {
        const seg = pointToSegmentMetrics(
          { x: opp.pitchXM, y: opp.pitchYM },
          { x: ballPitch.pitchXM, y: ballPitch.pitchYM },
          { x: pitchXM, y: pitchYM }
        );
        if (seg.distance < minLaneObstructionM) {
          minLaneObstructionM = seg.distance;
        }
      }
      const minLaneObstructionU = minLaneObstructionM * METERS_TO_TACTICAL_U;
      if (nearestOpponentDist < 7.5 || p.markingStatus === "marked") {
        stateLabel = "Marked";
      } else if (minLaneObstructionU < 6.5) {
        stateLabel = "Contested Lane";
      } else {
        stateLabel = "Open Lane";
      }
    } else {
      if (ballDistance < 10) {
        stateLabel = "Immediate Press";
      } else if (ballDistance < 22) {
        stateLabel = "Closing";
      } else {
        stateLabel = "Recovering";
      }
    }

    return {
      playerId: p.id,
      trackId: p.trackId || p.id,
      team,
      rawTeam: p.team,
      role: p.role,
      label: p.label,
      x: Number(p.x.toFixed(1)),
      y: Number(p.y.toFixed(1)),
      groundX: Number(groundX.toFixed(1)),
      groundY: Number(groundY.toFixed(1)),
      pitchXM,
      pitchYM,
      pitchNx: item.pitchNx,
      pitchNy: item.pitchNy,
      dxToBall,
      dyToBall,
      dxPitchM,
      dyPitchM,
      ballDistanceMeters,
      ballDistance,
      ballProximityRank: 0,
      nearestOpponentDistMeters: Number(nearestOpponentDistMeters.toFixed(2)),
      nearestOpponentDist,
      nearestTeammateDistMeters: Number(nearestTeammateDistMeters.toFixed(2)),
      nearestTeammateDist,
      frameDeltaDist,
      velocity,
      projectedPosM,
      projectedScreenPos,
      markingStatus: p.markingStatus,
      hasBall: p.hasBall,
      isControlled: p.isControlled,
      stateLabel,
      confidence: p.confidence ?? 88,
    };
  });

  const sortedRows = [...draftRows]
    .sort((a, b) => a.ballDistance - b.ballDistance)
    .map((row, idx) => ({ ...row, ballProximityRank: idx + 1 }));

  const ourRows = sortedRows.filter((r) => r.team === "ours");
  const oppRows = sortedRows.filter((r) => r.team === "opponent");

  const computeCentroid = (list: GameStateMatrixRow[]) => {
    if (list.length === 0) return { x: 50, y: 50 };
    const sx = list.reduce((acc, r) => acc + r.x, 0);
    const sy = list.reduce((acc, r) => acc + r.y, 0);
    return {
      x: Number((sx / list.length).toFixed(1)),
      y: Number((sy / list.length).toFixed(1)),
    };
  };

  const computeCentroidMeters = (list: GameStateMatrixRow[]) => {
    if (list.length === 0) return { x: 52.5, y: 34 };
    const sx = list.reduce((acc, r) => acc + r.pitchXM, 0);
    const sy = list.reduce((acc, r) => acc + r.pitchYM, 0);
    return {
      x: Number((sx / list.length).toFixed(2)),
      y: Number((sy / list.length).toFixed(2)),
    };
  };

  const computeSpreadMeters = (
    list: GameStateMatrixRow[],
    centroidM: { x: number; y: number }
  ) => {
    if (list.length === 0) return 0;
    const sum = list.reduce(
      (acc, r) =>
        acc + pitchDistanceMeters({ x: r.pitchXM, y: r.pitchYM }, centroidM),
      0
    );
    return Number((sum / list.length).toFixed(2));
  };

  const oursCentroid = computeCentroid(ourRows);
  const opponentCentroid = computeCentroid(oppRows);
  const oursCentroidMeters = computeCentroidMeters(ourRows);
  const opponentCentroidMeters = computeCentroidMeters(oppRows);
  const oursSpreadMeters = computeSpreadMeters(ourRows, oursCentroidMeters);
  const opponentSpreadMeters = computeSpreadMeters(
    oppRows,
    opponentCentroidMeters
  );

  const nearestOurDistMeters =
    ourRows.length > 0 ? ourRows[0].ballDistanceMeters : 99.9;
  const nearestOppDistMeters =
    oppRows.length > 0 ? oppRows[0].ballDistanceMeters : 99.9;
  const nearestOurDist = ourRows.length > 0 ? ourRows[0].ballDistance : 99.9;
  const nearestOppDist = oppRows.length > 0 ? oppRows[0].ballDistance : 99.9;

  const pressureRatio =
    nearestOppDist > 0
      ? Number(Math.min(9.9, Math.max(0.1, 12 / nearestOppDist)).toFixed(2))
      : 1;

  const openTargets = ourRows.filter((r) => r.stateLabel === "Open Lane");
  const bestOpenTarget =
    openTargets.length > 0
      ? [...openTargets].sort(
          (a, b) => b.nearestOpponentDist - a.nearestOpponentDist
        )[0]
      : null;

  const closestChallenger = oppRows.length > 0 ? oppRows[0] : null;

  const ballTrajectory = computeBallTrajectoryPrediction({
    homography,
    analysis,
    previousAnalysis,
    frames,
    activeFrameIndex,
    projectedPlayers: sortedRows.map((r) => ({
      playerId: r.playerId,
      trackId: r.trackId,
      team: r.team,
      pitchXM: r.pitchXM,
      pitchYM: r.pitchYM,
      velocity: r.velocity,
    })),
  });

  return {
    homography,
    ball: {
      x: Number(ballX.toFixed(1)),
      y: Number(ballY.toFixed(1)),
      pitchXM: ballPitch.pitchXM,
      pitchYM: ballPitch.pitchYM,
      pitchNx: ballPitch.pitchNx,
      pitchNy: ballPitch.pitchNy,
      carrier: analysis.ball.carrier,
      pitchZone: analysis.ball.pitchZone,
      nearestOurDistMeters,
      nearestOppDistMeters,
      nearestOurDist,
      nearestOppDist,
      pressureRatio,
    },
    ballTrajectory,
    teamSummary: {
      oursCount: ourRows.length,
      opponentCount: oppRows.length,
      oursCentroid,
      oursCentroidMeters,
      opponentCentroid,
      opponentCentroidMeters,
      oursSpreadMeters,
      opponentSpreadMeters,
      oursSpread: Number(
        (oursSpreadMeters * METERS_TO_TACTICAL_U).toFixed(1)
      ),
      opponentSpread: Number(
        (opponentSpreadMeters * METERS_TO_TACTICAL_U).toFixed(1)
      ),
      openPassingLanes: openTargets.length,
      bestOpenTarget,
      closestChallenger,
    },
    rows: sortedRows,
  };
}

export function buildMultiFrameTimeline(
  frames: FrameEntry[]
): FrameMatrixSnapshot[] {
  const snapshots: FrameMatrixSnapshot[] = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.status !== "done" || !f.analysis || !f.analysis.isValidGameplay) {
      continue;
    }
    const prev =
      i > 0 && frames[i - 1]?.analysis?.isValidGameplay
        ? frames[i - 1].analysis
        : null;
    const matrix = buildGameStateMatrix(f.analysis, prev, frames, i);
    snapshots.push({
      frameIndex: f.frameIndex,
      timestampLabel: f.timestampLabel,
      ballX: matrix.ball.x,
      ballY: matrix.ball.y,
      ballPitchXM: matrix.ball.pitchXM,
      ballPitchYM: matrix.ball.pitchYM,
      ballSpeedMps: matrix.ballTrajectory.velocity.speedMps,
      ballCarrier: matrix.ball.carrier,
      nearestOurDist: matrix.ball.nearestOurDist,
      nearestOppDist: matrix.ball.nearestOppDist,
      openLanesCount: matrix.teamSummary.openPassingLanes,
      pressureLevel: f.analysis.matchSituation.pressureLevel,
      recommendedAction: f.analysis.recommendation.action,
      confidence: f.analysis.recommendation.confidence,
    });
  }
  return snapshots;
}

export function gameStateMatrixToCsv(matrix: GameStateMatrix): string {
  const headers = [
    "rank",
    "trackId",
    "team",
    "role",
    "label",
    "x_pct",
    "y_pct",
    "pitch_x_m",
    "pitch_y_m",
    "pitch_nx",
    "pitch_ny",
    "dx_ball",
    "dy_ball",
    "ball_dist_m",
    "ball_dist_u",
    "nearest_opp_dist_m",
    "speed_mps",
    "state",
    "confidence",
  ];
  const lines = [headers.join(",")];
  for (const r of matrix.rows) {
    lines.push(
      [
        r.ballProximityRank,
        r.trackId,
        r.team,
        r.role,
        `"${r.label.replace(/"/g, '""')}"`,
        r.x,
        r.y,
        r.pitchXM,
        r.pitchYM,
        r.pitchNx,
        r.pitchNy,
        r.dxToBall,
        r.dyToBall,
        r.ballDistanceMeters,
        r.ballDistance,
        r.nearestOpponentDistMeters,
        r.velocity ? r.velocity.speedMps : "",
        `"${r.stateLabel}"`,
        r.confidence,
      ].join(",")
    );
  }
  return lines.join("\n");
}
