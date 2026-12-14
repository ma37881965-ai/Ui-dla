import type { DlsAnalysisResult, TacticalAction } from "../types/dls";
import type { DecisionEngineResult } from "./decisionEngine";
import { buildPitchHomography, projectScreenToPitch } from "./pitchProjection";

export type GestureActionType =
  | "PASS"
  | "SHOOT"
  | "DRIBBLE"
  | "DEFEND"
  | "GOAL"
  | "MENU_NAV";

export type ScreenResolutionId = "2400x1080" | "1920x1080" | "1280x720";

export type HumanizationPresetId = "casual" | "pro" | "fast" | "custom";

export type HumanizationCurveMode = "adaptive" | "cubic_s_curve" | "quadratic";

export type ActionTimingTriggerId =
  | "PASS"
  | "THROUGH_PASS"
  | "SHOOT"
  | "GOAL"
  | "DRIBBLE"
  | "DEFEND"
  | "MENU_NAV";

export interface ActionTriggerTiming {
  reactionDelayMinMs: number;
  reactionDelayMaxMs: number;
  joystickLeadMs: number;
  buttonHoldMinMs: number;
  buttonHoldMaxMs: number;
  postActionCooldownMs: number;
}

export type ActionTriggerTimingMap = Record<
  ActionTimingTriggerId,
  ActionTriggerTiming
>;

export const ACTION_TIMING_LABELS: Record<ActionTimingTriggerId, string> = {
  PASS: "Ground Pass (B)",
  THROUGH_PASS: "Through Pass (C)",
  SHOOT: "Shot Strike (A)",
  GOAL: "Goal Corner Finish (A)",
  DRIBBLE: "Dribble & Sprint",
  DEFEND: "Switch & Press (C+B)",
  MENU_NAV: "Menu Navigation Tap",
};

const BASE_ACTION_TIMINGS_PRO: ActionTriggerTimingMap = {
  PASS: {
    reactionDelayMinMs: 95,
    reactionDelayMaxMs: 190,
    joystickLeadMs: 85,
    buttonHoldMinMs: 95,
    buttonHoldMaxMs: 135,
    postActionCooldownMs: 215,
  },
  THROUGH_PASS: {
    reactionDelayMinMs: 115,
    reactionDelayMaxMs: 225,
    joystickLeadMs: 95,
    buttonHoldMinMs: 170,
    buttonHoldMaxMs: 225,
    postActionCooldownMs: 265,
  },
  SHOOT: {
    reactionDelayMinMs: 100,
    reactionDelayMaxMs: 205,
    joystickLeadMs: 80,
    buttonHoldMinMs: 185,
    buttonHoldMaxMs: 245,
    postActionCooldownMs: 310,
  },
  GOAL: {
    reactionDelayMinMs: 90,
    reactionDelayMaxMs: 185,
    joystickLeadMs: 75,
    buttonHoldMinMs: 245,
    buttonHoldMaxMs: 315,
    postActionCooldownMs: 380,
  },
  DRIBBLE: {
    reactionDelayMinMs: 105,
    reactionDelayMaxMs: 210,
    joystickLeadMs: 60,
    buttonHoldMinMs: 340,
    buttonHoldMaxMs: 440,
    postActionCooldownMs: 220,
  },
  DEFEND: {
    reactionDelayMinMs: 100,
    reactionDelayMaxMs: 215,
    joystickLeadMs: 65,
    buttonHoldMinMs: 300,
    buttonHoldMaxMs: 390,
    postActionCooldownMs: 245,
  },
  MENU_NAV: {
    reactionDelayMinMs: 260,
    reactionDelayMaxMs: 490,
    joystickLeadMs: 0,
    buttonHoldMinMs: 105,
    buttonHoldMaxMs: 160,
    postActionCooldownMs: 720,
  },
};

function scaleActionTimings(
  base: ActionTriggerTimingMap,
  reactionScale: number,
  cooldownScale: number
): ActionTriggerTimingMap {
  const keys = Object.keys(base) as ActionTimingTriggerId[];
  const out = {} as ActionTriggerTimingMap;
  for (const k of keys) {
    const t = base[k];
    out[k] = {
      reactionDelayMinMs: Math.round(t.reactionDelayMinMs * reactionScale),
      reactionDelayMaxMs: Math.round(t.reactionDelayMaxMs * reactionScale),
      joystickLeadMs: t.joystickLeadMs,
      buttonHoldMinMs: t.buttonHoldMinMs,
      buttonHoldMaxMs: t.buttonHoldMaxMs,
      postActionCooldownMs: Math.round(t.postActionCooldownMs * cooldownScale),
    };
  }
  return out;
}

export const ACTION_TIMINGS_BY_PRESET: Record<
  Exclude<HumanizationPresetId, "custom">,
  ActionTriggerTimingMap
> = {
  casual: scaleActionTimings(BASE_ACTION_TIMINGS_PRO, 1.32, 1.28),
  pro: BASE_ACTION_TIMINGS_PRO,
  fast: scaleActionTimings(BASE_ACTION_TIMINGS_PRO, 0.78, 0.76),
};

export interface HumanizationConfig {
  enabled: boolean;
  preset: HumanizationPresetId;
  reactionDelayMinMs: number;
  reactionDelayMaxMs: number;
  inputIntervalMinMs: number;
  inputIntervalMaxMs: number;
  microPauseChancePct: number;
  curveMode: HumanizationCurveMode;
  curveIntensityPct: number;
  tapJitterPx: number;
  durationVariancePct: number;
  actionTimings: ActionTriggerTimingMap;
}

export const HUMANIZATION_PRESETS: Record<
  Exclude<HumanizationPresetId, "custom">,
  Omit<HumanizationConfig, "enabled" | "preset" | "actionTimings"> & {
    label: string;
    actionTimings: ActionTriggerTimingMap;
  }
> = {
  casual: {
    label: "Casual Human",
    reactionDelayMinMs: 165,
    reactionDelayMaxMs: 325,
    inputIntervalMinMs: 340,
    inputIntervalMaxMs: 620,
    microPauseChancePct: 16,
    curveMode: "adaptive",
    curveIntensityPct: 44,
    tapJitterPx: 11,
    durationVariancePct: 26,
    actionTimings: ACTION_TIMINGS_BY_PRESET.casual,
  },
  pro: {
    label: "Pro Balanced",
    reactionDelayMinMs: 110,
    reactionDelayMaxMs: 230,
    inputIntervalMinMs: 220,
    inputIntervalMaxMs: 410,
    microPauseChancePct: 10,
    curveMode: "adaptive",
    curveIntensityPct: 32,
    tapJitterPx: 7,
    durationVariancePct: 18,
    actionTimings: ACTION_TIMINGS_BY_PRESET.pro,
  },
  fast: {
    label: "Fast Reflex",
    reactionDelayMinMs: 75,
    reactionDelayMaxMs: 160,
    inputIntervalMinMs: 145,
    inputIntervalMaxMs: 270,
    microPauseChancePct: 5,
    curveMode: "cubic_s_curve",
    curveIntensityPct: 24,
    tapJitterPx: 5,
    durationVariancePct: 14,
    actionTimings: ACTION_TIMINGS_BY_PRESET.fast,
  },
};

export const DEFAULT_HUMANIZATION_CONFIG: HumanizationConfig = {
  enabled: true,
  preset: "pro",
  reactionDelayMinMs: HUMANIZATION_PRESETS.pro.reactionDelayMinMs,
  reactionDelayMaxMs: HUMANIZATION_PRESETS.pro.reactionDelayMaxMs,
  inputIntervalMinMs: HUMANIZATION_PRESETS.pro.inputIntervalMinMs,
  inputIntervalMaxMs: HUMANIZATION_PRESETS.pro.inputIntervalMaxMs,
  microPauseChancePct: HUMANIZATION_PRESETS.pro.microPauseChancePct,
  curveMode: HUMANIZATION_PRESETS.pro.curveMode,
  curveIntensityPct: HUMANIZATION_PRESETS.pro.curveIntensityPct,
  tapJitterPx: HUMANIZATION_PRESETS.pro.tapJitterPx,
  durationVariancePct: HUMANIZATION_PRESETS.pro.durationVariancePct,
  actionTimings: ACTION_TIMINGS_BY_PRESET.pro,
};

