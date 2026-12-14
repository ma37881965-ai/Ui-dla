import type {
  AttackDirection,
  DlsAnalysisResult,
  FrameEntry,
  TacticalAction,
} from "../types/dls";
import {
  buildGameStateMatrix,
  type GameStateMatrix,
  type GameStateMatrixRow,
} from "./gameStateMatrix";
import {
  PITCH_LENGTH_M,
  PITCH_WIDTH_M,
  pitchDistanceMeters,
  projectPitchToScreen,
  solveLeadPassTargetPitchM,
  type PitchHomography,
} from "./pitchProjection";

export type TacticalStrategyId =
  | "balanced"
  | "high_press"
  | "possession"
  | "counter_attack";

export type GameFlowStateId =
  | "OUT_OF_PLAY_OR_SET_PIECE"
  | "DEFENSIVE_EMERGENCY"
  | "MID_BLOCK_CONTAIN"
  | "HIGH_PRESS_TRAP"
  | "COUNTER_TRANSITION"
  | "BUILD_UP_PROGRESSION"
  | "FINAL_THIRD_CREATION"
  | "SHOOTING_WINDOW";

export interface TacticalStrategyProfile {
  id: TacticalStrategyId;
  label: string;
  labelBn: string;
  description: string;
}

export const TACTICAL_STRATEGIES: Record<
  TacticalStrategyId,
  TacticalStrategyProfile
> = {
  balanced: {
    id: "balanced",
    label: "Balanced 4-3-3",
    labelBn: "ব্যালেন্সড",
    description: "Adaptive pitch control across build-up, wide runs, and compact defending.",
  },
  high_press: {
    id: "high_press",
    label: "High Press",
    labelBn: "হাই প্রেস",
    description: "Aggressive pressing traps in midfield/final third and rapid vertical release.",
  },
  possession: {
    id: "possession",
    label: "Possession Control",
    labelBn: "পজেশন কন্ট্রোল",
    description: "Prioritizes safe ground passing triangles and high-percentage box shots.",
  },
  counter_attack: {
    id: "counter_attack",
    label: "Counter Attack",
    labelBn: "কাউন্টার অ্যাটাক",
    description: "Exploits forward runners with early through balls and sprint carries on turnovers.",
  },
};

export interface GameFlowStateDefinition {
  id: GameFlowStateId;
  label: string;
  labelBn: string;
  phaseCategory: "defense" | "transition" | "attack" | "set_piece";
  directive: string;
  directiveBn: string;
  allowedNextStates: GameFlowStateId[];
}

export const GAME_FLOW_STATES: Record<
  GameFlowStateId,
  GameFlowStateDefinition
> = {
  OUT_OF_PLAY_OR_SET_PIECE: {
    id: "OUT_OF_PLAY_OR_SET_PIECE",
    label: "Set Piece / Restart",
    labelBn: "সেট পিস / রিস্টার্ট",
    phaseCategory: "set_piece",
    directive: "Identify open receiver or direct target before restarting play.",
    directiveBn: "সেট-পিস নেওয়ার আগে ফাঁকা সতীর্থ বা গোলের কোণা নির্বাচন করুন।",
    allowedNextStates: [
      "BUILD_UP_PROGRESSION",
      "FINAL_THIRD_CREATION",
      "SHOOTING_WINDOW",
      "MID_BLOCK_CONTAIN",
    ],
  },
  DEFENSIVE_EMERGENCY: {
    id: "DEFENSIVE_EMERGENCY",
    label: "Defensive Box Block",
    labelBn: "বক্স ডিফেন্স অ্যালার্ট",
    phaseCategory: "defense",
    directive: "Protect central box corridor, delay shooter, and switch with C.",
    directiveBn: "বক্সের সামনে শট ও থ্রু-পাসের রাস্তা ঢেকে ডিফেন্ডার সুইচ করুন।",
    allowedNextStates: [
      "MID_BLOCK_CONTAIN",
      "COUNTER_TRANSITION",
      "OUT_OF_PLAY_OR_SET_PIECE",
    ],
  },
  MID_BLOCK_CONTAIN: {
    id: "MID_BLOCK_CONTAIN",
    label: "Mid-Block Contain",
    labelBn: "মিড-ব্লক কনটেইন",
    phaseCategory: "defense",
    directive: "Cut central passing lanes and force opponent wide.",
    directiveBn: "মাঝমাঠের পাসিং লেন বন্ধ করে প্রতিপক্ষকে সাইডলাইনের দিকে ঠেলুন।",
    allowedNextStates: [
      "DEFENSIVE_EMERGENCY",
      "HIGH_PRESS_TRAP",
      "COUNTER_TRANSITION",
      "BUILD_UP_PROGRESSION",
    ],
  },
  HIGH_PRESS_TRAP: {
    id: "HIGH_PRESS_TRAP",
    label: "High Press Trap",
    labelBn: "হাই প্রেস ট্র্যাপ",
    phaseCategory: "defense",
    directive: "Press ball carrier immediately in advanced zones to force turnover.",
    directiveBn: "উপরের দিকে দ্রুত B চেপে প্রেস করে বল কেড়ে নেওয়ার চেষ্টা করুন।",
    allowedNextStates: [
      "COUNTER_TRANSITION",
      "SHOOTING_WINDOW",
      "MID_BLOCK_CONTAIN",
    ],
  },
  COUNTER_TRANSITION: {
    id: "COUNTER_TRANSITION",
    label: "Counter Transition",
    labelBn: "কাউন্টার ট্রানজিশন",
    phaseCategory: "transition",
    directive: "Exploit disorganised defense immediately via forward through-ball or sprint carry.",
    directiveBn: "বল জিতে নেওয়ার সাথে সাথে প্রতিপক্ষ গুছিয়ে নেওয়ার আগে দ্রুত সামনে আক্রমণ করুন।",
    allowedNextStates: [
      "FINAL_THIRD_CREATION",
      "SHOOTING_WINDOW",
      "BUILD_UP_PROGRESSION",
      "MID_BLOCK_CONTAIN",
    ],
  },
  BUILD_UP_PROGRESSION: {
    id: "BUILD_UP_PROGRESSION",
    label: "Build-Up Progression",
    labelBn: "বিল্ড-আপ প্রোগ্রেশন",
    phaseCategory: "attack",
    directive: "Bypass the first press line via open ground passes or progressive carry.",
    directiveBn: "নিরাপদ শর্ট পাস বা ড্রিবলিংয়ের মাধ্যমে প্রতিপক্ষের প্রথম প্রেস ভাঙুন।",
    allowedNextStates: [
      "FINAL_THIRD_CREATION",
      "COUNTER_TRANSITION",
      "MID_BLOCK_CONTAIN",
    ],
  },
  FINAL_THIRD_CREATION: {
    id: "FINAL_THIRD_CREATION",
    label: "Final Third Creation",
    labelBn: "ফাইনাল থার্ড ক্রিয়েশন",
    phaseCategory: "attack",
    directive: "Unlock the back line with a timed through ball or cutback angle.",
    directiveBn: "বক্সের কাছে থ্রু পাস বা উইং দিয়ে ভেতরে ঢুকে গোলের সুযোগ তৈরি করুন।",
    allowedNextStates: [
      "SHOOTING_WINDOW",
      "BUILD_UP_PROGRESSION",
      "HIGH_PRESS_TRAP",
      "MID_BLOCK_CONTAIN",
    ],
  },
  SHOOTING_WINDOW: {
    id: "SHOOTING_WINDOW",
    label: "Shooting Window",
    labelBn: "শুটিং উইন্ডো",
    phaseCategory: "attack",
    directive: "Strike away from the goalkeeper or lay off a square pass if blocked.",
    directiveBn: "গোলকিপারের বিপরীত কোণায় শট নিন, অথবা ব্লক থাকলে পাশে পাস দিন।",
    allowedNextStates: [
      "OUT_OF_PLAY_OR_SET_PIECE",
      "HIGH_PRESS_TRAP",
      "FINAL_THIRD_CREATION",
    ],
  },
};