function clampInt(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function normalizeActionTimings(
  partial?: Partial<Record<ActionTimingTriggerId, Partial<ActionTriggerTiming>>> | null,
  presetBase: ActionTriggerTimingMap = ACTION_TIMINGS_BY_PRESET.pro
): ActionTriggerTimingMap {
  const keys = Object.keys(presetBase) as ActionTimingTriggerId[];
  const out = {} as ActionTriggerTimingMap;
  for (const key of keys) {
    const def = presetBase[key];
    const src = partial?.[key] || {};
    const rMin = clampInt(
      typeof src.reactionDelayMinMs === "number" ? src.reactionDelayMinMs : def.reactionDelayMinMs,
      40,
      700
    );
    const rMax = clampInt(
      typeof src.reactionDelayMaxMs === "number" ? src.reactionDelayMaxMs : def.reactionDelayMaxMs,
      rMin,
      950
    );
    const hMin = clampInt(
      typeof src.buttonHoldMinMs === "number" ? src.buttonHoldMinMs : def.buttonHoldMinMs,
      45,
      750
    );
    const hMax = clampInt(
      typeof src.buttonHoldMaxMs === "number" ? src.buttonHoldMaxMs : def.buttonHoldMaxMs,
      hMin,
      900
    );
    out[key] = {
      reactionDelayMinMs: rMin,
      reactionDelayMaxMs: rMax,
      joystickLeadMs: clampInt(
        typeof src.joystickLeadMs === "number" ? src.joystickLeadMs : def.joystickLeadMs,
        0,
        240
      ),
      buttonHoldMinMs: hMin,
      buttonHoldMaxMs: hMax,
      postActionCooldownMs: clampInt(
        typeof src.postActionCooldownMs === "number"
          ? src.postActionCooldownMs
          : def.postActionCooldownMs,
        60,
        2000
      ),
    };
  }
  return out;
}

/**
 * Safely normalizes partial or legacy stored HumanizationConfig payloads.
 */
export function normalizeHumanizationConfig(
  partial?: Partial<HumanizationConfig> | null
): HumanizationConfig {
  const src = partial || {};
  const preset: HumanizationPresetId =
    src.preset === "casual" ||
    src.preset === "pro" ||
    src.preset === "fast" ||
    src.preset === "custom"
      ? src.preset
      : DEFAULT_HUMANIZATION_CONFIG.preset;

  const baseTimings =
    preset === "casual"
      ? ACTION_TIMINGS_BY_PRESET.casual
      : preset === "fast"
        ? ACTION_TIMINGS_BY_PRESET.fast
        : ACTION_TIMINGS_BY_PRESET.pro;

  const rMin = clampInt(
    typeof src.reactionDelayMinMs === "number"
      ? src.reactionDelayMinMs
      : DEFAULT_HUMANIZATION_CONFIG.reactionDelayMinMs,
    40,
    480
  );
  const rMax = clampInt(
    typeof src.reactionDelayMaxMs === "number"
      ? src.reactionDelayMaxMs
      : DEFAULT_HUMANIZATION_CONFIG.reactionDelayMaxMs,
    rMin,
    650
  );

  const iMin = clampInt(
    typeof src.inputIntervalMinMs === "number"
      ? src.inputIntervalMinMs
      : DEFAULT_HUMANIZATION_CONFIG.inputIntervalMinMs,
    80,
    1200
  );
  const iMax = clampInt(
    typeof src.inputIntervalMaxMs === "number"
      ? src.inputIntervalMaxMs
      : DEFAULT_HUMANIZATION_CONFIG.inputIntervalMaxMs,
    iMin,
    2000
  );

  const curveMode: HumanizationCurveMode =
    src.curveMode === "adaptive" ||
    src.curveMode === "cubic_s_curve" ||
    src.curveMode === "quadratic"
      ? src.curveMode
      : DEFAULT_HUMANIZATION_CONFIG.curveMode;

  return {
    enabled:
      typeof src.enabled === "boolean"
        ? src.enabled
        : DEFAULT_HUMANIZATION_CONFIG.enabled,
    preset,
    reactionDelayMinMs: rMin,
    reactionDelayMaxMs: rMax,
    inputIntervalMinMs: iMin,
    inputIntervalMaxMs: iMax,
    microPauseChancePct: clampInt(
      typeof src.microPauseChancePct === "number"
        ? src.microPauseChancePct
        : DEFAULT_HUMANIZATION_CONFIG.microPauseChancePct,
      0,
      45
    ),
    curveMode,
    curveIntensityPct: clampInt(
      typeof src.curveIntensityPct === "number"
        ? src.curveIntensityPct
        : DEFAULT_HUMANIZATION_CONFIG.curveIntensityPct,
      0,
      80
    ),
    tapJitterPx: clampInt(
      typeof src.tapJitterPx === "number"
        ? src.tapJitterPx
        : DEFAULT_HUMANIZATION_CONFIG.tapJitterPx,
      0,
      26
    ),
    durationVariancePct: clampInt(
      typeof src.durationVariancePct === "number"
        ? src.durationVariancePct
        : DEFAULT_HUMANIZATION_CONFIG.durationVariancePct,
      0,
      45
    ),
    actionTimings: normalizeActionTimings(src.actionTimings, baseTimings),
  };
}

export interface ScreenResolution {
  id: ScreenResolutionId;
  label: string;
  width: number;
  height: number;
}

export const SCREEN_RESOLUTIONS: Record<ScreenResolutionId, ScreenResolution> = {
  "2400x1080": {
    id: "2400x1080",
    label: "2400 × 1080 (20:9 Mobile)",
    width: 2400,
    height: 1080,
  },
  "1920x1080": {
    id: "1920x1080",
    label: "1920 × 1080 (16:9 HD)",
    width: 1920,
    height: 1080,
  },
  "1280x720": {
    id: "1280x720",
    label: "1280 × 720 (720p)",
    width: 1280,
    height: 720,
  },
};

export type HudLayoutPresetId = "dls_20_9_standard" | "dls_16_9_hd" | "custom";

export type MenuNavTargetId =
  | "careerPlay"
  | "teamManagement"
  | "halftimeResume"
  | "postMatchContinue"
  | "pauseResume"
  | "skipReplay";

export interface HudButtonAnchor {
  x: number;
  y: number;
  radiusPct: number;
  label: string;
}

export interface HudControlLayout {
  preset: HudLayoutPresetId;
  joystickCenter: { x: number; y: number };
  joystickRadiusPct: number;
  deadzonePct: number;
  sprintPoint: HudButtonAnchor;
  buttonB: HudButtonAnchor;
  buttonC: HudButtonAnchor;
  buttonA: HudButtonAnchor;
  menuAnchors: Record<MenuNavTargetId, HudButtonAnchor>;
}

const DEFAULT_MENU_ANCHORS_20_9: Record<MenuNavTargetId, HudButtonAnchor> = {
  careerPlay: {
    x: 84.5,
    y: 82.0,
    radiusPct: 4.4,
    label: "Career Play / Kickoff",
  },
  teamManagement: {
    x: 22.0,
    y: 82.0,
    radiusPct: 4.0,
    label: "Team Management",
  },
  halftimeResume: {
    x: 86.0,
    y: 85.5,
    radiusPct: 4.4,
    label: "Half-Time Resume",
  },
  postMatchContinue: {
    x: 86.0,
    y: 88.0,
    radiusPct: 4.6,
    label: "Post-Match Continue",
  },
  pauseResume: {
    x: 50.0,
    y: 58.0,
    radiusPct: 4.2,
    label: "Pause Menu Resume",
  },
  skipReplay: {
    x: 92.0,
    y: 12.0,
    radiusPct: 3.5,
    label: "Skip Replay / Intro",
  },
};

const DEFAULT_MENU_ANCHORS_16_9: Record<MenuNavTargetId, HudButtonAnchor> = {
  careerPlay: {
    x: 83.0,
    y: 81.5,
    radiusPct: 4.8,
    label: "Career Play / Kickoff",
  },
  teamManagement: {
    x: 23.0,
    y: 81.5,
    radiusPct: 4.4,
    label: "Team Management",
  },
  halftimeResume: {
    x: 84.5,
    y: 85.0,
    radiusPct: 4.8,
    label: "Half-Time Resume",
  },
  postMatchContinue: {
    x: 84.5,
    y: 87.5,
    radiusPct: 5.0,
    label: "Post-Match Continue",
  },
  pauseResume: {
    x: 50.0,
    y: 58.0,
    radiusPct: 4.6,
    label: "Pause Menu Resume",
  },
  skipReplay: {
    x: 91.0,
    y: 13.0,
    radiusPct: 3.8,
    label: "Skip Replay / Intro",
  },
};

export const HUD_LAYOUT_PRESETS: Record<
  Exclude<HudLayoutPresetId, "custom">,
  Omit<HudControlLayout, "preset"> & { label: string }
> = {
  dls_20_9_standard: {
    label: "20:9 Mobile HUD",
    joystickCenter: { x: 14.0, y: 76.0 },
    joystickRadiusPct: 6.4,
    deadzonePct: 16,
    sprintPoint: {
      x: 75.0,
      y: 84.0,
      radiusPct: 4.0,
      label: "Sprint Hold (Right Edge)",
    },
    buttonB: { x: 82.0, y: 78.0, radiusPct: 4.1, label: "B (Pass / Press)" },
    buttonC: { x: 89.0, y: 63.0, radiusPct: 4.1, label: "C (Through / Switch)" },
    buttonA: { x: 92.0, y: 78.0, radiusPct: 4.3, label: "A (Shoot / Tackle)" },
    menuAnchors: DEFAULT_MENU_ANCHORS_20_9,
  },
  dls_16_9_hd: {
    label: "16:9 Tablet / HD HUD",
    joystickCenter: { x: 15.5, y: 75.5 },
    joystickRadiusPct: 7.6,
    deadzonePct: 16,
    sprintPoint: {
      x: 74.0,
      y: 83.0,
      radiusPct: 4.4,
      label: "Sprint Hold (Right Edge)",
    },
    buttonB: { x: 80.5, y: 77.5, radiusPct: 4.5, label: "B (Pass / Press)" },
    buttonC: { x: 88.0, y: 62.5, radiusPct: 4.5, label: "C (Through / Switch)" },
    buttonA: { x: 91.0, y: 77.5, radiusPct: 4.7, label: "A (Shoot / Tackle)" },
    menuAnchors: DEFAULT_MENU_ANCHORS_16_9,
  },
};

export const DEFAULT_HUD_LAYOUT: HudControlLayout = {
  preset: "dls_20_9_standard",
  joystickCenter: { ...HUD_LAYOUT_PRESETS.dls_20_9_standard.joystickCenter },
  joystickRadiusPct: HUD_LAYOUT_PRESETS.dls_20_9_standard.joystickRadiusPct,
  deadzonePct: HUD_LAYOUT_PRESETS.dls_20_9_standard.deadzonePct,
  sprintPoint: { ...HUD_LAYOUT_PRESETS.dls_20_9_standard.sprintPoint },
  buttonB: { ...HUD_LAYOUT_PRESETS.dls_20_9_standard.buttonB },
  buttonC: { ...HUD_LAYOUT_PRESETS.dls_20_9_standard.buttonC },
  buttonA: { ...HUD_LAYOUT_PRESETS.dls_20_9_standard.buttonA },
  menuAnchors: { ...DEFAULT_MENU_ANCHORS_20_9 },
};

function clampCoord(n: unknown, fallback: number, min: number, max: number): number {
  if (typeof n !== "number" || !Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Number(n.toFixed(2))));
}

function normalizeAnchor(
  src: Partial<HudButtonAnchor> | undefined,
  fallback: HudButtonAnchor,
  minX = 4,
  maxX = 97,
  minY = 6,
  maxY = 95
): HudButtonAnchor {
  return {
    x: clampCoord(src?.x, fallback.x, minX, maxX),
    y: clampCoord(src?.y, fallback.y, minY, maxY),
    radiusPct: clampCoord(src?.radiusPct, fallback.radiusPct, 2.2, 8.0),
    label: src?.label || fallback.label,
  };
}

export function normalizeHudLayout(
  partial?: Partial<HudControlLayout> | null
): HudControlLayout {
  const src = partial || {};
  const preset: HudLayoutPresetId =
    src.preset === "dls_20_9_standard" ||
    src.preset === "dls_16_9_hd" ||
    src.preset === "custom"
      ? src.preset
      : DEFAULT_HUD_LAYOUT.preset;

  const base =
    preset === "dls_16_9_hd"
      ? HUD_LAYOUT_PRESETS.dls_16_9_hd
      : HUD_LAYOUT_PRESETS.dls_20_9_standard;

  const menuKeys = Object.keys(base.menuAnchors) as MenuNavTargetId[];
  const menuAnchors = {} as Record<MenuNavTargetId, HudButtonAnchor>;
  for (const mk of menuKeys) {
    menuAnchors[mk] = normalizeAnchor(src.menuAnchors?.[mk], base.menuAnchors[mk]);
  }

  return {
    preset,
    joystickCenter: {
      x: clampCoord(src.joystickCenter?.x, base.joystickCenter.x, 6, 36),
      y: clampCoord(src.joystickCenter?.y, base.joystickCenter.y, 48, 90),
    },
    joystickRadiusPct: clampCoord(src.joystickRadiusPct, base.joystickRadiusPct, 3.5, 13.5),
    deadzonePct: clampInt(
      typeof src.deadzonePct === "number" ? src.deadzonePct : base.deadzonePct,
      6,
      34
    ),
    sprintPoint: normalizeAnchor(src.sprintPoint, base.sprintPoint, 58, 95, 50, 95),
    buttonB: normalizeAnchor(src.buttonB, base.buttonB, 60, 96, 48, 95),
    buttonC: normalizeAnchor(src.buttonC, base.buttonC, 60, 96, 40, 92),
    buttonA: normalizeAnchor(src.buttonA, base.buttonA, 60, 97, 48, 95),
    menuAnchors,
  };
}

export const DLS_HUD_ANCHORS = {
  joystickCenter: {
    x: DEFAULT_HUD_LAYOUT.joystickCenter.x,
    y: DEFAULT_HUD_LAYOUT.joystickCenter.y,
    radius: DEFAULT_HUD_LAYOUT.joystickRadiusPct,
  },
  buttonB: DEFAULT_HUD_LAYOUT.buttonB,
  buttonC: DEFAULT_HUD_LAYOUT.buttonC,
  buttonA: DEFAULT_HUD_LAYOUT.buttonA,
} as const;

export const ALL_MENU_NAV_TARGETS: Array<{
  id: MenuNavTargetId;
  shortLabel: string;
}> = [
  { id: "careerPlay", shortLabel: "Kickoff / Play" },
  { id: "teamManagement", shortLabel: "Squad / Team" },
  { id: "halftimeResume", shortLabel: "Half-Time" },
  { id: "postMatchContinue", shortLabel: "Post-Match Next" },
  { id: "pauseResume", shortLabel: "Pause Resume" },
  { id: "skipReplay", shortLabel: "Skip Replay" },
];

export interface JoystickRadii {
  rxPct: number;
  ryPct: number;
  radiusPx: number;
  deadzoneRxPct: number;
  deadzoneRyPct: number;
}

/**
 * Computes aspect-ratio-corrected elliptical % radii so the virtual joystick boundary
 * forms an exact physical circle in real device pixels regardless of 20:9 vs 16:9 screen ratio.
 */
export function getAspectCorrectedJoystickRadii(
  resolution: ScreenResolution,
  layout: HudControlLayout = DEFAULT_HUD_LAYOUT
): JoystickRadii {
  const maxSafeRyPct = Math.max(
    8,
    Math.min(
      21,
      layout.joystickCenter.y - 4,
      97 - layout.joystickCenter.y
    )
  );
  const desiredRadiusPx = (layout.joystickRadiusPct / 100) * resolution.width;
  const maxSafeRadiusPx = (maxSafeRyPct / 100) * resolution.height;
  const clampedRadiusPx = Math.max(
    42,
    Math.min(desiredRadiusPx, maxSafeRadiusPx)
  );

  const rxPct = Number(((clampedRadiusPx / resolution.width) * 100).toFixed(2));
  const ryPct = Number(((clampedRadiusPx / resolution.height) * 100).toFixed(2));
  const dzRatio = Math.max(0.06, Math.min(0.36, layout.deadzonePct / 100));

  return {
    rxPct,
    ryPct,
    radiusPx: Math.round(clampedRadiusPx),
    deadzoneRxPct: Number((rxPct * dzRatio).toFixed(2)),
    deadzoneRyPct: Number((ryPct * dzRatio).toFixed(2)),
  };
}

export interface JoystickVectorInfo {
  pitchAngleDeg: number;
  screenAngleDeg: number;
  blendedAngleDeg: number;
  normalizedX: number;
  normalizedY: number;
  magnitudePct: number;
  deadzonePct: number;
  perspectiveCorrected: boolean;
  joystickOriginPct: { x: number; y: number };
  joystickTargetPct: { x: number; y: number };
  radiiPct: { rx: number; ry: number; radiusPx: number };
}

/**
 * Projects screen play direction (from -> to) through the calibrated pitch homography
 * to remove broadcast vertical perspective compression, clamps inside the unit analog disk,
 * scales past the deadzone by action intensity, and maps into pixel-circular joystick coordinates.
 */
export function computeJoystickInputVector(params: {
  analysis: DlsAnalysisResult;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  action: GestureActionType;
  isThroughPass?: boolean;
  resolution: ScreenResolution;
  layout?: HudControlLayout;
}): JoystickVectorInfo {
  const layout = normalizeHudLayout(params.layout);
  const radii = getAspectCorrectedJoystickRadii(params.resolution, layout);

  const sdx = params.toX - params.fromX;
  const sdy = params.toY - params.fromY;
  const sMag = Math.hypot(sdx, sdy);
  const screenUx = sMag > 0.05 ? sdx / sMag : 1;
  const screenUy = sMag > 0.05 ? sdy / sMag : 0;
  const screenAngleDeg = Math.round((Math.atan2(screenUy, screenUx) * 180) / Math.PI);

  let pitchUx = screenUx;
  let pitchUy = screenUy;
  let pitchAngleDeg = screenAngleDeg;
  let perspectiveCorrected = false;

  try {
    const homography = buildPitchHomography(
      params.analysis.pitchSegmentation?.polygon,
      params.analysis.pitchSegmentation?.cameraAngle
    );
    const pFrom = projectScreenToPitch(homography, params.fromX, params.fromY);
    const pTo = projectScreenToPitch(homography, params.toX, params.toY);
    const pdx = pTo.pitchXM - pFrom.pitchXM;
    const pdy = pTo.pitchYM - pFrom.pitchYM;
    const pMag = Math.hypot(pdx, pdy);

    if (pMag > 0.35) {
      pitchUx = pdx / pMag;
      pitchUy = pdy / pMag;
      pitchAngleDeg = Math.round((Math.atan2(pitchUy, pitchUx) * 180) / Math.PI);
      perspectiveCorrected = true;
    }
  } catch {
    // Fallback cleanly to screen unit vector if pitch segmentation is malformed
  }

  // Blend true metric pitch vector (78%) with broadcast camera vector (22%) so diagonal
  // passes/runs steer accurately down field corridors without perspective foreshortening.
  const rawBlendX = perspectiveCorrected ? pitchUx * 0.78 + screenUx * 0.22 : screenUx;
  const rawBlendY = perspectiveCorrected ? pitchUy * 0.78 + screenUy * 0.22 : screenUy;
  const blendMag = Math.hypot(rawBlendX, rawBlendY) || 1;
  const unitX = rawBlendX / blendMag;
  const unitY = rawBlendY / blendMag;
  const blendedAngleDeg = Math.round((Math.atan2(unitY, unitX) * 180) / Math.PI);

  // Action-dependent analog stick throw depth in [deadzone + margin .. 1.0]
  const minEscape = Math.min(0.5, layout.deadzonePct / 100 + 0.16);
  let targetThrow = 0.78;
  if (params.action === "GOAL") {
    targetThrow = 1.0;
  } else if (params.action === "DRIBBLE") {
    targetThrow = 0.94;
  } else if (params.action === "SHOOT") {
    targetThrow = 0.88;
  } else if (params.action === "PASS") {
    if (params.isThroughPass) {
      targetThrow = 0.86;
    } else {
      const distScale = Math.max(0, Math.min(1, sMag / 34));
      targetThrow = 0.62 + distScale * 0.24;
    }
  } else {
    // DEFEND jockeying
    targetThrow = 0.74;
  }

  const clampedThrow = Math.max(minEscape, Math.min(1.0, targetThrow));
  const normalizedX = Number((unitX * clampedThrow).toFixed(3));
  const normalizedY = Number((unitY * clampedThrow).toFixed(3));

  const joystickTargetPct = {
    x: clampPct(layout.joystickCenter.x + normalizedX * radii.rxPct, 2, 46),
    y: clampPct(layout.joystickCenter.y + normalizedY * radii.ryPct, 40, 98),
  };

  return {
    pitchAngleDeg,
    screenAngleDeg,
    blendedAngleDeg,
    normalizedX,
    normalizedY,
    magnitudePct: Math.round(clampedThrow * 100),
    deadzonePct: layout.deadzonePct,
    perspectiveCorrected,
    joystickOriginPct: { ...layout.joystickCenter },
    joystickTargetPct,
    radiiPct: {
      rx: radii.rxPct,
      ry: radii.ryPct,
      radiusPx: radii.radiusPx,
    },
  };
}

export type TouchStepCurveType =
  | "cubic_bezier"
  | "quadratic_bezier"
  | "micro_drift_hold"
  | "linear_fixed";