export interface DecisionTreeStep {
  nodeId: string;
  depth: number;
  question: string;
  measuredFact: string;
  branchTaken: "YES" | "NO" | "LEAF";
  outcomeNote: string;
}

export interface StateMachineEvaluation {
  strategyId: TacticalStrategyId;
  strategyLabel: string;
  previousState: GameFlowStateId | null;
  currentState: GameFlowStateId;
  stateLabel: string;
  stateLabelBn: string;
  phaseCategory: "defense" | "transition" | "attack" | "set_piece";
  directive: string;
  directiveBn: string;
  transitionTrigger: string;
  allowedNextStates: Array<{
    id: GameFlowStateId;
    label: string;
  }>;
  stateTimelineSteps: GameFlowStateId[];
}

export interface DecisionTreeEvaluation {
  rootId: string;
  selectedLeafId: string;
  selectedLeafLabel: string;
  recommendedAction: TacticalAction;
  recommendedSubType: string;
  path: DecisionTreeStep[];
}

export interface DecisionConditionCheck {
  id: string;
  factor:
    | "Opponent Distance"
    | "Teammate Availability"
    | "Pitch Control"
    | "Possession"
    | "Shot Window"
    | "FSM Phase & Strategy";
  measuredValue: string;
  thresholdRule: string;
  status: "Triggered" | "Favorable" | "Blocked" | "Neutral";
  mappedBias: string;
}

export interface ActionScoreBreakdown {
  action: TacticalAction;
  label: string;
  subType: string;
  dlsButtonHint: string;
  score: number;
  reasons: string[];
}

export interface DecisionEngineResult {
  primaryAction: TacticalAction;
  secondaryAction: TacticalAction;
  primaryLabel: string;
  primarySubType: string;
  dlsButtonHint: string;
  confidence: number;
  pitchControlPct: number;
  attackProgressPct: number;
  inShootingZone: boolean;
  targetCoordinates: {
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
  };
  targetPlayer: {
    playerId: string;
    trackId: string;
    label: string;
    role: string;
    ballDistance: number;
    nearestOpponentDist: number;
  } | null;
  signals: {
    nearestOppDist: number;
    nearestOurDist: number;
    openPassingLanes: number;
    contestedPassingLanes: number;
    forwardRunnersCount: number;
    ballCarrier: string;
  };
  stateMachine: StateMachineEvaluation;
  decisionTree: DecisionTreeEvaluation;
  conditions: DecisionConditionCheck[];
  actionScores: ActionScoreBreakdown[];
  projectionMetrics?: {
    homographyMethod: "perspective_dlt" | "trapezoid_fallback";
    homographyResidualPct: number;
    ballPitchXM: number;
    ballPitchYM: number;
    ballSpeedMps: number;
    trajectorySource: "multi_frame_kinematics" | "action_preview";
    interceptTrackId: string | null;
    interceptTeam: "ours" | "opponent" | null;
    interceptTimeSec: number | null;
  };
  rationaleEn: string;
  rationaleBn: string;
  matchesVisionAction: boolean;
}

export interface FrameFlowTraceEntry {
  frameIndex: number;
  timestampLabel: string;
  stateId: GameFlowStateId;
  stateLabel: string;
  transitionTrigger: string;
  leafId: string;
  action: TacticalAction;
  confidence: number;
}

function clamp(val: number, min = 2, max = 98): number {
  if (!Number.isFinite(val)) return 50;
  return Math.max(min, Math.min(max, Number(val.toFixed(1))));
}

function computePitchControlPct(matrix: GameStateMatrix): number {
  const ours = matrix.rows.filter((r) => r.team === "ours");
  const opps = matrix.rows.filter((r) => r.team === "opponent");
  if (ours.length === 0 && opps.length === 0) return 50;
  if (ours.length === 0) return 10;
  if (opps.length === 0) return 90;

  let ourCells = 0;
  const cols = 10;
  const rows = 6;
  const totalCells = cols * rows;

  for (let c = 0; c < cols; c++) {
    const gxM = ((c + 0.5) / cols) * PITCH_LENGTH_M;
    for (let r = 0; r < rows; r++) {
      const gyM = ((r + 0.5) / rows) * PITCH_WIDTH_M;

      let minOur = 999;
      for (const p of ours) {
        const d = pitchDistanceMeters(
          { x: p.pitchXM, y: p.pitchYM },
          { x: gxM, y: gyM }
        );
        if (d < minOur) minOur = d;
      }

      let minOpp = 999;
      for (const p of opps) {
        const d = pitchDistanceMeters(
          { x: p.pitchXM, y: p.pitchYM },
          { x: gxM, y: gyM }
        );
        if (d < minOpp) minOpp = d;
      }

      if (minOur <= minOpp) {
        ourCells += 1;
      }
    }
  }

  return Math.round((ourCells / totalCells) * 100);
}

function computeAttackProgress(
  nx: number,
  ny: number,
  direction: AttackDirection
): number {
  if (direction === "right_to_left") {
    return clamp((1 - nx) * 100, 0, 100);
  }
  if (direction === "towards_goal") {
    return clamp((1 - ny) * 100, 0, 100);
  }
  return clamp(nx * 100, 0, 100);
}

function isPlayerAhead(
  player: GameStateMatrixRow,
  ballNx: number,
  ballNy: number,
  direction: AttackDirection
): boolean {
  if (direction === "right_to_left") {
    return player.pitchNx < ballNx - 0.06;
  }
  if (direction === "towards_goal") {
    return player.pitchNy < ballNy - 0.06;
  }
  return player.pitchNx > ballNx + 0.06;
}

function computeGoalTarget(
  ballPitchXM: number,
  ballPitchYM: number,
  direction: AttackDirection,
  homography: PitchHomography
): { toX: number; toY: number } {
  // Aim toward far corner of 7.32m FIFA goalmouth (y = 30.34m .. 37.66m)
  const targetGoalY =
    ballPitchYM <= PITCH_WIDTH_M / 2 ? 36.8 : 31.2;
  let goalPitch = { x: PITCH_LENGTH_M - 0.5, y: targetGoalY };
  if (direction === "right_to_left") {
    goalPitch = { x: 0.5, y: targetGoalY };
  } else if (direction === "towards_goal") {
    const targetGoalX =
      ballPitchXM <= PITCH_LENGTH_M / 2
        ? PITCH_LENGTH_M * 0.52
        : PITCH_LENGTH_M * 0.48;
    goalPitch = { x: targetGoalX, y: 0.5 };
  }
  const scr = projectPitchToScreen(homography, goalPitch.x, goalPitch.y);
  return { toX: clamp(scr.x, 3, 97), toY: clamp(scr.y, 10, 92) };
}