export interface SimulatedTouchStep {
  id: string;
  stepIndex: number;
  pointerId: 0 | 1;
  controlName: string;
  eventKind: "tap" | "hold" | "swipe";
  curveType: TouchStepCurveType;
  normStart: { x: number; y: number };
  normControl?: { x: number; y: number };
  normControl1?: { x: number; y: number };
  normControl2?: { x: number; y: number };
  normEnd: { x: number; y: number };
  curveWaypoints?: Array<{ x: number; y: number }>;
  pixelStart: { x: number; y: number };
  pixelControl?: { x: number; y: number };
  pixelControl1?: { x: number; y: number };
  pixelControl2?: { x: number; y: number };
  pixelEnd: { x: number; y: number };
  baseStartOffsetMs: number;
  startOffsetMs: number;
  baseDurationMs: number;
  durationMs: number;
  jitterOffsetPx: { dx: number; dy: number };
  adbCommand: string;
}

export interface GesturePlan {
  actionType: GestureActionType;
  triggerTimingId: ActionTimingTriggerId;
  actionTimingProfile: ActionTriggerTiming;
  menuTargetId?: MenuNavTargetId;
  subLabel: string;
  aimAngleDeg: number;
  humanizationApplied: boolean;
  humanizationConfig: HumanizationConfig;
  hudLayout: HudControlLayout;
  joystickVector: JoystickVectorInfo;
  reactionDelayMs: number;
  microPauseAppliedMs: number;
  cooldownBeforeNextMs: number;
  velocityProfile: "fitts_ballistic_settle" | "linear_constant";
  curveStrategySummary: string;
  activeTouchDurationMs: number;
  totalDurationMs: number;
  resolution: ScreenResolution;
  steps: SimulatedTouchStep[];
  adbScript: string;
  accessibilityServiceConfigJson: string;
  accessibilityKotlinSnippet: string;
}

export interface LiveTouchCursor {
  pointerId: 0 | 1;
  label: string;
  x: number;
  y: number;
  eventKind: "tap" | "hold" | "swipe";
  progress: number;
}

export interface ReactionWaitState {
  active: boolean;
  remainingMs: number;
  totalMs: number;
}

function clampPct(n: number, min = 2, max = 98): number {
  if (!Number.isFinite(n)) return 50;
  return Math.max(min, Math.min(max, Number(n.toFixed(2))));
}

/**
 * Box-Muller standard normal sample clamped to [-2.8, 2.8] to model natural motor variance.
 */
function gaussianRandom(): number {
  const u1 = Math.max(1e-7, Math.random());
  const u2 = Math.random();
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Math.max(-2.8, Math.min(2.8, z));
}

/**
 * Bounded bell-shaped random in [-1, 1] approximating natural human thumb variance.
 */
function bellRandom(): number {
  return gaussianRandom() / 2.8;
}

/**
 * Right-skewed log-normal sample mapped inside [min, max].
 * Real human reaction & inter-action intervals cluster briskly in the lower-mid range
 * with occasional natural slower tails instead of uniform or symmetric ticks.
 */
export function logNormalInRange(
  min: number,
  max: number,
  medianRatio = 0.36
): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (hi <= lo) return Math.round(lo);

  const z = gaussianRandom();
  // Positive skew factor via exp(sigma * z), shifted so z=0 maps near medianRatio
  const sigma = 0.46;
  const raw = Math.exp(sigma * z); // roughly [0.27 .. 3.62], median = 1.0
  const minRaw = Math.exp(sigma * -2.8);
  const maxRaw = Math.exp(sigma * 2.8);
  const normalized = (raw - minRaw) / (maxRaw - minRaw); // right-skewed [0..1]

  // Blend slightly toward configured medianRatio while preserving skewed tail
  const skewedT = Math.max(
    0,
    Math.min(1, normalized * 0.72 + medianRatio * 0.28 + bellRandom() * 0.08)
  );
  return Math.round(lo + (hi - lo) * skewedT);
}

/**
 * Samples a realistic cooldown gap between consecutive gestures, including occasional
 * micro-pauses (attention shifts / finger repositioning).
 */
export function sampleHumanInputIntervalMs(
  humanization: HumanizationConfig
): { intervalMs: number; microPauseAppliedMs: number } {
  if (!humanization.enabled) {
    return { intervalMs: 0, microPauseAppliedMs: 0 };
  }
  const baseGap = logNormalInRange(
    humanization.inputIntervalMinMs,
    humanization.inputIntervalMaxMs,
    0.38
  );
  const triggerMicroPause =
    Math.random() * 100 < Math.max(0, humanization.microPauseChancePct);
  const microPauseAppliedMs = triggerMicroPause
    ? logNormalInRange(90, 250, 0.35)
    : 0;
  return {
    intervalMs: baseGap + microPauseAppliedMs,
    microPauseAppliedMs,
  };
}

function toPixels(
  norm: { x: number; y: number },
  res: ScreenResolution
): { x: number; y: number } {
  return {
    x: Math.round((norm.x / 100) * res.width),
    y: Math.round((norm.y / 100) * res.height),
  };
}

function formatAdbCommand(
  kind: "tap" | "hold" | "swipe",
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  durationMs: number,
  c1?: { x: number; y: number },
  c2?: { x: number; y: number }
): string {
  if (kind === "tap") {
    return `adb shell input tap ${p1.x} ${p1.y}`;
  }
  if (kind === "swipe" && c1 && c2) {
    return `adb shell input swipe ${p1.x} ${p1.y} ${p2.x} ${p2.y} ${Math.round(
      durationMs
    )} # curve C(${c1.x},${c1.y} -> ${c2.x},${c2.y})`;
  }
  if (kind === "swipe" && c1) {
    return `adb shell input swipe ${p1.x} ${p1.y} ${p2.x} ${p2.y} ${Math.round(
      durationMs
    )} # curve Q(${c1.x},${c1.y})`;
  }
  return `adb shell input swipe ${p1.x} ${p1.y} ${p2.x} ${p2.y} ${Math.round(
    durationMs
  )}`;
}

export function mapDecisionToGestureAction(
  engine: DecisionEngineResult
): GestureActionType {
  if (engine.primaryAction === "SHOOT") {
    return engine.inShootingZone && engine.confidence >= 72 ? "GOAL" : "SHOOT";
  }
  if (
    engine.primaryAction === "PASS" ||
    engine.primaryAction === "THROUGH_PASS"
  ) {
    return "PASS";
  }
  if (engine.primaryAction === "DRIBBLE") return "DRIBBLE";
  return "DEFEND";
}

function computeGoalCornerTarget(
  analysis: DlsAnalysisResult,
  fallback: { toX: number; toY: number }
): { toX: number; toY: number } {
  const oppGk = analysis.players.find(
    (p) => p.team === "goalkeeper_opponent"
  );
  const dir = analysis.attackDirection;

  if (dir === "right_to_left") {
    const aimY = oppGk ? (oppGk.y > 50 ? 41 : 59) : 44;
    return { toX: 4, toY: aimY };
  }
  if (dir === "towards_goal") {
    const aimX = oppGk ? (oppGk.x > 50 ? 41 : 59) : 45;
    return { toX: aimX, toY: 16 };
  }
  if (dir === "left_to_right") {
    const aimY = oppGk ? (oppGk.y > 50 ? 41 : 59) : 44;
    return { toX: 96, toY: aimY };
  }
  return fallback;
}

function evalQuadraticBezier(
  p0: { x: number; y: number },
  c: { x: number; y: number },
  p1: { x: number; y: number },
  t: number
): { x: number; y: number } {
  const u = 1 - t;
  return {
    x: Number((u * u * p0.x + 2 * u * t * c.x + t * t * p1.x).toFixed(2)),
    y: Number((u * u * p0.y + 2 * u * t * c.y + t * t * p1.y).toFixed(2)),
  };
}

function evalCubicBezier(
  p0: { x: number; y: number },
  c1: { x: number; y: number },
  c2: { x: number; y: number },
  p1: { x: number; y: number },
  t: number
): { x: number; y: number } {
  const u = 1 - t;
  const u2 = u * u;
  const t2 = t * t;
  return {
    x: Number(
      (
        u2 * u * p0.x +
        3 * u2 * t * c1.x +
        3 * u * t2 * c2.x +
        t2 * t * p1.x
      ).toFixed(2)
    ),
    y: Number(
      (
        u2 * u * p0.y +
        3 * u2 * t * c1.y +
        3 * u * t2 * c2.y +
        t2 * t * p1.y
      ).toFixed(2)
    ),
  };
}

/**
 * Ensures tap/hold jitter never drifts outside the inner 58% safe ring of a button or
 * closer than 4.2% screen distance to any neighboring action button (prevents misclicks).
 */
export function clampTapInsideSafeZone(params: {
  anchor: HudButtonAnchor;
  rawJitterPctX: number;
  rawJitterPctY: number;
  resolution: ScreenResolution;
  neighbors?: HudButtonAnchor[];
  safeRatio?: number;
}): { x: number; y: number } {
  const {
    anchor,
    rawJitterPctX,
    rawJitterPctY,
    resolution,
    neighbors = [],
    safeRatio = 0.58,
  } = params;

  const safeRx = Math.max(0.8, anchor.radiusPct * safeRatio);
  const safeRy = Math.max(
    1.1,
    safeRx * (resolution.width / Math.max(1, resolution.height))
  );

  // Normalize offset into elliptical safe button disc
  const normDist = Math.hypot(rawJitterPctX / safeRx, rawJitterPctY / safeRy);
  let dx = rawJitterPctX;
  let dy = rawJitterPctY;
  if (normDist > 1) {
    dx = rawJitterPctX / normDist;
    dy = rawJitterPctY / normDist;
  }

  let candX = clampPct(anchor.x + dx);
  let candY = clampPct(anchor.y + dy);

  // Verify minimum separation from neighbor action buttons (B vs A vs C)
  for (const nb of neighbors) {
    if (nb.x === anchor.x && nb.y === anchor.y) continue;
    const distToNb = Math.hypot(candX - nb.x, candY - nb.y);
    const anchorToNb = Math.hypot(anchor.x - nb.x, anchor.y - nb.y);
    const minGuard = Math.min(4.4, anchorToNb * 0.55);
    if (distToNb < minGuard) {
      // Pull smoothly back toward anchor center until clear
      candX = clampPct(anchor.x + dx * 0.35);
      candY = clampPct(anchor.y + dy * 0.35);
    }
  }

  return { x: candX, y: candY };
}