function computeLeadPoint(
  ballPitchXM: number,
  ballPitchYM: number,
  player: GameStateMatrixRow,
  direction: AttackDirection,
  homography: PitchHomography
): { toX: number; toY: number } {
  const { leadPitchM } = solveLeadPassTargetPitchM({
    ballPitchM: { x: ballPitchXM, y: ballPitchYM },
    receiverPitchM: { x: player.pitchXM, y: player.pitchYM },
    receiverVelocityMps: player.velocity
      ? { x: player.velocity.vx, y: player.velocity.vy }
      : undefined,
    attackDirection: direction,
    passSpeedMps: 19.5,
    isThroughPass: true,
  });
  const scr = projectPitchToScreen(homography, leadPitchM.x, leadPitchM.y);
  return { toX: clamp(scr.x, 4, 96), toY: clamp(scr.y, 10, 92) };
}

function classifySingleFrameFlowState(params: {
  analysis: DlsAnalysisResult;
  carrier: string;
  nearestOppDist: number;
  nearestOurDist: number;
  attackProgressPct: number;
  inShootingZone: boolean;
  strategy: TacticalStrategyId;
  previousState: GameFlowStateId | null;
}): { stateId: GameFlowStateId; trigger: string } {
  const {
    analysis,
    carrier,
    nearestOppDist,
    nearestOurDist,
    attackProgressPct,
    inShootingZone,
    strategy,
    previousState,
  } = params;

  if (!analysis.isValidGameplay || analysis.matchSituation?.phase === "set_piece") {
    return {
      stateId: "OUT_OF_PLAY_OR_SET_PIECE",
      trigger:
        analysis.matchSituation?.phase === "set_piece"
          ? "Set-piece formation detected in frame"
          : "Non-active gameplay restart frame",
    };
  }

  const oppControlsBall =
    carrier === "opponent" ||
    (carrier === "loose" && nearestOppDist + 1.0 < nearestOurDist);

  if (oppControlsBall) {
    if (attackProgressPct < 36) {
      return {
        stateId: "DEFENSIVE_EMERGENCY",
        trigger: `Opponent possession inside defensive third (${attackProgressPct}% depth)`,
      };
    }
    const trapDepth = strategy === "high_press" ? 56 : 68;
    if (attackProgressPct >= trapDepth) {
      return {
        stateId: "HIGH_PRESS_TRAP",
        trigger: `Opponent holding ball at ${attackProgressPct}% depth (${TACTICAL_STRATEGIES[strategy].label} press trigger)`,
      };
    }
    return {
      stateId: "MID_BLOCK_CONTAIN",
      trigger: `Opponent possession in midfield corridor (${attackProgressPct}% depth)`,
    };
  }

  // Our team has possession or wins the loose ball
  const prevWasDefense =
    previousState === "DEFENSIVE_EMERGENCY" ||
    previousState === "MID_BLOCK_CONTAIN" ||
    previousState === "HIGH_PRESS_TRAP";

  if (inShootingZone) {
    return {
      stateId: "SHOOTING_WINDOW",
      trigger: `Ball entered central shooting corridor (${attackProgressPct}% depth)`,
    };
  }

  if (
    prevWasDefense ||
    analysis.matchSituation?.phase === "counter_attack" ||
    (strategy === "counter_attack" && attackProgressPct >= 30 && attackProgressPct <= 72)
  ) {
    return {
      stateId: "COUNTER_TRANSITION",
      trigger: prevWasDefense
        ? "Possession regained from defensive state → Counter transition"
        : "Fast break transition window detected",
    };
  }

  if (attackProgressPct >= 52) {
    return {
      stateId: "FINAL_THIRD_CREATION",
      trigger: `Attack progressed to final third (${attackProgressPct}% depth)`,
    };
  }

  return {
    stateId: "BUILD_UP_PROGRESSION",
    trigger: `Controlled build-up from deep/midfield (${attackProgressPct}% depth)`,
  };
}

function evaluateDecisionTree(params: {
  flowState: GameFlowStateId;
  strategy: TacticalStrategyId;
  carrier: string;
  nearestOppDist: number;
  nearestOurDist: number;
  attackProgressPct: number;
  pitchControlPct: number;
  inShootingZone: boolean;
  openTargetsCount: number;
  forwardRunnersCount: number;
  bestForwardRunner: GameStateMatrixRow | null;
  bestGroundTarget: GameStateMatrixRow | null;
}): DecisionTreeEvaluation {
  const path: DecisionTreeStep[] = [];
  const oppControlsBall =
    params.carrier === "opponent" ||
    (params.carrier === "loose" &&
      params.nearestOppDist + 1.0 < params.nearestOurDist);

  // Root: Possession Gate
  path.push({
    nodeId: "node-possession",
    depth: 0,
    question: "Does our team hold possession or win the loose-ball race?",
    measuredFact: `carrier=${params.carrier}, ourDist=${params.nearestOurDist}u, oppDist=${params.nearestOppDist}u`,
    branchTaken: oppControlsBall ? "NO" : "YES",
    outcomeNote: oppControlsBall
      ? "Enter Defensive Decision Subtree"
      : "Enter Attacking Decision Subtree",
  });

  if (oppControlsBall) {
    const inDangerZone = params.attackProgressPct < 36;
    path.push({
      nodeId: "node-def-zone",
      depth: 1,
      question: "Is opponent threat inside our defensive third (<36% depth)?",
      measuredFact: `depth=${params.attackProgressPct}%`,
      branchTaken: inDangerZone ? "YES" : "NO",
      outcomeNote: inDangerZone
        ? "Critical Box Protection"
        : "Check High-Press Trigger",
    });

    if (inDangerZone) {
      path.push({
        nodeId: "leaf-def-emergency",
        depth: 2,
        question: "Leaf Strategy: Defensive Box Block",
        measuredFact: `nearestOpp=${params.nearestOppDist}u`,
        branchTaken: "LEAF",
        outcomeNote: "Select DEFEND (Switch C + Delay Central Shot)",
      });
      return {
        rootId: "node-possession",
        selectedLeafId: "leaf-def-emergency",
        selectedLeafLabel: "Defensive Box Block",
        recommendedAction: "DEFEND",
        recommendedSubType: "Box Delay & Lane Block",
        path,
      };
    }

    const highTrap =
      params.flowState === "HIGH_PRESS_TRAP" ||
      params.strategy === "high_press";
    path.push({
      nodeId: "node-def-press",
      depth: 2,
      question: "Is High-Press Trap active (advanced zone or High Press strategy)?",
      measuredFact: `state=${params.flowState}, strategy=${params.strategy}`,
      branchTaken: highTrap ? "YES" : "NO",
      outcomeNote: highTrap
        ? "Select DEFEND (Aggressive High Press)"
        : "Select DEFEND (Mid-Block Contain)",
    });

    const leafId = highTrap ? "leaf-high-press" : "leaf-mid-contain";
    path.push({
      nodeId: leafId,
      depth: 3,
      question: highTrap
        ? "Leaf Strategy: Aggressive High-Press Trap"
        : "Leaf Strategy: Structured Mid-Block Containment",
      measuredFact: `pitchControl=${params.pitchControlPct}%`,
      branchTaken: "LEAF",
      outcomeNote: highTrap
        ? "Press carrier immediately with B + switch C"
        : "Cut central passing corridor and hold shape",
    });

    return {
      rootId: "node-possession",
      selectedLeafId: leafId,
      selectedLeafLabel: highTrap
        ? "High-Press Turnover Trap"
        : "Mid-Block Passing Lane Contain",
      recommendedAction: "DEFEND",
      recommendedSubType: highTrap
        ? "Aggressive High Press"
        : "Contain & Cut Lane",
      path,
    };
  }

  // Attacking Subtree -> Shooting Window Gate
  path.push({
    nodeId: "node-shot-window",
    depth: 1,
    question: "Is ball inside Shooting Window (>=68% depth / box + central angle)?",
    measuredFact: `inShootingZone=${params.inShootingZone}, depth=${params.attackProgressPct}%`,
    branchTaken: params.inShootingZone ? "YES" : "NO",
    outcomeNote: params.inShootingZone
      ? "Evaluate Shot Clearance"
      : "Evaluate Opponent Press Pressure",
  });

  if (params.inShootingZone) {
    const hasUnmarkedLayoffTarget =
      params.openTargetsCount > 0 ||
      (Boolean(params.bestGroundTarget) &&
        params.bestGroundTarget!.nearestOpponentDist >= 9.0);
    const clearShotWindow =
      params.nearestOppDist >= 6.2 || !hasUnmarkedLayoffTarget;
    path.push({
      nodeId: "node-shot-clear",
      depth: 2,
      question: "Is shooting corridor clear (>=6.2u defender gap) or no unmarked layoff?",
      measuredFact: `nearestOpp=${params.nearestOppDist}u, openTargets=${params.openTargetsCount}, layoffClear=${params.bestGroundTarget?.nearestOpponentDist ?? 0}u`,
      branchTaken: clearShotWindow ? "YES" : "NO",
      outcomeNote: clearShotWindow
        ? "Clear Shot Window"
        : "Tight Block — Look for Square Assist",
    });

    if (clearShotWindow) {
      path.push({
        nodeId: "leaf-prime-finish",
        depth: 3,
        question: "Leaf Strategy: Prime Box Finish",
        measuredFact: `depth=${params.attackProgressPct}%, clearance=${params.nearestOppDist}u`,
        branchTaken: "LEAF",
        outcomeNote: "Select SHOOT (Charged A away from GK)",
      });
      return {
        rootId: "node-possession",
        selectedLeafId: "leaf-prime-finish",
        selectedLeafLabel: "Prime Box Finish",
        recommendedAction: "SHOOT",
        recommendedSubType: "Power / Finesse Shot",
        path,
      };
    }

    path.push({
      nodeId: "leaf-square-assist",
      depth: 3,
      question: "Leaf Strategy: Square Box Layoff",
      measuredFact: `target=${params.bestGroundTarget?.trackId ?? "teammate"} (${params.bestGroundTarget?.nearestOpponentDist ?? 0}u free)`,
      branchTaken: "LEAF",
      outcomeNote: "Select PASS (Unmarked box layoff avoids block)",
    });
    return {
      rootId: "node-possession",
      selectedLeafId: "leaf-square-assist",
      selectedLeafLabel: "Square Box Assist",
      recommendedAction: "PASS",
      recommendedSubType: "Box Layoff Pass",
      path,
    };
  }

  // Opponent Press Gate
  const underPress = params.nearestOppDist < 10.5;
  path.push({
    nodeId: "node-pressure-gate",
    depth: 2,
    question: "Is opponent pressing closely (<10.5u to ball)?",
    measuredFact: `nearestOpp=${params.nearestOppDist}u`,
    branchTaken: underPress ? "YES" : "NO",
    outcomeNote: underPress
      ? "Need Quick Escape Action"
      : "Evaluate Forward Runner & Carry Space",
  });

  if (underPress) {
    const canSpringRunner =
      Boolean(params.bestForwardRunner) &&
      (params.bestForwardRunner!.stateLabel === "Open Lane" ||
        params.strategy === "counter_attack") &&
      params.bestForwardRunner!.nearestOpponentDist >= 9.0;

    path.push({
      nodeId: "node-press-forward",
      depth: 3,
      question: "Can a vertical through-ball beat the press to an unmarked forward runner?",
      measuredFact: `runners=${params.forwardRunnersCount}, bestClearance=${params.bestForwardRunner?.nearestOpponentDist ?? 0}u`,
      branchTaken: canSpringRunner ? "YES" : "NO",
      outcomeNote: canSpringRunner
        ? "Beat Press Vertically"
        : "Check Safe Ground Outlet",
    });

    if (canSpringRunner) {
      path.push({
        nodeId: "leaf-press-through",
        depth: 4,
        question: "Leaf Strategy: Press-Breaking Through Ball",
        measuredFact: `runner=${params.bestForwardRunner!.trackId}`,
        branchTaken: "LEAF",
        outcomeNote: "Select THROUGH_PASS into advanced space",
      });
      return {
        rootId: "node-possession",
        selectedLeafId: "leaf-press-through",
        selectedLeafLabel: "Press-Breaking Through Ball",
        recommendedAction: "THROUGH_PASS",
        recommendedSubType: "Through Ball",
        path,
      };
    }

    const hasGroundOutlet =
      params.openTargetsCount >= 1 ||
      (Boolean(params.bestGroundTarget) &&
        params.bestGroundTarget!.nearestOpponentDist >= 9.0);
    path.push({
      nodeId: "node-open-ground",
      depth: 4,
      question: "Is at least one open ground passing lane available?",
      measuredFact: `openLanes=${params.openTargetsCount}, bestClearance=${params.bestGroundTarget?.nearestOpponentDist ?? 0}u`,
      branchTaken: hasGroundOutlet ? "YES" : "NO",
      outcomeNote: hasGroundOutlet
        ? "Release Quick Ground Pass"
        : "Shield & Turn Into Space",
    });

    const leafId = hasGroundOutlet ? "leaf-quick-pass" : "leaf-shield-turn";
    path.push({
      nodeId: leafId,
      depth: 5,
      question: hasGroundOutlet
        ? "Leaf Strategy: One-Touch Press Escape"
        : "Leaf Strategy: Tight-Space Shield Carry",
      measuredFact: hasGroundOutlet
        ? `target=${params.bestGroundTarget?.trackId ?? "open mate"}`
        : `openLanes=0`,
      branchTaken: "LEAF",
      outcomeNote: hasGroundOutlet
        ? "Select PASS (Tap B to free teammate)"
        : "Select DRIBBLE (Turn away from press)",
    });

    return {
      rootId: "node-possession",
      selectedLeafId: leafId,
      selectedLeafLabel: hasGroundOutlet
        ? "One-Touch Ground Exit"
        : "Press-Escape Shield Carry",
      recommendedAction: hasGroundOutlet ? "PASS" : "DRIBBLE",
      recommendedSubType: hasGroundOutlet ? "Ground Pass" : "Evade & Carry",
      path,
    };
  }

  // Unpressured (>= 10.5u) -> Counter / Forward Runner Gate
  const hasGoodThroughRunner =
    Boolean(params.bestForwardRunner) &&
    (params.bestForwardRunner!.stateLabel === "Open Lane" ||
      params.flowState === "COUNTER_TRANSITION" ||
      params.strategy === "counter_attack") &&
    params.bestForwardRunner!.nearestOpponentDist >= 7.5 &&
    params.strategy !== "possession";

  path.push({
    nodeId: "node-transition-run",
    depth: 3,
    question: "Is a forward runner attacking open space ahead of the ball?",
    measuredFact: `runners=${params.forwardRunnersCount}, flow=${params.flowState}, strategy=${params.strategy}`,
    branchTaken: hasGoodThroughRunner ? "YES" : "NO",
    outcomeNote: hasGoodThroughRunner
      ? "Trigger Through-Ball Break"
      : "Check Progressive Dribble Space",
  });

  if (hasGoodThroughRunner) {
    path.push({
      nodeId: "leaf-through-breakaway",
      depth: 4,
      question: "Leaf Strategy: Forward Runner Through Ball",
      measuredFact: `runner=${params.bestForwardRunner!.trackId} (${params.bestForwardRunner!.nearestOpponentDist}u free)`,
      branchTaken: "LEAF",
      outcomeNote: "Select THROUGH_PASS (Lead pass into stride)",
    });
    return {
      rootId: "node-possession",
      selectedLeafId: "leaf-through-breakaway",
      selectedLeafLabel: "Through-Ball Breakaway",
      recommendedAction: "THROUGH_PASS",
      recommendedSubType: "Through Ball",
      path,
    };
  }

  const openCarryRoom =
    params.nearestOppDist >= 14.0 &&
    (params.pitchControlPct >= 46 || params.openTargetsCount === 0) &&
    params.strategy !== "possession";

  path.push({
    nodeId: "node-open-space",
    depth: 4,
    question: "Is open grass ahead (>=14.0u clearance) with territorial control?",
    measuredFact: `oppDist=${params.nearestOppDist}u, pitchControl=${params.pitchControlPct}%`,
    branchTaken: openCarryRoom ? "YES" : "NO",
    outcomeNote: openCarryRoom
      ? "Advance Ball via Dribble"
      : "Maintain Tempo via Ground Pass",
  });

  const leafId = openCarryRoom ? "leaf-progressive-carry" : "leaf-tempo-recycle";
  path.push({
    nodeId: leafId,
    depth: 5,
    question: openCarryRoom
      ? "Leaf Strategy: Progressive Sprint Carry"
      : "Leaf Strategy: Tempo Pass & Shape Shift",
    measuredFact: openCarryRoom
      ? `${params.nearestOppDist}u free space`
      : `${params.openTargetsCount} open lanes`,
    branchTaken: "LEAF",
    outcomeNote: openCarryRoom
      ? "Select DRIBBLE (Drive toward final third)"
      : "Select PASS (Circulate possession)",
  });

  return {
    rootId: "node-possession",
    selectedLeafId: leafId,
    selectedLeafLabel: openCarryRoom
      ? "Progressive Space Carry"
      : "Tempo Circulation Pass",
    recommendedAction: openCarryRoom ? "DRIBBLE" : "PASS",
    recommendedSubType: openCarryRoom ? "Progressive Carry" : "Ground Pass",
    path,
  };
}