function buildAccessibilityServiceJson(params: {
  actionType: GestureActionType;
  triggerTimingId: ActionTimingTriggerId;
  actionTimingProfile: ActionTriggerTiming;
  subLabel: string;
  resolution: ScreenResolution;
  humanization: HumanizationConfig;
  hudLayout: HudControlLayout;
  joystickVector: JoystickVectorInfo;
  reactionDelayMs: number;
  microPauseAppliedMs: number;
  cooldownBeforeNextMs: number;
  activeTouchDurationMs: number;
  steps: SimulatedTouchStep[];
}): string {
  const payload = {
    serviceProfile: "DLS_Accessibility_Touch_Bridge",
    androidApiMinimum: 24,
    mode: params.humanization.enabled ? "HUMANIZED_NATURAL" : "FIXED_ROBOTIC",
    preset: params.humanization.preset,
    targetResolution: {
      width: params.resolution.width,
      height: params.resolution.height,
    },
    tacticalAction: params.actionType,
    triggerTimingId: params.triggerTimingId,
    controlLabel: params.subLabel,
    joystickGeometry: {
      preset: params.hudLayout.preset,
      centerPct: params.hudLayout.joystickCenter,
      radiiPct: params.joystickVector.radiiPct,
      deadzonePct: params.hudLayout.deadzonePct,
    },
    inputVector: {
      pitchAngleDeg: params.joystickVector.pitchAngleDeg,
      screenAngleDeg: params.joystickVector.screenAngleDeg,
      blendedAngleDeg: params.joystickVector.blendedAngleDeg,
      normalizedX: params.joystickVector.normalizedX,
      normalizedY: params.joystickVector.normalizedY,
      magnitudePct: params.joystickVector.magnitudePct,
      perspectiveCorrected: params.joystickVector.perspectiveCorrected,
    },
    timingModel: {
      distribution: params.humanization.enabled ? "LOG_NORMAL_SKEWED" : "DETERMINISTIC",
      triggerProfile: params.actionTimingProfile,
      reactionDelayMs: params.reactionDelayMs,
      microPauseAppliedMs: params.microPauseAppliedMs,
      reactionDelayWindowMs: [
        params.actionTimingProfile.reactionDelayMinMs,
        params.actionTimingProfile.reactionDelayMaxMs,
      ],
      inputIntervalWindowMs: [
        params.humanization.inputIntervalMinMs,
        params.humanization.inputIntervalMaxMs,
      ],
      sampledCooldownBeforeNextMs: params.cooldownBeforeNextMs,
      durationVariancePct: params.humanization.enabled
        ? params.humanization.durationVariancePct
        : 0,
      velocityProfile: params.humanization.enabled
        ? "FITTS_BALLISTIC_SETTLE"
        : "LINEAR_CONSTANT",
      totalSequenceWindowMs: params.reactionDelayMs + params.activeTouchDurationMs,
    },
    spatialVariance: {
      curveMode: params.humanization.curveMode,
      curveIntensityPct: params.humanization.enabled
        ? params.humanization.curveIntensityPct
        : 0,
      tapJitterRadiusPx: params.humanization.enabled
        ? params.humanization.tapJitterPx
        : 0,
      safeButtonGuardEnabled: true,
    },
    strokes: params.steps.map((s) => ({
      stepIndex: s.stepIndex,
      pointerId: s.pointerId,
      controlName: s.controlName,
      gestureType:
        s.curveType === "cubic_bezier"
          ? "CUBIC_BEZIER_SWIPE"
          : s.curveType === "quadratic_bezier"
            ? "QUADRATIC_BEZIER_SWIPE"
            : s.curveType === "micro_drift_hold"
              ? "DRIFT_JITTERED_HOLD"
              : s.eventKind === "hold"
                ? "FIXED_HOLD"
                : "JITTERED_TAP",
      startDelayAfterReactionMs: s.startOffsetMs,
      durationMs: s.durationMs,
      pixelJitterDelta: s.jitterOffsetPx,
      pathPointsPx: {
        start: s.pixelStart,
        control: s.pixelControl ?? null,
        control1: s.pixelControl1 ?? null,
        control2: s.pixelControl2 ?? null,
        end: s.pixelEnd,
      },
    })),
  };
  return JSON.stringify(payload, null, 2);
}

function buildAccessibilityKotlinSnippet(params: {
  actionType: GestureActionType;
  reactionDelayMs: number;
  cooldownBeforeNextMs: number;
  humanization: HumanizationConfig;
  steps: SimulatedTouchStep[];
}): string {
  const strokeLines = params.steps
    .map((s, idx) => {
      const pathVar = `path${idx + 1}`;
      const startLine = `    val ${pathVar} = Path().apply { moveTo(${s.pixelStart.x}f, ${s.pixelStart.y}f)`;
      let curveLine = ` }`;
      if (s.eventKind === "swipe" && s.pixelControl1 && s.pixelControl2) {
        curveLine = `; cubicTo(${s.pixelControl1.x}f, ${s.pixelControl1.y}f, ${s.pixelControl2.x}f, ${s.pixelControl2.y}f, ${s.pixelEnd.x}f, ${s.pixelEnd.y}f) }`;
      } else if (s.eventKind === "swipe" && s.pixelControl) {
        curveLine = `; quadTo(${s.pixelControl.x}f, ${s.pixelControl.y}f, ${s.pixelEnd.x}f, ${s.pixelEnd.y}f) }`;
      } else if (
        s.eventKind === "swipe" ||
        (s.eventKind === "hold" &&
          (s.pixelStart.x !== s.pixelEnd.x || s.pixelStart.y !== s.pixelEnd.y))
      ) {
        curveLine = `; lineTo(${s.pixelEnd.x}f, ${s.pixelEnd.y}f) }`;
      }
      const strokeAdd = `    builder.addStroke(GestureDescription.StrokeDescription(${pathVar}, ${s.startOffsetMs}L, ${s.durationMs}L))`;
      return `${startLine}${curveLine}\n${strokeAdd}`;
    })
    .join("\n");

  const minDelay = params.humanization.enabled
    ? params.humanization.reactionDelayMinMs
    : 0;
  const maxDelay = params.humanization.enabled
    ? params.humanization.reactionDelayMaxMs
    : 0;

  return [
    `// Android AccessibilityService (API 24+) — Humanized ${params.actionType} Dispatch`,
    `// Reaction: ${minDelay}-${maxDelay}ms (log-normal) | Cooldown gap: ${params.cooldownBeforeNextMs}ms | Curve: ${params.humanization.enabled ? `${params.humanization.curveMode} (${params.humanization.curveIntensityPct}%)` : "off"}`,
    `fun dispatchHumanized${params.actionType}(service: AccessibilityService, nextEligibleAtMs: Long): Long {`,
    `  val cooldownWaitMs = (nextEligibleAtMs - System.currentTimeMillis()).coerceAtLeast(0L)`,
    `  val reactionDelayMs = maxOf(${params.reactionDelayMs}L, cooldownWaitMs)`,
    `  Handler(Looper.getMainLooper()).postDelayed({`,
    `    val builder = GestureDescription.Builder()`,
    strokeLines,
    `    service.dispatchGesture(builder.build(), null, null)`,
    `  }, reactionDelayMs)`,
    `  return System.currentTimeMillis() + reactionDelayMs + ${params.cooldownBeforeNextMs}L`,
    `}`,
  ].join("\n");
}

export function buildGesturePlan(
  analysis: DlsAnalysisResult,
  engine: DecisionEngineResult,
  resolutionId: ScreenResolutionId,
  overrideAction?: GestureActionType | null,
  humanization: HumanizationConfig = DEFAULT_HUMANIZATION_CONFIG,
  hudLayout: HudControlLayout = DEFAULT_HUD_LAYOUT
): GesturePlan {
  const safeHumanization = normalizeHumanizationConfig(humanization);
  const safeHudLayout = normalizeHudLayout(hudLayout);
  const resolution = SCREEN_RESOLUTIONS[resolutionId] || SCREEN_RESOLUTIONS["2400x1080"];
  const rawMapped = overrideAction || mapDecisionToGestureAction(engine);
  const resolvedAction: GestureActionType =
    rawMapped === "MENU_NAV" ? "PASS" : rawMapped;

  const fromX = engine.targetCoordinates.fromX;
  const fromY = engine.targetCoordinates.fromY;
  let toX = engine.targetCoordinates.toX;
  let toY = engine.targetCoordinates.toY;

  if (resolvedAction === "GOAL") {
    const corner = computeGoalCornerTarget(analysis, { toX, toY });
    toX = corner.toX;
    toY = corner.toY;
  }

  const isThrough = engine.primaryAction === "THROUGH_PASS";
  const triggerTimingId: ActionTimingTriggerId =
    resolvedAction === "PASS" && isThrough
      ? "THROUGH_PASS"
      : (resolvedAction as ActionTimingTriggerId);
  const triggerTiming = safeHumanization.actionTimings[triggerTimingId];

  const isHumanized = safeHumanization.enabled;
  const sampledButtonHoldMs = isHumanized
    ? logNormalInRange(
        triggerTiming.buttonHoldMinMs,
        triggerTiming.buttonHoldMaxMs,
        0.42
      )
    : Math.round(
        (triggerTiming.buttonHoldMinMs + triggerTiming.buttonHoldMaxMs) / 2
      );

  const joystickVector = computeJoystickInputVector({
    analysis,
    fromX,
    fromY,
    toX,
    toY,
    action: resolvedAction,
    isThroughPass: isThrough,
    resolution,
    layout: safeHudLayout,
  });

  const aimAngleDeg = joystickVector.blendedAngleDeg;
  const joyCenter = { ...safeHudLayout.joystickCenter };
  const joyDragEnd = { ...joystickVector.joystickTargetPct };

  const joyMinX = Math.max(2, joyCenter.x - joystickVector.radiiPct.rx * 1.45);
  const joyMaxX = Math.min(48, joyCenter.x + joystickVector.radiiPct.rx * 1.45);
  const joyMinY = Math.max(40, joyCenter.y - joystickVector.radiiPct.ry * 1.45);
  const joyMaxY = Math.min(98, joyCenter.y + joystickVector.radiiPct.ry * 1.45);

  const actionButtonNeighbors: HudButtonAnchor[] = [
    safeHudLayout.buttonB,
    safeHudLayout.buttonC,
    safeHudLayout.buttonA,
    safeHudLayout.sprintPoint,
  ];

  interface BaseStepDraft {
    pointerId: 0 | 1;
    controlName: string;
    eventKind: "tap" | "hold" | "swipe";
    normStart: { x: number; y: number };
    normEnd: { x: number; y: number };
    safeAnchor?: HudButtonAnchor;
    startOffsetMs: number;
    durationMs: number;
  }

  const rawSteps: BaseStepDraft[] = [];
  let subLabel = "";

  if (resolvedAction === "PASS") {
    subLabel = isThrough ? "Through Pass (C)" : "Ground Pass (B)";
    const btn = isThrough ? safeHudLayout.buttonC : safeHudLayout.buttonB;

    rawSteps.push({
      pointerId: 0,
      controlName: "Joystick Aim Vector",
      eventKind: "swipe",
      normStart: joyCenter,
      normEnd: joyDragEnd,
      startOffsetMs: 0,
      durationMs: 250,
    });
    rawSteps.push({
      pointerId: 1,
      controlName: btn.label,
      eventKind: isThrough ? "hold" : "tap",
      normStart: { x: btn.x, y: btn.y },
      normEnd: { x: btn.x, y: btn.y },
      safeAnchor: btn,
      startOffsetMs: triggerTiming.joystickLeadMs,
      durationMs: sampledButtonHoldMs,
    });
  } else if (resolvedAction === "SHOOT") {
    subLabel = "Shot Strike (A)";
    rawSteps.push({
      pointerId: 0,
      controlName: "Joystick Shot Aim",
      eventKind: "swipe",
      normStart: joyCenter,
      normEnd: joyDragEnd,
      startOffsetMs: 0,
      durationMs: 295,
    });
    rawSteps.push({
      pointerId: 1,
      controlName: safeHudLayout.buttonA.label,
      eventKind: "hold",
      normStart: {
        x: safeHudLayout.buttonA.x,
        y: safeHudLayout.buttonA.y,
      },
      normEnd: {
        x: safeHudLayout.buttonA.x,
        y: safeHudLayout.buttonA.y,
      },
      safeAnchor: safeHudLayout.buttonA,
      startOffsetMs: triggerTiming.joystickLeadMs,
      durationMs: sampledButtonHoldMs,
    });
  } else if (resolvedAction === "GOAL") {
    subLabel = "Goal Finish (Far-Post Aim + Charged A)";
    rawSteps.push({
      pointerId: 0,
      controlName: "Joystick Corner Aim",
      eventKind: "swipe",
      normStart: joyCenter,
      normEnd: joyDragEnd,
      startOffsetMs: 0,
      durationMs: 350,
    });
    rawSteps.push({
      pointerId: 1,
      controlName: "Button A (Charged Strike)",
      eventKind: "hold",
      normStart: {
        x: safeHudLayout.buttonA.x,
        y: safeHudLayout.buttonA.y,
      },
      normEnd: {
        x: safeHudLayout.buttonA.x,
        y: safeHudLayout.buttonA.y,
      },
      safeAnchor: safeHudLayout.buttonA,
      startOffsetMs: triggerTiming.joystickLeadMs,
      durationMs: sampledButtonHoldMs,
    });
  } else if (resolvedAction === "DRIBBLE") {
    subLabel = "Progressive Carry & Sprint";
    rawSteps.push({
      pointerId: 0,
      controlName: "Joystick Carry Drag",
      eventKind: "swipe",
      normStart: joyCenter,
      normEnd: joyDragEnd,
      startOffsetMs: 0,
      durationMs: Math.max(440, sampledButtonHoldMs + 90),
    });
    rawSteps.push({
      pointerId: 1,
      controlName: safeHudLayout.sprintPoint.label,
      eventKind: "hold",
      normStart: {
        x: safeHudLayout.sprintPoint.x,
        y: safeHudLayout.sprintPoint.y,
      },
      normEnd: {
        x: safeHudLayout.sprintPoint.x,
        y: safeHudLayout.sprintPoint.y,
      },
      safeAnchor: safeHudLayout.sprintPoint,
      startOffsetMs: triggerTiming.joystickLeadMs,
      durationMs: sampledButtonHoldMs,
    });
  } else {
    // DEFEND
    subLabel = "Switch & Contain Press (C + Hold B)";
    rawSteps.push({
      pointerId: 1,
      controlName: safeHudLayout.buttonC.label,
      eventKind: "tap",
      normStart: {
        x: safeHudLayout.buttonC.x,
        y: safeHudLayout.buttonC.y,
      },
      normEnd: {
        x: safeHudLayout.buttonC.x,
        y: safeHudLayout.buttonC.y,
      },
      safeAnchor: safeHudLayout.buttonC,
      startOffsetMs: 0,
      durationMs: 88,
    });
    rawSteps.push({
      pointerId: 0,
      controlName: "Joystick Contain Track",
      eventKind: "swipe",
      normStart: joyCenter,
      normEnd: joyDragEnd,
      startOffsetMs: triggerTiming.joystickLeadMs,
      durationMs: Math.max(380, sampledButtonHoldMs + 60),
    });
    rawSteps.push({
      pointerId: 1,
      controlName: safeHudLayout.buttonB.label,
      eventKind: "hold",
      normStart: {
        x: safeHudLayout.buttonB.x,
        y: safeHudLayout.buttonB.y,
      },
      normEnd: {
        x: safeHudLayout.buttonB.x,
        y: safeHudLayout.buttonB.y,
      },
      safeAnchor: safeHudLayout.buttonB,
      startOffsetMs: triggerTiming.joystickLeadMs + 65,
      durationMs: sampledButtonHoldMs,
    });
  }

  const baseReactionMs = isHumanized
    ? logNormalInRange(
        triggerTiming.reactionDelayMinMs,
        triggerTiming.reactionDelayMaxMs,
        0.36
      )
    : 0;

  const { intervalMs: baseIntervalMs, microPauseAppliedMs } =
    sampleHumanInputIntervalMs(safeHumanization);

  const cooldownBeforeNextMs = isHumanized
    ? Math.max(triggerTiming.postActionCooldownMs, baseIntervalMs)
    : 0;

  const reactionDelayMs = baseReactionMs + Math.round(microPauseAppliedMs * 0.45);

  const varianceRatio = isHumanized
    ? Math.max(0, Math.min(0.45, safeHumanization.durationVariancePct / 100))
    : 0;
  const jitterPxLimit = isHumanized
    ? Math.max(0, Math.min(26, safeHumanization.tapJitterPx))
    : 0;
  const curveRatio = isHumanized
    ? Math.max(0, Math.min(0.85, safeHumanization.curveIntensityPct / 100))
    : 0;

  const steps: SimulatedTouchStep[] = rawSteps.map((s, idx) => {
    // 1. Apply Gaussian tap/landing jitter inside button safe zone (prevents wrong-button misclicks)
    const jxPx = jitterPxLimit > 0 ? Math.round(bellRandom() * jitterPxLimit) : 0;
    const jyPx = jitterPxLimit > 0 ? Math.round(bellRandom() * jitterPxLimit) : 0;
    const rawJxPct =
      s.eventKind === "swipe" && isHumanized
        ? bellRandom() * joystickVector.radiiPct.rx * (safeHudLayout.deadzonePct / 100) * 0.48 +
          (jxPx / resolution.width) * 100
        : (jxPx / resolution.width) * 100;
    const rawJyPct =
      s.eventKind === "swipe" && isHumanized
        ? bellRandom() * joystickVector.radiiPct.ry * (safeHudLayout.deadzonePct / 100) * 0.48 +
          (jyPx / resolution.height) * 100
        : (jyPx / resolution.height) * 100;

    const normStart =
      s.eventKind !== "swipe" && s.safeAnchor
        ? clampTapInsideSafeZone({
            anchor: s.safeAnchor,
            rawJitterPctX: rawJxPct,
            rawJitterPctY: rawJyPct,
            resolution,
            neighbors: actionButtonNeighbors,
          })
        : {
            x: clampPct(s.normStart.x + rawJxPct),
            y: clampPct(s.normStart.y + rawJyPct),
          };

    const endJxPct =
      s.eventKind === "swipe" && jitterPxLimit > 0
        ? (Math.round(bellRandom() * Math.min(12, jitterPxLimit)) / resolution.width) * 100
        : rawJxPct;
    const endJyPct =
      s.eventKind === "swipe" && jitterPxLimit > 0
        ? (Math.round(bellRandom() * Math.min(12, jitterPxLimit)) / resolution.height) * 100
        : rawJyPct;

    // Human thumbs drift slightly (1-3px) during button holds instead of remaining pixel-locked
    let holdDriftX = 0;
    let holdDriftY = 0;
    if (s.eventKind === "hold" && isHumanized && (jitterPxLimit > 0 || varianceRatio > 0)) {
      const driftPxLimit = Math.max(2, Math.min(5, Math.round(jitterPxLimit * 0.45)));
      holdDriftX = (Math.round(bellRandom() * driftPxLimit) / resolution.width) * 100;
      holdDriftY = (Math.round(bellRandom() * driftPxLimit) / resolution.height) * 100;
    }

    const normEnd =
      s.eventKind === "swipe"
        ? {
            x: clampPct(s.normEnd.x + endJxPct, joyMinX, joyMaxX),
            y: clampPct(s.normEnd.y + endJyPct, joyMinY, joyMaxY),
          }
        : s.eventKind === "hold" && isHumanized
          ? s.safeAnchor
            ? clampTapInsideSafeZone({
                anchor: s.safeAnchor,
                rawJitterPctX: normStart.x - s.safeAnchor.x + holdDriftX,
                rawJitterPctY: normStart.y - s.safeAnchor.y + holdDriftY,
                resolution,
                neighbors: actionButtonNeighbors,
                safeRatio: 0.64,
              })
            : {
                x: clampPct(normStart.x + holdDriftX),
                y: clampPct(normStart.y + holdDriftY),
              }
          : normStart;

    // 2. Randomized inter-step offset & duration variance (log-normal skewed for natural cadence)
    const offsetDelta =
      s.startOffsetMs > 0 && varianceRatio > 0
        ? Math.round(bellRandom() * Math.min(42, s.startOffsetMs * varianceRatio))
        : 0;
    const startOffsetMs = Math.max(0, s.startOffsetMs + offsetDelta);

    const durFactor =
      varianceRatio > 0
        ? 1 + bellRandom() * (varianceRatio * 0.55) + (microPauseAppliedMs > 0 ? 0.03 : 0)
        : 1;
    const durationMs = clampInt(s.durationMs * durFactor, 55, 960);

    // 3. Variable movement curves (Cubic S-curve / Asymmetric J-arc / Quadratic)
    let curveType: TouchStepCurveType = isHumanized
      ? s.eventKind === "hold"
        ? "micro_drift_hold"
        : "linear_fixed"
      : "linear_fixed";
    let normControl: { x: number; y: number } | undefined;
    let normControl1: { x: number; y: number } | undefined;
    let normControl2: { x: number; y: number } | undefined;
    let pixelControl: { x: number; y: number } | undefined;
    let pixelControl1: { x: number; y: number } | undefined;
    let pixelControl2: { x: number; y: number } | undefined;
    let curveWaypoints: Array<{ x: number; y: number }> | undefined;

    if (s.eventKind === "swipe" && curveRatio > 0.02) {
      const sdx = normEnd.x - normStart.x;
      const sdy = normEnd.y - normStart.y;
      const len = Math.hypot(sdx, sdy) || 1;
      const perpX = -sdy / len;
      const perpY = sdx / len;

      const useCubic =
        safeHumanization.curveMode === "cubic_s_curve" ||
        (safeHumanization.curveMode === "adaptive" && Math.random() < 0.78);

      if (useCubic) {
        curveType = "cubic_bezier";
        const sign1 = Math.random() >= 0.5 ? 1 : -1;
        const isSCurve =
          safeHumanization.curveMode === "cubic_s_curve" || Math.random() < 0.62;
        const sign2 = isSCurve ? -sign1 : sign1;

        const t1 = 0.24 + Math.random() * 0.14;
        const t2 = 0.62 + Math.random() * 0.16;
        const amp1 = len * curveRatio * (0.52 + Math.random() * 0.55) * sign1;
        const amp2 = len * curveRatio * (0.36 + Math.random() * 0.52) * sign2;

        normControl1 = {
          x: clampPct(normStart.x + sdx * t1 + perpX * amp1, joyMinX, joyMaxX),
          y: clampPct(normStart.y + sdy * t1 + perpY * amp1, joyMinY, joyMaxY),
        };
        normControl2 = {
          x: clampPct(normStart.x + sdx * t2 + perpX * amp2, joyMinX, joyMaxX),
          y: clampPct(normStart.y + sdy * t2 + perpY * amp2, joyMinY, joyMaxY),
        };
        normControl = {
          x: clampPct((normControl1.x + normControl2.x) / 2, joyMinX, joyMaxX),
          y: clampPct((normControl1.y + normControl2.y) / 2, joyMinY, joyMaxY),
        };

        pixelControl1 = toPixels(normControl1, resolution);
        pixelControl2 = toPixels(normControl2, resolution);
        pixelControl = toPixels(normControl, resolution);

        curveWaypoints = [0, 0.16, 0.33, 0.5, 0.67, 0.84, 1].map((t) =>
          evalCubicBezier(normStart, normControl1!, normControl2!, normEnd, t)
        );
      } else {
        curveType = "quadratic_bezier";
        const sign = Math.random() >= 0.5 ? 1 : -1;
        const arcAmplitude =
          len * curveRatio * (0.65 + Math.random() * 0.45) * sign;
        const alongShift = 0.42 + Math.random() * 0.16;

        normControl = {
          x: clampPct(
            normStart.x + sdx * alongShift + perpX * arcAmplitude,
            joyMinX,
            joyMaxX
          ),
          y: clampPct(
            normStart.y + sdy * alongShift + perpY * arcAmplitude,
            joyMinY,
            joyMaxY
          ),
        };
        pixelControl = toPixels(normControl, resolution);

        curveWaypoints = [0, 0.2, 0.4, 0.6, 0.8, 1].map((t) =>
          evalQuadraticBezier(normStart, normControl!, normEnd, t)
        );
      }
    }

    const pixelStart = toPixels(normStart, resolution);
    const pixelEnd = toPixels(normEnd, resolution);

    return {
      id: `step-${idx + 1}`,
      stepIndex: idx + 1,
      pointerId: s.pointerId,
      controlName: s.controlName,
      eventKind: s.eventKind,
      curveType,
      normStart,
      normControl,
      normControl1,
      normControl2,
      normEnd,
      curveWaypoints,
      pixelStart,
      pixelControl,
      pixelControl1,
      pixelControl2,
      pixelEnd,
      baseStartOffsetMs: s.startOffsetMs,
      startOffsetMs,
      baseDurationMs: s.durationMs,
      durationMs,
      jitterOffsetPx: { dx: jxPx, dy: jyPx },
      adbCommand: formatAdbCommand(
        s.eventKind,
        pixelStart,
        pixelEnd,
        durationMs,
        pixelControl1 ?? pixelControl,
        pixelControl2
      ),
    };
  });

  const activeTouchDurationMs = steps.reduce(
    (max, s) => Math.max(max, s.startOffsetMs + s.durationMs),
    0
  );
  const totalDurationMs = reactionDelayMs + activeTouchDurationMs;

  const swipeSteps = steps.filter((s) => s.eventKind === "swipe");
  const curveStrategySummary = !isHumanized
    ? "Linear fixed"
    : swipeSteps.some((s) => s.curveType === "cubic_bezier")
      ? `Cubic Bézier (${safeHumanization.curveIntensityPct}%)`
      : swipeSteps.some((s) => s.curveType === "quadratic_bezier")
        ? `Quadratic Arc (${safeHumanization.curveIntensityPct}%)`
        : "Jittered Touch";

  const adbScript = [
    `# DLS Gesture Sequence: ${resolvedAction} (${subLabel})`,
    `# Mode: ${isHumanized ? "Humanized Anti-Detection" : "Fixed Robotic"} | Reaction Delay: ${reactionDelayMs}ms | Post-Cooldown: ${cooldownBeforeNextMs}ms`,
    `# Curve: ${curveStrategySummary} | Target Resolution: ${resolution.width}x${resolution.height}`,
    isHumanized && reactionDelayMs > 0
      ? `sleep ${(reactionDelayMs / 1000).toFixed(3)} # log-normal human reaction time`
      : "# 0ms reaction delay",
    ...steps.map((s) => s.adbCommand),
    isHumanized && cooldownBeforeNextMs > 0
      ? `sleep ${(cooldownBeforeNextMs / 1000).toFixed(3)} # randomized inter-action cooldown`
      : "# 0ms inter-action cooldown",
  ].join("\n");

  const accessibilityServiceConfigJson = buildAccessibilityServiceJson({
    actionType: resolvedAction,
    triggerTimingId,
    actionTimingProfile: triggerTiming,
    subLabel,
    resolution,
    humanization: safeHumanization,
    hudLayout: safeHudLayout,
    joystickVector,
    reactionDelayMs,
    microPauseAppliedMs,
    cooldownBeforeNextMs,
    activeTouchDurationMs,
    steps,
  });

  const accessibilityKotlinSnippet = buildAccessibilityKotlinSnippet({
    actionType: resolvedAction,
    reactionDelayMs,
    cooldownBeforeNextMs,
    humanization: safeHumanization,
    steps,
  });

  return {
    actionType: resolvedAction,
    triggerTimingId,
    actionTimingProfile: triggerTiming,
    subLabel,
    aimAngleDeg,
    humanizationApplied: isHumanized,
    humanizationConfig: safeHumanization,
    hudLayout: safeHudLayout,
    joystickVector,
    reactionDelayMs,
    microPauseAppliedMs,
    cooldownBeforeNextMs,
    velocityProfile: isHumanized ? "fitts_ballistic_settle" : "linear_constant",
    curveStrategySummary,
    activeTouchDurationMs,
    totalDurationMs,
    resolution,
    steps,
    adbScript,
    accessibilityServiceConfigJson,
    accessibilityKotlinSnippet,
  };
}