export function evaluateGameStateMatrix(
  analysis: DlsAnalysisResult,
  previousAnalysis?: DlsAnalysisResult | null,
  providedMatrix?: GameStateMatrix,
  strategy: TacticalStrategyId = "balanced"
): DecisionEngineResult {
  const matrix =
    providedMatrix || buildGameStateMatrix(analysis, previousAnalysis);
  const direction = analysis.attackDirection || "left_to_right";
  const pitchControlPct = computePitchControlPct(matrix);
  const attackProgressPct = Math.round(
    computeAttackProgress(matrix.ball.pitchNx, matrix.ball.pitchNy, direction)
  );

  // Derive previous FSM state if a valid previous frame exists
  let previousStateId: GameFlowStateId | null = null;
  if (previousAnalysis?.isValidGameplay) {
    const prevMatrix = buildGameStateMatrix(previousAnalysis);
    const prevProg = Math.round(
      computeAttackProgress(
        prevMatrix.ball.pitchNx,
        prevMatrix.ball.pitchNy,
        previousAnalysis.attackDirection || "left_to_right"
      )
    );
    const prevZone = (prevMatrix.ball.pitchZone || "").toLowerCase();
    const prevInBox =
      prevZone.includes("box") ||
      prevZone.includes("penalty") ||
      prevZone.includes("arc");
    const prevCentral =
      (previousAnalysis.attackDirection || "left_to_right") === "towards_goal"
        ? prevMatrix.ball.pitchNx >= 0.22 && prevMatrix.ball.pitchNx <= 0.78
        : prevMatrix.ball.pitchNy >= 0.22 && prevMatrix.ball.pitchNy <= 0.78;
    previousStateId = classifySingleFrameFlowState({
      analysis: previousAnalysis,
      carrier: prevMatrix.ball.carrier,
      nearestOppDist: prevMatrix.ball.nearestOppDist,
      nearestOurDist: prevMatrix.ball.nearestOurDist,
      attackProgressPct: prevProg,
      inShootingZone: (prevProg >= 68 || prevInBox) && prevCentral,
      strategy,
      previousState: null,
    }).stateId;
  }

  const ourCandidates = matrix.rows.filter(
    (r) =>
      r.team === "ours" &&
      !r.hasBall &&
      r.ballDistance >= 4.5 &&
      r.stateLabel !== "Ball Carrier"
  );
  const openTargets = ourCandidates.filter((r) => r.stateLabel === "Open Lane");
  const contestedTargets = ourCandidates.filter(
    (r) => r.stateLabel === "Contested Lane"
  );

  const forwardRunners = [...openTargets, ...contestedTargets].filter((r) =>
    isPlayerAhead(r, matrix.ball.pitchNx, matrix.ball.pitchNy, direction)
  );

  const bestForwardRunner =
    forwardRunners.length > 0
      ? [...forwardRunners].sort((a, b) => {
          const aScore =
            (a.stateLabel === "Open Lane" ? 20 : 0) +
            a.nearestOpponentDist -
            a.ballDistance * 0.15;
          const bScore =
            (b.stateLabel === "Open Lane" ? 20 : 0) +
            b.nearestOpponentDist -
            b.ballDistance * 0.15;
          return bScore - aScore;
        })[0]
      : null;

  const bestGroundTarget =
    openTargets.length > 0
      ? [...openTargets].sort((a, b) => {
          const aScore = a.nearestOpponentDist * 1.4 - a.ballDistance * 0.25;
          const bScore = b.nearestOpponentDist * 1.4 - b.ballDistance * 0.25;
          return bScore - aScore;
        })[0]
      : contestedTargets.length > 0
        ? [...contestedTargets].sort(
            (a, b) => b.nearestOpponentDist - a.nearestOpponentDist
          )[0]
        : null;

  const nearestOppDist = matrix.ball.nearestOppDist;
  const nearestOurDist = matrix.ball.nearestOurDist;
  const carrier = matrix.ball.carrier;
  const zoneLower = (matrix.ball.pitchZone || "").toLowerCase();
  const mentionsBox =
    zoneLower.includes("box") ||
    zoneLower.includes("penalty") ||
    zoneLower.includes("arc");
  const centralAngle =
    direction === "towards_goal"
      ? matrix.ball.pitchNx >= 0.22 && matrix.ball.pitchNx <= 0.78
      : matrix.ball.pitchNy >= 0.22 && matrix.ball.pitchNy <= 0.78;
  const inShootingZone =
    (attackProgressPct >= 68 || mentionsBox) && centralAngle;

  // 1) Evaluate Game-Flow State Machine
  const flowClassification = classifySingleFrameFlowState({
    analysis,
    carrier,
    nearestOppDist,
    nearestOurDist,
    attackProgressPct,
    inShootingZone,
    strategy,
    previousState: previousStateId,
  });
  const stateDef = GAME_FLOW_STATES[flowClassification.stateId];

  // 2) Evaluate Hierarchical Decision Tree
  const decisionTree = evaluateDecisionTree({
    flowState: flowClassification.stateId,
    strategy,
    carrier,
    nearestOppDist,
    nearestOurDist,
    attackProgressPct,
    pitchControlPct,
    inShootingZone,
    openTargetsCount: openTargets.length,
    forwardRunnersCount: forwardRunners.length,
    bestForwardRunner,
    bestGroundTarget,
  });

  // 3) Evaluate Multi-Factor Utility Scores + FSM / Decision Tree Alignment Bias
  // 1. DEFEND
  let defendScore = 8;
  const defendReasons: string[] = [];
  if (carrier === "opponent") {
    defendScore += 62;
    defendReasons.push("Opponent currently controls the ball");
  } else if (carrier === "loose" && nearestOppDist < nearestOurDist) {
    defendScore += 46;
    defendReasons.push(
      `Loose ball is closer to opponent (${nearestOppDist}u vs ${nearestOurDist}u)`
    );
  } else {
    defendReasons.push("Our team holds ball possession");
  }
  if (pitchControlPct < 45) {
    defendScore += 14;
    defendReasons.push(`Low pitch control (${pitchControlPct}%) favors containment`);
  }
  if (attackProgressPct < 36 && carrier !== "ours") {
    defendScore += 12;
    defendReasons.push("Ball is inside defensive third");
  }
  if (strategy === "high_press" && carrier === "opponent") {
    defendScore += 8;
    defendReasons.push("High Press strategy boosts turnover pressing");
  }

  // 2. SHOOT
  let shootScore = carrier === "opponent" ? 5 : 14;
  const shootReasons: string[] = [];
  if (carrier !== "opponent") {
    if (inShootingZone) {
      shootScore += 52;
      shootReasons.push(
        `Ball in shooting zone (${attackProgressPct}% depth, central angle)`
      );
    } else if (attackProgressPct >= 62) {
      shootScore += 24;
      shootReasons.push(`Wide/deep final third (${attackProgressPct}% depth)`);
    } else {
      shootReasons.push(`Outside shooting range (${attackProgressPct}% depth)`);
    }

    if (nearestOppDist >= 8.0 && inShootingZone) {
      shootScore += 16;
      shootReasons.push(
        `Clear shot window (${nearestOppDist}u opponent clearance)`
      );
    } else if (nearestOppDist < 6.0) {
      shootScore -= 12;
      shootReasons.push(`Tight block risk (${nearestOppDist}u opponent pressure)`);
    }

    if (pitchControlPct >= 50 && inShootingZone) {
      shootScore += 8;
      shootReasons.push(`Positive pitch control (${pitchControlPct}%)`);
    }
    if (strategy === "possession" && !inShootingZone) {
      shootScore -= 10;
      shootReasons.push("Possession strategy avoids low-angle distance shots");
    }
  } else {
    shootReasons.push("Opponent has possession");
  }

  // 3. THROUGH_PASS
  let throughScore = carrier === "opponent" ? 6 : 16;
  const throughReasons: string[] = [];
  if (carrier !== "opponent") {
    if (bestForwardRunner) {
      throughScore += 40;
      throughReasons.push(
        `Forward runner ${bestForwardRunner.trackId} (${bestForwardRunner.role}) ahead of ball`
      );
      if (bestForwardRunner.stateLabel === "Open Lane") {
        throughScore += 18;
        throughReasons.push("Unblocked passing corridor into forward space");
      } else {
        throughScore += 6;
        throughReasons.push("Contested corridor requires lofted/angled through ball");
      }
      if (bestForwardRunner.nearestOpponentDist >= 10.0) {
        throughScore += 14;
        throughReasons.push(
          `Runner has ${bestForwardRunner.nearestOpponentDist}u defender cushion`
        );
      }
    } else {
      throughReasons.push("No open teammate making an advanced forward run");
    }

    if (
      flowClassification.stateId === "COUNTER_TRANSITION" ||
      strategy === "counter_attack"
    ) {
      throughScore += 12;
      throughReasons.push(
        `FSM ${stateDef.label} / ${TACTICAL_STRATEGIES[strategy].label} prioritizes vertical break`
      );
    } else if (attackProgressPct >= 35 && attackProgressPct <= 84) {
      throughScore += 10;
      throughReasons.push("Space behind defensive line in build-up/transition zone");
    }
    if (strategy === "possession") {
      throughScore -= 8;
    }
  } else {
    throughReasons.push("Must regain ball before playing forward");
  }

  // 4. PASS (Ground / Short)
  let passScore = carrier === "opponent" ? 6 : 20;
  const passReasons: string[] = [];
  if (carrier !== "opponent") {
    if (openTargets.length >= 1) {
      passScore += 34;
      passReasons.push(
        `${openTargets.length} open ground passing ${
          openTargets.length === 1 ? "lane" : "lanes"
        } available`
      );
    } else if (contestedTargets.length >= 1) {
      passScore += 16;
      passReasons.push("Only contested support lanes available");
    } else {
      passReasons.push("All teammates tightly marked");
    }

    if (nearestOppDist < 10.5) {
      passScore += 24;
      passReasons.push(
        `High press (${nearestOppDist}u) favors quick ground pass`
      );
    } else if (nearestOppDist < 15.0) {
      passScore += 10;
      passReasons.push(`Moderate pressure (${nearestOppDist}u)`);
    }

    if (bestGroundTarget && bestGroundTarget.nearestOpponentDist >= 9.0) {
      passScore += 12;
      passReasons.push(
        `Target ${bestGroundTarget.trackId} has ${bestGroundTarget.nearestOpponentDist}u clearance`
      );
    }
    if (strategy === "possession" && openTargets.length >= 1) {
      passScore += 16;
      passReasons.push("Possession strategy favors controlled passing triangles");
    }
  } else {
    passReasons.push("Opponent controls possession");
  }

  // 5. DRIBBLE
  let dribbleScore = carrier === "opponent" ? 4 : 15;
  const dribbleReasons: string[] = [];
  if (carrier !== "opponent") {
    if (nearestOppDist >= 14.0) {
      dribbleScore += 44;
      dribbleReasons.push(
        `Open grass ahead (${nearestOppDist}u to nearest opponent)`
      );
    } else if (nearestOppDist >= 10.0) {
      dribbleScore += 22;
      dribbleReasons.push(`Manageable carry space (${nearestOppDist}u)`);
    } else {
      dribbleScore -= 12;
      dribbleReasons.push(`Crowded pocket (${nearestOppDist}u opponent distance)`);
    }

    if (pitchControlPct >= 48) {
      dribbleScore += 14;
      dribbleReasons.push(`Territorial pitch control (${pitchControlPct}%)`);
    }
    if (openTargets.length === 0 && !inShootingZone) {
      dribbleScore += 16;
      dribbleReasons.push("No open passing lane; carry to draw defenders");
    }
    if (!inShootingZone && attackProgressPct < 74) {
      dribbleScore += 8;
      dribbleReasons.push("Room to progress toward final third");
    }
    if (strategy === "counter_attack" && nearestOppDist >= 12) {
      dribbleScore += 10;
      dribbleReasons.push("Counter Attack sprint carry bonus");
    }
  } else {
    dribbleReasons.push("Cannot dribble without possession");
  }

  // Align decision tree leaf boost so tree logic and quantitative utility converge cleanly
  const treeActionBoost = 12;
  if (decisionTree.recommendedAction === "DEFEND") defendScore += treeActionBoost;
  if (decisionTree.recommendedAction === "SHOOT") shootScore += treeActionBoost;
  if (decisionTree.recommendedAction === "THROUGH_PASS")
    throughScore += treeActionBoost;
  if (decisionTree.recommendedAction === "PASS") passScore += treeActionBoost;
  if (decisionTree.recommendedAction === "DRIBBLE") dribbleScore += treeActionBoost;

  const rawBreakdowns: ActionScoreBreakdown[] = [
    {
      action: "PASS",
      label: "Pass",
      subType:
        decisionTree.selectedLeafId === "leaf-square-assist"
          ? "Box Layoff Pass"
          : "Ground Pass",
      dlsButtonHint: "Tap B (Short Ground Pass)",
      score: Math.max(1, Math.min(99, Math.round(passScore))),
      reasons: passReasons,
    },
    {
      action: "THROUGH_PASS",
      label: "Through Pass",
      subType: "Through Ball",
      dlsButtonHint: "Tap C (Lofted Through) or B",
      score: Math.max(1, Math.min(99, Math.round(throughScore))),
      reasons: throughReasons,
    },
    {
      action: "SHOOT",
      label: "Shoot",
      subType: "Power / Finesse Shot",
      dlsButtonHint: "Press A (Aim Away from GK)",
      score: Math.max(1, Math.min(99, Math.round(shootScore))),
      reasons: shootReasons,
    },
    {
      action: "DRIBBLE",
      label: "Dribble",
      subType: "Progressive Carry",
      dlsButtonHint: "Joystick + Sprint into Space",
      score: Math.max(1, Math.min(99, Math.round(dribbleScore))),
      reasons: dribbleReasons,
    },
    {
      action: "DEFEND",
      label: "Defend",
      subType:
        flowClassification.stateId === "HIGH_PRESS_TRAP"
          ? "High Press Trap"
          : flowClassification.stateId === "DEFENSIVE_EMERGENCY"
            ? "Box Delay & Block"
            : "Contain & Press",
      dlsButtonHint: "Hold B (Press) / Tap C (Switch)",
      score: Math.max(1, Math.min(99, Math.round(defendScore))),
      reasons: defendReasons,
    },
  ];

  const actionScores = [...rawBreakdowns].sort((a, b) => b.score - a.score);
  const top = actionScores[0];
  const runnerUp = actionScores[1];
  const margin = top.score - runnerUp.score;
  const confidence = Math.max(
    55,
    Math.min(98, Math.round(top.score * 0.72 + margin * 0.9 + 14))
  );

  // Target Coordinates & Target Player for top action
  let targetCoordinates = {
    fromX: clamp(matrix.ball.x),
    fromY: clamp(matrix.ball.y),
    toX: clamp(matrix.ball.x),
    toY: clamp(matrix.ball.y),
  };
  let targetPlayerRow: GameStateMatrixRow | null = null;

  if (top.action === "THROUGH_PASS" && bestForwardRunner) {
    targetPlayerRow = bestForwardRunner;
    const lead = computeLeadPoint(
      matrix.ball.pitchXM,
      matrix.ball.pitchYM,
      bestForwardRunner,
      direction,
      matrix.homography
    );
    targetCoordinates = {
      fromX: clamp(matrix.ball.x),
      fromY: clamp(matrix.ball.y),
      toX: lead.toX,
      toY: lead.toY,
    };
  } else if (top.action === "PASS" && bestGroundTarget) {
    targetPlayerRow = bestGroundTarget;
    const passLead = solveLeadPassTargetPitchM({
      ballPitchM: { x: matrix.ball.pitchXM, y: matrix.ball.pitchYM },
      receiverPitchM: {
        x: bestGroundTarget.pitchXM,
        y: bestGroundTarget.pitchYM,
      },
      receiverVelocityMps: bestGroundTarget.velocity
        ? { x: bestGroundTarget.velocity.vx, y: bestGroundTarget.velocity.vy }
        : undefined,
      attackDirection: direction,
      passSpeedMps: 16.5,
      isThroughPass: false,
    });
    const passScreen = projectPitchToScreen(
      matrix.homography,
      passLead.leadPitchM.x,
      passLead.leadPitchM.y
    );
    targetCoordinates = {
      fromX: clamp(matrix.ball.x),
      fromY: clamp(matrix.ball.y),
      toX: clamp(passScreen.x, 4, 96),
      toY: clamp(passScreen.y, 10, 92),
    };
  } else if (top.action === "SHOOT") {
    const goalPt = computeGoalTarget(
      matrix.ball.pitchXM,
      matrix.ball.pitchYM,
      direction,
      matrix.homography
    );
    targetCoordinates = {
      fromX: clamp(matrix.ball.x),
      fromY: clamp(matrix.ball.y),
      toX: goalPt.toX,
      toY: goalPt.toY,
    };
  } else if (top.action === "DRIBBLE") {
    const stepXM =
      direction === "right_to_left"
        ? -11
        : direction === "towards_goal"
          ? 0
          : 11;
    const stepYM = direction === "towards_goal" ? -9 : 0;
    const carryScreen = projectPitchToScreen(
      matrix.homography,
      Math.max(2, Math.min(PITCH_LENGTH_M - 2, matrix.ball.pitchXM + stepXM)),
      Math.max(2, Math.min(PITCH_WIDTH_M - 2, matrix.ball.pitchYM + stepYM))
    );
    targetCoordinates = {
      fromX: clamp(matrix.ball.x),
      fromY: clamp(matrix.ball.y),
      toX: clamp(carryScreen.x, 6, 94),
      toY: clamp(carryScreen.y, 12, 90),
    };
  } else if (top.action === "DEFEND") {
    const presser = matrix.rows.find((r) => r.team === "ours");
    targetPlayerRow = presser || null;
    targetCoordinates = {
      fromX: presser ? clamp(presser.x) : clamp(matrix.ball.x + 8),
      fromY: presser ? clamp(presser.y) : clamp(matrix.ball.y),
      toX: clamp(matrix.ball.x),
      toY: clamp(matrix.ball.y),
    };
  }

  const conditions: DecisionConditionCheck[] = [
    {
      id: "fsm-phase",
      factor: "FSM Phase & Strategy",
      measuredValue: `${stateDef.label} (${TACTICAL_STRATEGIES[strategy].label})`,
      thresholdRule: previousStateId
        ? `${GAME_FLOW_STATES[previousStateId].label} → ${stateDef.label}`
        : "Active Match State Entry",
      status:
        stateDef.phaseCategory === "defense"
          ? "Triggered"
          : stateDef.phaseCategory === "transition"
            ? "Favorable"
            : "Neutral",
      mappedBias: `${decisionTree.selectedLeafLabel} → ${decisionTree.recommendedAction.replace("_", " ")}`,
    },
    {
      id: "possession",
      factor: "Possession",
      measuredValue: `${carrier} (${nearestOurDist}u vs ${nearestOppDist}u)`,
      thresholdRule: "ours / loose-closer vs opponent",
      status: carrier === "opponent" ? "Blocked" : "Favorable",
      mappedBias:
        carrier === "opponent" ? "Forces Defend subtree" : "Unlocks Attack subtree",
    },
    {
      id: "opp-dist",
      factor: "Opponent Distance",
      measuredValue: `${nearestOppDist.toFixed(1)} u`,
      thresholdRule: "<10.5u Press · >=14.0u Dribble Space",
      status:
        nearestOppDist < 10.5
          ? "Triggered"
          : nearestOppDist >= 14.0
            ? "Favorable"
            : "Neutral",
      mappedBias:
        nearestOppDist < 10.5
          ? "Favors quick Pass release"
          : nearestOppDist >= 14.0
            ? "Favors Dribble / Carry"
            : "Balanced time on ball",
    },
    {
      id: "teammates",
      factor: "Teammate Availability",
      measuredValue: `${openTargets.length} open · ${forwardRunners.length} forward`,
      thresholdRule: ">=1 Open Lane or Forward Runner",
      status:
        openTargets.length > 0 || forwardRunners.length > 0
          ? "Favorable"
          : "Blocked",
      mappedBias:
        bestForwardRunner && top.action === "THROUGH_PASS"
          ? `Through Ball → ${bestForwardRunner.trackId}`
          : bestGroundTarget
            ? `Ground Pass → ${bestGroundTarget.trackId}`
            : "No unblocked pass option",
    },
    {
      id: "pitch-control",
      factor: "Pitch Control",
      measuredValue: `${pitchControlPct}% ours · ${attackProgressPct}% depth`,
      thresholdRule: ">=48% Control · >=68% Final Third",
      status: pitchControlPct >= 48 ? "Favorable" : "Neutral",
      mappedBias:
        pitchControlPct >= 48
          ? "Supports progressive attack"
          : "Favors compact Defend / safe Pass",
    },
    {
      id: "shot-window",
      factor: "Shot Window",
      measuredValue: inShootingZone
        ? `In Zone (${attackProgressPct}% depth)`
        : `Out of Range (${attackProgressPct}%)`,
      thresholdRule: ">=68% depth & central corridor",
      status: inShootingZone ? "Triggered" : "Neutral",
      mappedBias: inShootingZone
        ? "Unlocks Shoot priority"
        : "Defers to Pass / Dribble",
    },
  ];

  const targetLabel = targetPlayerRow
    ? `${targetPlayerRow.trackId} (${targetPlayerRow.role})`
    : "goal target";
  const rationaleEn = `[${stateDef.label} → ${decisionTree.selectedLeafLabel}] ` +
    (top.action === "DEFEND"
      ? `Opponent controls possession (${nearestOppDist}u to ball) with ${pitchControlPct}% pitch control — close the ball carrier and contain central space.`
      : top.action === "SHOOT"
        ? `Ball is in the shooting window (${attackProgressPct}% attacking depth, ${nearestOppDist}u opponent clearance) with ${pitchControlPct}% pitch control — take the shot.`
        : top.action === "THROUGH_PASS"
          ? `${targetLabel} is making a forward run with ${targetPlayerRow?.nearestOpponentDist ?? 10}u defender clearance — play a through ball into stride.`
          : top.action === "PASS"
            ? `Opponent pressure is ${nearestOppDist}u away and ${openTargets.length} passing lanes are open — play a ground pass to ${targetLabel}.`
            : `Nearest opponent is ${nearestOppDist}u away with ${pitchControlPct}% pitch control — dribble forward into open space.`);

  const rationaleBn =
    `${stateDef.labelBn}: ` +
    (top.action === "DEFEND"
      ? `প্রতিপক্ষের দখলে বল রয়েছে এবং আমাদের পিচ নিয়ন্ত্রণ ${pitchControlPct}% — এখন দ্রুত প্রেস করে বলের পথ বন্ধ করা ও ডিফেন্ড করাই সঠিক সিদ্ধান্ত।`
      : top.action === "SHOOT"
        ? `বল এখন শট নেওয়ার উপযুক্ত জোনে (${attackProgressPct}% আক্রমণ গভীরতা, প্রতিপক্ষ ${nearestOppDist} u দূরে) — গোলে শট নিন।`
        : top.action === "THROUGH_PASS"
          ? `সামনে ${targetLabel} ফাঁকা জায়গায় রান নিচ্ছে (ডিফেন্ডার থেকে ${targetPlayerRow?.nearestOpponentDist ?? 10} u দূরে) — সামনে থ্রু পাস বাড়ানোই সেরা সিদ্ধান্ত।`
          : top.action === "PASS"
            ? `প্রতিপক্ষ ${nearestOppDist} u দূরত্ব থেকে চাপ দিচ্ছে এবং ${openTargets.length}টি পাসিং লেন খোলা আছে — ${targetLabel}-কে গ্রাউন্ড পাস দিন।`
            : `নিকটতম প্রতিপক্ষ ${nearestOppDist} u দূরে থাকায় সামনে যথেষ্ট ফাঁকা জায়গা আছে (${pitchControlPct}% পিচ কন্ট্রোল) — ড্রিবল করে বল এগিয়ে নিন।`);

  const stateMachine: StateMachineEvaluation = {
    strategyId: strategy,
    strategyLabel: TACTICAL_STRATEGIES[strategy].label,
    previousState: previousStateId,
    currentState: stateDef.id,
    stateLabel: stateDef.label,
    stateLabelBn: stateDef.labelBn,
    phaseCategory: stateDef.phaseCategory,
    directive: stateDef.directive,
    directiveBn: stateDef.directiveBn,
    transitionTrigger: flowClassification.trigger,
    allowedNextStates: stateDef.allowedNextStates.map((id) => ({
      id,
      label: GAME_FLOW_STATES[id].label,
    })),
    stateTimelineSteps: previousStateId
      ? [previousStateId, stateDef.id]
      : [stateDef.id],
  };

  return {
    primaryAction: top.action,
    secondaryAction: runnerUp.action,
    primaryLabel: top.label,
    primarySubType: top.subType,
    dlsButtonHint: top.dlsButtonHint,
    confidence,
    pitchControlPct,
    attackProgressPct,
    inShootingZone,
    targetCoordinates,
    targetPlayer: targetPlayerRow
      ? {
          playerId: targetPlayerRow.playerId,
          trackId: targetPlayerRow.trackId,
          label: targetPlayerRow.label,
          role: targetPlayerRow.role,
          ballDistance: targetPlayerRow.ballDistance,
          nearestOpponentDist: targetPlayerRow.nearestOpponentDist,
        }
      : null,
    signals: {
      nearestOppDist,
      nearestOurDist,
      openPassingLanes: openTargets.length,
      contestedPassingLanes: contestedTargets.length,
      forwardRunnersCount: forwardRunners.length,
      ballCarrier: carrier,
    },
    stateMachine,
    decisionTree,
    conditions,
    actionScores,
    projectionMetrics: {
      homographyMethod: matrix.homography.method,
      homographyResidualPct: matrix.homography.residualPct,
      ballPitchXM: matrix.ball.pitchXM,
      ballPitchYM: matrix.ball.pitchYM,
      ballSpeedMps: matrix.ballTrajectory.velocity.speedMps,
      trajectorySource: matrix.ballTrajectory.source,
      interceptTrackId: matrix.ballTrajectory.intercept?.trackId ?? null,
      interceptTeam: matrix.ballTrajectory.intercept?.team ?? null,
      interceptTimeSec:
        matrix.ballTrajectory.intercept?.timeToInterceptSec ?? null,
    },
    rationaleEn,
    rationaleBn,
    matchesVisionAction: top.action === analysis.recommendation.action,
  };
}

export function buildGameFlowTrace(
  frames: FrameEntry[],
  strategy: TacticalStrategyId = "balanced"
): FrameFlowTraceEntry[] {
  const trace: FrameFlowTraceEntry[] = [];
  let prevAnalysis: DlsAnalysisResult | null = null;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.status !== "done" || !f.analysis || !f.analysis.isValidGameplay) {
      continue;
    }
    const evaluated = evaluateGameStateMatrix(
      f.analysis,
      prevAnalysis,
      undefined,
      strategy
    );
    trace.push({
      frameIndex: f.frameIndex,
      timestampLabel: f.timestampLabel,
      stateId: evaluated.stateMachine.currentState,
      stateLabel: evaluated.stateMachine.stateLabel,
      transitionTrigger: evaluated.stateMachine.transitionTrigger,
      leafId: evaluated.decisionTree.selectedLeafId,
      action: evaluated.primaryAction,
      confidence: evaluated.confidence,
    });
    prevAnalysis = f.analysis;
  }
  return trace;
}