/**
 * Generates a humanized, anti-misclick GesturePlan for DLS menu navigation screens
 * (Career Kickoff, Team Management, Half-Time Resume, Post-Match Continue, Pause, Skip Replay).
 */
export function buildMenuNavigationGesturePlan(
  menuTargetId: MenuNavTargetId,
  resolutionId: ScreenResolutionId,
  humanization: HumanizationConfig = DEFAULT_HUMANIZATION_CONFIG,
  hudLayout: HudControlLayout = DEFAULT_HUD_LAYOUT
): GesturePlan {
  const safeHumanization = normalizeHumanizationConfig(humanization);
  const safeHudLayout = normalizeHudLayout(hudLayout);
  const resolution = SCREEN_RESOLUTIONS[resolutionId] || SCREEN_RESOLUTIONS["2400x1080"];
  const anchor = safeHudLayout.menuAnchors[menuTargetId];
  const triggerTiming = safeHumanization.actionTimings.MENU_NAV;
  const isHumanized = safeHumanization.enabled;

  const reactionDelayMs = isHumanized
    ? logNormalInRange(
        triggerTiming.reactionDelayMinMs,
        triggerTiming.reactionDelayMaxMs,
        0.42
      )
    : 0;
  const { intervalMs: baseIntervalMs, microPauseAppliedMs } =
    sampleHumanInputIntervalMs(safeHumanization);
  const cooldownBeforeNextMs = isHumanized
    ? Math.max(triggerTiming.postActionCooldownMs, baseIntervalMs)
    : 0;

  const jitterPxLimit = isHumanized
    ? Math.max(0, Math.min(20, safeHumanization.tapJitterPx))
    : 0;
  const jxPx = jitterPxLimit > 0 ? Math.round(bellRandom() * jitterPxLimit) : 0;
  const jyPx = jitterPxLimit > 0 ? Math.round(bellRandom() * jitterPxLimit) : 0;
  const rawJxPct = (jxPx / resolution.width) * 100;
  const rawJyPct = (jyPx / resolution.height) * 100;

  const normStart = clampTapInsideSafeZone({
    anchor,
    rawJitterPctX: rawJxPct,
    rawJitterPctY: rawJyPct,
    resolution,
    neighbors: Object.values(safeHudLayout.menuAnchors),
    safeRatio: 0.56,
  });

  const driftPx = isHumanized ? Math.round(bellRandom() * 2) : 0;
  const normEnd = isHumanized
    ? clampTapInsideSafeZone({
        anchor,
        rawJitterPctX: normStart.x - anchor.x + (driftPx / resolution.width) * 100,
        rawJitterPctY: normStart.y - anchor.y + (driftPx / resolution.height) * 100,
        resolution,
        neighbors: Object.values(safeHudLayout.menuAnchors),
        safeRatio: 0.6,
      })
    : normStart;

  const durationMs = isHumanized
    ? logNormalInRange(triggerTiming.buttonHoldMinMs, triggerTiming.buttonHoldMaxMs, 0.44)
    : Math.round((triggerTiming.buttonHoldMinMs + triggerTiming.buttonHoldMaxMs) / 2);

  const pixelStart = toPixels(normStart, resolution);
  const pixelEnd = toPixels(normEnd, resolution);

  const step: SimulatedTouchStep = {
    id: "step-1",
    stepIndex: 1,
    pointerId: 0,
    controlName: anchor.label,
    eventKind: isHumanized ? "hold" : "tap",
    curveType: isHumanized ? "micro_drift_hold" : "linear_fixed",
    normStart,
    normEnd,
    pixelStart,
    pixelEnd,
    baseStartOffsetMs: 0,
    startOffsetMs: 0,
    baseDurationMs: durationMs,
    durationMs,
    jitterOffsetPx: { dx: jxPx, dy: jyPx },
    adbCommand: formatAdbCommand("tap", pixelStart, pixelEnd, durationMs),
  };

  const radii = getAspectCorrectedJoystickRadii(resolution, safeHudLayout);
  const joystickVector: JoystickVectorInfo = {
    pitchAngleDeg: 0,
    screenAngleDeg: 0,
    blendedAngleDeg: 0,
    normalizedX: 0,
    normalizedY: 0,
    magnitudePct: 0,
    deadzonePct: safeHudLayout.deadzonePct,
    perspectiveCorrected: false,
    joystickOriginPct: { ...safeHudLayout.joystickCenter },
    joystickTargetPct: { ...safeHudLayout.joystickCenter },
    radiiPct: { rx: radii.rxPct, ry: radii.ryPct, radiusPx: radii.radiusPx },
  };

  const subLabel = `Menu · ${anchor.label}`;
  const curveStrategySummary = isHumanized
    ? `Safe Menu Tap (±${Math.round(anchor.radiusPct * 0.56)}% guard)`
    : "Fixed Menu Tap";

  const adbScript = [
    `# DLS Menu Navigation: ${anchor.label}`,
    `# Reaction: ${reactionDelayMs}ms | Anti-Double-Tap Cooldown: ${cooldownBeforeNextMs}ms | Res: ${resolution.width}x${resolution.height}`,
    isHumanized && reactionDelayMs > 0
      ? `sleep ${(reactionDelayMs / 1000).toFixed(3)} # deliberate human menu read time`
      : "# 0ms reaction delay",
    step.adbCommand,
    isHumanized && cooldownBeforeNextMs > 0
      ? `sleep ${(cooldownBeforeNextMs / 1000).toFixed(3)} # transition cooldown`
      : "# 0ms transition cooldown",
  ].join("\n");

  const accessibilityServiceConfigJson = buildAccessibilityServiceJson({
    actionType: "MENU_NAV",
    triggerTimingId: "MENU_NAV",
    actionTimingProfile: triggerTiming,
    subLabel,
    resolution,
    humanization: safeHumanization,
    hudLayout: safeHudLayout,
    joystickVector,
    reactionDelayMs,
    microPauseAppliedMs,
    cooldownBeforeNextMs,
    activeTouchDurationMs: durationMs,
    steps: [step],
  });

  const accessibilityKotlinSnippet = buildAccessibilityKotlinSnippet({
    actionType: "MENU_NAV",
    reactionDelayMs,
    cooldownBeforeNextMs,
    humanization: safeHumanization,
    steps: [step],
  });

  return {
    actionType: "MENU_NAV",
    triggerTimingId: "MENU_NAV",
    actionTimingProfile: triggerTiming,
    menuTargetId,
    subLabel,
    aimAngleDeg: 0,
    humanizationApplied: isHumanized,
    humanizationConfig: safeHumanization,
    hudLayout: safeHudLayout,
    joystickVector,
    reactionDelayMs,
    microPauseAppliedMs,
    cooldownBeforeNextMs,
    velocityProfile: isHumanized ? "fitts_ballistic_settle" : "linear_constant",
    curveStrategySummary,
    activeTouchDurationMs: durationMs,
    totalDurationMs: reactionDelayMs + durationMs,
    resolution,
    steps: [step],
    adbScript,
    accessibilityServiceConfigJson,
    accessibilityKotlinSnippet,
  };
}

/**
 * Evaluates a touch step's position along a Cubic or Quadratic Bézier curve with
 * Fitts'-law ballistic launch + deceleration settle when humanization is enabled.
 */
export function evaluateTouchStepPoint(
  step: SimulatedTouchStep,
  rawProgress: number,
  humanized: boolean
): { x: number; y: number; easedProgress: number } {
  const clamped = Math.max(0, Math.min(1, rawProgress));
  // Fitts' law: fast initial ballistic acceleration followed by gentle target settle
  const smooth = clamped * clamped * (3 - 2 * clamped);
  const cubicOut = 1 - Math.pow(1 - clamped, 3);
  const t = humanized ? smooth * 0.42 + cubicOut * 0.58 : clamped;

  if (step.eventKind === "swipe" && step.normControl1 && step.normControl2) {
    const pt = evalCubicBezier(
      step.normStart,
      step.normControl1,
      step.normControl2,
      step.normEnd,
      t
    );
    return { x: pt.x, y: pt.y, easedProgress: t };
  }

  if (step.eventKind === "swipe" && step.normControl) {
    const pt = evalQuadraticBezier(
      step.normStart,
      step.normControl,
      step.normEnd,
      t
    );
    return { x: pt.x, y: pt.y, easedProgress: t };
  }

  // Subtle thumb pad drift during holds (micro tremor)
  const driftWave =
    humanized && step.eventKind === "hold"
      ? Math.sin(clamped * Math.PI * 3.5) * 0.08
      : 0;

  return {
    x: Number(
      (
        step.normStart.x +
        (step.normEnd.x - step.normStart.x) * t +
        driftWave
      ).toFixed(2)
    ),
    y: Number(
      (
        step.normStart.y +
        (step.normEnd.y - step.normStart.y) * t +
        driftWave * 0.7
      ).toFixed(2)
    ),
    easedProgress: t,
  };
}

/**
 * Dispatches real synthetic PointerEvents on the target DOM surface so browser
 * listeners / canvas overlays receive genuine coordinates during live simulation.
 */
export function dispatchSyntheticPointerEvent(
  targetEl: HTMLElement | null,
  eventType: "pointerdown" | "pointermove" | "pointerup",
  normX: number,
  normY: number,
  pointerId: number
) {
  if (!targetEl || typeof PointerEvent === "undefined") return;
  const rect = targetEl.getBoundingClientRect();
  const clientX = rect.left + (normX / 100) * rect.width;
  const clientY = rect.top + (normY / 100) * rect.height;

  const evt = new PointerEvent(eventType, {
    bubbles: true,
    cancelable: true,
    pointerId: pointerId + 1,
    pointerType: "touch",
    isPrimary: pointerId === 0,
    clientX,
    clientY,
    pressure: eventType === "pointerup" ? 0 : 0.7,
  });
  targetEl.dispatchEvent(evt);
}

/**
 * Evaluates active touch cursor positions at elapsed time tMs inside a GesturePlan,
 * respecting the initial human reaction delay before fingers touch the screen.
 */
export function sampleCursorsAtTime(
  plan: GesturePlan,
  elapsedMs: number
): {
  cursors: LiveTouchCursor[];
  activeStepIds: string[];
  reactionWait: ReactionWaitState | null;
} {
  if (plan.reactionDelayMs > 0 && elapsedMs < plan.reactionDelayMs) {
    return {
      cursors: [],
      activeStepIds: [],
      reactionWait: {
        active: true,
        remainingMs: Math.max(0, Math.ceil(plan.reactionDelayMs - elapsedMs)),
        totalMs: plan.reactionDelayMs,
      },
    };
  }

  const touchElapsed = elapsedMs - plan.reactionDelayMs;
  const cursors: LiveTouchCursor[] = [];
  const activeStepIds: string[] = [];

  for (const step of plan.steps) {
    const start = step.startOffsetMs;
    const end = step.startOffsetMs + step.durationMs;
    if (touchElapsed >= start && touchElapsed <= end) {
      const rawProgress = Math.max(
        0,
        Math.min(1, (touchElapsed - start) / Math.max(1, step.durationMs))
      );
      const { x, y, easedProgress } = evaluateTouchStepPoint(
        step,
        rawProgress,
        plan.humanizationApplied
      );
      cursors.push({
        pointerId: step.pointerId,
        label: step.controlName,
        x,
        y,
        eventKind: step.eventKind,
        progress: easedProgress,
      });
      activeStepIds.push(step.id);
    }
  }

  return { cursors, activeStepIds, reactionWait: null };
}

export const ALL_GESTURE_ACTIONS: Array<{
  id: GestureActionType;
  label: string;
  visionMatch?: TacticalAction[];
}> = [
  { id: "PASS", label: "Pass", visionMatch: ["PASS", "THROUGH_PASS"] },
  { id: "SHOOT", label: "Shoot", visionMatch: ["SHOOT"] },
  { id: "DRIBBLE", label: "Dribble", visionMatch: ["DRIBBLE"] },
  { id: "DEFEND", label: "Defend", visionMatch: ["DEFEND"] },
  { id: "GOAL", label: "Goal", visionMatch: ["SHOOT"] },
];
