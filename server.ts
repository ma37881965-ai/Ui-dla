import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { AndroidBridgeManager } from "./androidBridge.ts";
import {
  CloudVisionOptimizer,
  type CloudVisionProfile,
} from "./cloudOptimizer.ts";
import { buildProjectZip, collectProjectFiles } from "./projectPackager.ts";
import type { DlsAnalysisResult } from "./src/types/dls.ts";
import { evaluateGameStateMatrix } from "./src/utils/decisionEngine.ts";
import { buildGesturePlan } from "./src/utils/gestureSimulator.ts";
import {
  isCyanCamoKitHint,
  shouldSwapTeamsForLockedKit,
} from "./src/utils/teamKitProfile.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProduction = process.env.NODE_ENV === "production";
const PORT = isProduction && process.env.PORT ? Number(process.env.PORT) : 3000;

function createAiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY is missing in the server environment.");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

const bboxSchema = {
  type: Type.OBJECT,
  properties: {
    xMin: {
      type: Type.NUMBER,
      description: "Left edge of bounding box (0-100 percentage of image width).",
    },
    yMin: {
      type: Type.NUMBER,
      description: "Top edge of bounding box (0-100 percentage of image height).",
    },
    xMax: {
      type: Type.NUMBER,
      description: "Right edge of bounding box (0-100 percentage of image width).",
    },
    yMax: {
      type: Type.NUMBER,
      description: "Bottom edge of bounding box (0-100 percentage of image height).",
    },
  },
  required: ["xMin", "yMin", "xMax", "yMax"],
};

const pointSchema = {
  type: Type.OBJECT,
  properties: {
    x: { type: Type.NUMBER, description: "Horizontal percentage 0 to 100." },
    y: { type: Type.NUMBER, description: "Vertical percentage 0 to 100." },
  },
  required: ["x", "y"],
};

const analysisSchema = {
  type: Type.OBJECT,
  properties: {
    isValidGameplay: {
      type: Type.BOOLEAN,
      description:
        "True if the image shows a soccer/football video game or match scene (such as Dream League Soccer). False if it is unrelated.",
    },
    invalidReasonBn: {
      type: Type.STRING,
      description:
        "If isValidGameplay is false, a polite message in Bengali explaining that a Dream League Soccer gameplay screenshot is needed.",
    },
    ourTeamColor: {
      type: Type.STRING,
      description: "Detected jersey color of the user's team (e.g., Red & White).",
    },
    opponentTeamColor: {
      type: Type.STRING,
      description: "Detected jersey color of the opponent team (e.g., Blue).",
    },
    attackDirection: {
      type: Type.STRING,
      description:
        "One of: left_to_right, right_to_left, towards_goal, unclear",
    },
    pitchSegmentation: {
      type: Type.OBJECT,
      description:
        "Semantic segmentation of the visible playable grass football pitch in 0-100% image coordinates, excluding stands, ad boards, and HUD overlays.",
      properties: {
        polygon: {
          type: Type.ARRAY,
          description:
            "4 to 8 clockwise vertices tracing the visible playable green pitch boundary (touchlines, goal lines, or viewport edges where turf fills the frame).",
          items: pointSchema,
        },
        penaltyBoxPolygon: {
          type: Type.ARRAY,
          description:
            "Optional 4 clockwise vertices tracing the visible penalty area lines if clearly visible on screen; empty array otherwise.",
          items: pointSchema,
        },
        coveragePercent: {
          type: Type.NUMBER,
          description:
            "Estimated percentage (0-100) of the frame area occupied by the playable grass pitch.",
        },
        cameraAngle: {
          type: Type.STRING,
          description:
            "One of: broadcast_wide, tele_angled, goal_line, close_up",
        },
      },
      required: ["polygon", "coveragePercent", "cameraAngle"],
    },
    ball: {
      type: Type.OBJECT,
      properties: {
        x: {
          type: Type.NUMBER,
          description: "Ball horizontal center as percentage 0 to 100 from left edge.",
        },
        y: {
          type: Type.NUMBER,
          description: "Ball vertical center as percentage 0 to 100 from top edge.",
        },
        bbox: {
          ...bboxSchema,
          description: "Tight bounding box enclosing the football in 0-100% image space.",
        },
        confidence: {
          type: Type.NUMBER,
          description: "Detection confidence score from 50 to 99.",
        },
        carrier: {
          type: Type.STRING,
          description: "Who currently controls or is closest to the ball: ours, opponent, or loose.",
        },
        pitchZone: {
          type: Type.STRING,
          description:
            "Tactical zone of the ball, e.g., Opponent Penalty Arc, Right Wing Final Third, Own Defensive Third, Central Midfield.",
        },
      },
      required: ["x", "y", "bbox", "confidence", "carrier", "pitchZone"],
    },
    players: {
      type: Type.ARRAY,
      description:
        "All clearly visible players on the pitch (aim for 6 to 18 players) with tight full-body bounding boxes.",
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          trackId: {
            type: Type.STRING,
            description:
              "Consistent tracking identifier across frames, e.g. OUR-09, OUR-07, OPP-04, GK-OUR, GK-OPP.",
          },
          team: {
            type: Type.STRING,
            description: "One of: ours, opponent, goalkeeper_ours, goalkeeper_opponent",
          },
          role: {
            type: Type.STRING,
            description: "Short football position role like GK, CB, LB, RB, CM, CAM, LW, RW, ST.",
          },
          label: {
            type: Type.STRING,
            description: "Visible player name/number (e.g., Lucas #9) or concise role label.",
          },
          x: {
            type: Type.NUMBER,
            description: "Player center horizontal position as percentage 0 to 100 from left edge.",
          },
          y: {
            type: Type.NUMBER,
            description: "Player center vertical position as percentage 0 to 100 from top edge.",
          },
          bbox: {
            ...bboxSchema,
            description:
              "Tight bounding box enclosing the player's full body from head to boots in 0-100% image coordinates.",
          },
          confidence: {
            type: Type.NUMBER,
            description: "Detection confidence score from 55 to 99.",
          },
          hasBall: { type: Type.BOOLEAN },
          isControlled: {
            type: Type.BOOLEAN,
            description:
              "True if this player has the active selection arrow/ring or is controlling the ball for our team.",
          },
          markingStatus: {
            type: Type.STRING,
            description: "One of: free, marked, pressing",
          },
        },
        required: [
          "id",
          "trackId",
          "team",
          "role",
          "label",
          "x",
          "y",
          "bbox",
          "confidence",
          "hasBall",
          "isControlled",
          "markingStatus",
        ],
      },
    },
    matchSituation: {
      type: Type.OBJECT,
      properties: {
        phase: {
          type: Type.STRING,
          description: "One of: attacking, counter_attack, build_up, defending, set_piece",
        },
        summaryEn: {
          type: Type.STRING,
          description: "Concise 1-sentence tactical summary in English.",
        },
        summaryBn: {
          type: Type.STRING,
          description: "Clear 2-sentence summary of the current match situation in natural Bengali.",
        },
        pressureLevel: {
          type: Type.STRING,
          description: "One of: low, medium, high",
        },
        keyObservationBn: {
          type: Type.STRING,
          description: "Short Bengali phrase highlighting the key space, threat, or passing lane.",
        },
      },
      required: ["phase", "summaryEn", "summaryBn", "pressureLevel", "keyObservationBn"],
    },
    recommendation: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: "Must be strictly one of: PASS, THROUGH_PASS, SHOOT, DRIBBLE, DEFEND",
        },
        actionLabelBn: {
          type: Type.STRING,
          description:
            "Bengali label for the recommended action, e.g., 'থ্রু পাস দিন (Through Pass)', 'শট নিন (Shoot)', 'পাস দিন (Pass)', 'ড্রিবল করুন (Dribble)', or 'ডিফেন্ড করুন (Defend)'.",
        },
        dlsButtonHint: {
          type: Type.STRING,
          description:
            "Dream League Soccer touch control hint, e.g., 'Tap B (Short Pass)', 'Tap C (Lofted Through) or B', 'Press A (Power Shot)', 'Use Joystick + Sprint', 'Hold B (Press) / Tap C (Switch)'.",
        },
        confidence: {
          type: Type.NUMBER,
          description: "Confidence score between 50 and 99.",
        },
        targetCoordinates: {
          type: Type.OBJECT,
          description:
            "Start and end percentage coordinates (0-100) for drawing the tactical arrow on the screenshot.",
          properties: {
            fromX: { type: Type.NUMBER },
            fromY: { type: Type.NUMBER },
            toX: { type: Type.NUMBER },
            toY: { type: Type.NUMBER },
          },
          required: ["fromX", "fromY", "toX", "toY"],
        },
        explanationBn: {
          type: Type.STRING,
          description:
            "Clear, natural Bengali explanation (3 to 4 sentences) explaining why this exact decision is best based on ball location, teammates, open space, and opponent defenders.",
        },
        stepByStepBn: {
          type: Type.ARRAY,
          description: "2 to 3 short, practical bullet steps in Bengali telling the player how to execute it.",
          items: { type: Type.STRING },
        },
        alternativeAction: {
          type: Type.STRING,
          description: "Backup action: one of PASS, THROUGH_PASS, SHOOT, DRIBBLE, DEFEND.",
        },
        alternativeReasonBn: {
          type: Type.STRING,
          description: "1 to 2 sentences in Bengali explaining when to choose the backup option.",
        },
      },
      required: [
        "action",
        "actionLabelBn",
        "dlsButtonHint",
        "confidence",
        "targetCoordinates",
        "explanationBn",
        "stepByStepBn",
        "alternativeAction",
        "alternativeReasonBn",
      ],
    },
  },
  required: [
    "isValidGameplay",
    "ourTeamColor",
    "opponentTeamColor",
    "attackDirection",
    "pitchSegmentation",
    "ball",
    "players",
    "matchSituation",
    "recommendation",
  ],
};

function clampPct(n: unknown, fallback = 50): number {
  const num = typeof n === "number" ? n : Number(n);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Number(num.toFixed(2))));
}

function computePolygonAreaPct(points: Array<{ x: number; y: number }>): number {
  if (points.length < 3) return 0;
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const j = (i + 1) % points.length;
    area += points[i].x * points[j].y - points[j].x * points[i].y;
  }
  return Math.min(100, Math.max(0, Math.round((Math.abs(area) / 2) / 100)));
}

function sanitizeBbox(
  rawBbox: { xMin?: number; yMin?: number; xMax?: number; yMax?: number } | undefined,
  centerX: number,
  centerY: number,
  defaultHalfW: number,
  defaultHalfH: number
) {
  let xMin = clampPct(rawBbox?.xMin, centerX - defaultHalfW);
  let yMin = clampPct(rawBbox?.yMin, centerY - defaultHalfH);
  let xMax = clampPct(rawBbox?.xMax, centerX + defaultHalfW);
  let yMax = clampPct(rawBbox?.yMax, centerY + defaultHalfH);

  if (xMax <= xMin + 0.5) {
    xMin = clampPct(centerX - defaultHalfW);
    xMax = clampPct(centerX + defaultHalfW);
  }
  if (yMax <= yMin + 0.5) {
    yMin = clampPct(centerY - defaultHalfH);
    yMax = clampPct(centerY + defaultHalfH);
  }
  return { xMin, yMin, xMax, yMax };
}

const fastAnalysisSchema = {
  type: Type.OBJECT,
  properties: {
    isValidGameplay: { type: Type.BOOLEAN },
    invalidReasonBn: { type: Type.STRING },
    ourTeamColor: { type: Type.STRING },
    opponentTeamColor: { type: Type.STRING },
    attackDirection: { type: Type.STRING },
    pitchSegmentation: {
      type: Type.OBJECT,
      properties: {
        polygon: { type: Type.ARRAY, items: pointSchema },
        coveragePercent: { type: Type.NUMBER },
        cameraAngle: { type: Type.STRING },
      },
      required: ["polygon", "coveragePercent", "cameraAngle"],
    },
    ball: {
      type: Type.OBJECT,
      properties: {
        x: { type: Type.NUMBER },
        y: { type: Type.NUMBER },
        bbox: bboxSchema,
        confidence: { type: Type.NUMBER },
        carrier: { type: Type.STRING },
        pitchZone: { type: Type.STRING },
      },
      required: ["x", "y", "bbox", "confidence", "carrier", "pitchZone"],
    },
    players: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: { type: Type.STRING },
          trackId: { type: Type.STRING },
          team: { type: Type.STRING },
          role: { type: Type.STRING },
          label: { type: Type.STRING },
          x: { type: Type.NUMBER },
          y: { type: Type.NUMBER },
          bbox: bboxSchema,
          confidence: { type: Type.NUMBER },
          hasBall: { type: Type.BOOLEAN },
          isControlled: { type: Type.BOOLEAN },
          markingStatus: { type: Type.STRING },
        },
        required: [
          "id",
          "trackId",
          "team",
          "role",
          "x",
          "y",
          "bbox",
          "hasBall",
          "isControlled",
          "markingStatus",
        ],
      },
    },
    matchSituation: {
      type: Type.OBJECT,
      properties: {
        phase: { type: Type.STRING },
        summaryEn: { type: Type.STRING },
        pressureLevel: { type: Type.STRING },
        keyObservationBn: { type: Type.STRING },
      },
      required: ["phase", "summaryEn", "pressureLevel", "keyObservationBn"],
    },
    recommendation: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING },
        confidence: { type: Type.NUMBER },
        targetCoordinates: {
          type: Type.OBJECT,
          properties: {
            fromX: { type: Type.NUMBER },
            fromY: { type: Type.NUMBER },
            toX: { type: Type.NUMBER },
            toY: { type: Type.NUMBER },
          },
          required: ["fromX", "fromY", "toX", "toY"],
        },
        explanationBn: { type: Type.STRING },
        alternativeAction: { type: Type.STRING },
      },
      required: [
        "action",
        "confidence",
        "targetCoordinates",
        "explanationBn",
        "alternativeAction",
      ],
    },
  },
  required: [
    "isValidGameplay",
    "ourTeamColor",
    "opponentTeamColor",
    "attackDirection",
    "pitchSegmentation",
    "ball",
    "players",
    "matchSituation",
    "recommendation",
  ],
};

function buildActionDefaults(action: string) {
  switch (action) {
    case "THROUGH_PASS":
      return {
        labelBn: "থ্রু পাস দিন (Through Pass)",
        hint: "Tap C (Lofted Through) or B",
        stepsBn: [
          "ফরোয়ার্ড রানারের সামনের ফাঁকা জায়গায় জয়স্টিক তাক করুন।",
          "C বা থ্রু পাস দিয়ে ডিফেন্স লাইনের পেছনে বল পাঠান।",
        ],
        altReasonBn: "ডিফেন্ডার পাসিং লাইন ঢেকে ফেললে শর্ট পাস B ব্যবহার করুন।",
      };
    case "SHOOT":
      return {
        labelBn: "শট নিন (Shoot)",
        hint: "Press A (Power Shot)",
        stepsBn: [
          "গোলকিপারের বিপরীত কোণার দিকে জয়স্টিক তাক করুন।",
          "A বাটন ধরে রেখে ৪০–৬৫% পাওয়ারে শট নিন।",
        ],
        altReasonBn: "ডিফেন্ডার ব্লক করতে এলে পাশের সতীর্থকে পাস দিন।",
      };
    case "DRIBBLE":
      return {
        labelBn: "ড্রিবল করুন (Dribble)",
        hint: "Joystick + Sprint into Space",
        stepsBn: [
          "ফাঁকা জায়গার দিকে জয়স্টিক ধরে স্প্রিন্ট ব্যবহার করুন।",
          "ট্যাকল আসলে দিক বদলে বল নিয়ন্ত্রণে রাখুন।",
        ],
        altReasonBn: "চাপ বেড়ে গেলে দ্রুত সতীর্থকে পাস দিয়ে দিন।",
      };
    case "DEFEND":
      return {
        labelBn: "ডিফেন্ড করুন (Defend)",
        hint: "Hold B (Press) / Tap C (Switch)",
        stepsBn: [
          "C ট্যাপ করে বলের কাছের ডিফেন্ডার সুইচ করুন।",
          "B চেপে প্রেস করে শট ও পাসের অ্যাঙ্গেল বন্ধ করুন।",
        ],
        altReasonBn: "বল রিকভার করলে সাথে সাথে নিরাপদ পাস দিন।",
      };
    default:
      return {
        labelBn: "পাস দিন (Pass)",
        hint: "Tap B (Short Ground Pass)",
        stepsBn: [
          "খোলা সতীর্থের দিকে জয়স্টিক ঘোরান।",
          "হালকা B ট্যাপ করে দ্রুত গ্রাউন্ড পাস খেলুন।",
        ],
        altReasonBn: "পাসিং লেন বন্ধ হলে ফাঁকা জায়গায় ড্রিবল করুন।",
      };
  }
}

function normalizeAnalysisPayload(
  raw: Record<string, any>,
  ourTeamColorHint?: string
): DlsAnalysisResult {
  const rawPitch = raw.pitchSegmentation || {};
  const rawPoly = Array.isArray(rawPitch.polygon) ? rawPitch.polygon : [];
  const polygon =
    rawPoly.length >= 3
      ? rawPoly.map((pt: any) => ({
          x: clampPct(pt?.x, 50),
          y: clampPct(pt?.y, 50),
        }))
      : [
          { x: 4, y: 22 },
          { x: 96, y: 22 },
          { x: 98, y: 94 },
          { x: 2, y: 94 },
        ];

  const penaltyBoxPolygon = Array.isArray(rawPitch.penaltyBoxPolygon)
    ? rawPitch.penaltyBoxPolygon
        .filter((pt: any) => pt && typeof pt.x === "number" && typeof pt.y === "number")
        .map((pt: any) => ({ x: clampPct(pt.x), y: clampPct(pt.y) }))
    : [];

  const computedArea = computePolygonAreaPct(polygon);
  const rawCoverage = Number(rawPitch.coveragePercent);
  const coveragePercent =
    Number.isFinite(rawCoverage) && rawCoverage >= 15 && rawCoverage <= 100
      ? Math.round(rawCoverage)
      : computedArea > 10
        ? computedArea
        : 68;

  const ballX = clampPct(raw.ball?.x, 50);
  const ballY = clampPct(raw.ball?.y, 50);
  const ballBbox = sanitizeBbox(raw.ball?.bbox, ballX, ballY, 1.4, 2.2);

  // Anti-swap safety check: if Cloud AI inverted ours/opponent relative to locked team kit, flip teams back
  const mustSwapTeams = shouldSwapTeamsForLockedKit({
    ourTeamColor: raw.ourTeamColor,
    opponentTeamColor: raw.opponentTeamColor,
    ourTeamColorHint,
  });

  const resolvedOurColor = mustSwapTeams
    ? raw.opponentTeamColor || ourTeamColorHint || "Unknown"
    : raw.ourTeamColor || (ourTeamColorHint && ourTeamColorHint !== "auto" ? ourTeamColorHint : "Unknown");
  const resolvedOppColor = mustSwapTeams
    ? raw.ourTeamColor || "Opponent"
    : raw.opponentTeamColor || "Opponent";

  const swapTeamRole = (team: string | undefined) => {
    if (!mustSwapTeams) return team;
    if (team === "ours") return "opponent";
    if (team === "opponent") return "ours";
    if (team === "goalkeeper_ours") return "goalkeeper_opponent";
    if (team === "goalkeeper_opponent") return "goalkeeper_ours";
    return team;
  };

  const players = Array.isArray(raw.players)
    ? raw.players.map((p: any, idx: number) => {
        const px = clampPct(p?.x, 50);
        const py = clampPct(p?.y, 50);
        const bbox = sanitizeBbox(p?.bbox, px, py, 2.3, 6.2);
        const syncedX = Number(((bbox.xMin + bbox.xMax) / 2).toFixed(2));
        const syncedY = Number(((bbox.yMin + bbox.yMax) / 2).toFixed(2));
        const resolvedTeam = swapTeamRole(p?.team);
        const isOpp =
          resolvedTeam === "opponent" || resolvedTeam === "goalkeeper_opponent";
        const teamPrefix = isOpp ? "OPP" : "OUR";
        const rawTrackId = typeof p?.trackId === "string" ? p.trackId : "";
        const trackId = mustSwapTeams
          ? rawTrackId
            ? rawTrackId
                .replace(/^OUR-/, "__TMP_OPP__-")
                .replace(/^OPP-/, "OUR-")
                .replace(/^__TMP_OPP__-/, "OPP-")
                .replace(/^GK-OUR$/, "__TMP_GK_OPP__")
                .replace(/^GK-OPP$/, "GK-OUR")
                .replace(/^__TMP_GK_OPP__$/, "GK-OPP")
            : `${teamPrefix}-${String(idx + 1).padStart(2, "0")}`
          : rawTrackId || `${teamPrefix}-${String(idx + 1).padStart(2, "0")}`;
        return {
          ...p,
          id: p?.id || `player-${idx + 1}`,
          team: resolvedTeam,
          trackId,
          label: p?.label || `${p?.role || "PL"} ${trackId}`,
          x: Number.isFinite(px) ? px : syncedX,
          y: Number.isFinite(py) ? py : syncedY,
          bbox,
          isControlled: mustSwapTeams
            ? Boolean(p?.hasBall && !isOpp)
            : Boolean(p?.isControlled),
          confidence:
            typeof p?.confidence === "number" && Number.isFinite(p.confidence)
              ? Math.max(50, Math.min(99, Math.round(p.confidence)))
              : 88,
        };
      })
    : [];

  const resolvedCarrier = mustSwapTeams
    ? raw.ball?.carrier === "ours"
      ? "opponent"
      : raw.ball?.carrier === "opponent"
        ? "ours"
        : raw.ball?.carrier
    : raw.ball?.carrier;

  const rawRec = raw.recommendation || {};
  const action =
    typeof rawRec.action === "string" ? rawRec.action : "PASS";
  const defaults = buildActionDefaults(action);
  const rawSituation = raw.matchSituation || {};

  return {
    ...raw,
    ourTeamColor: resolvedOurColor,
    opponentTeamColor: resolvedOppColor,
    pitchSegmentation: {
      polygon,
      penaltyBoxPolygon,
      coveragePercent,
      cameraAngle: rawPitch.cameraAngle || "broadcast_wide",
    },
    ball: {
      ...raw.ball,
      x: ballX,
      y: ballY,
      bbox: ballBbox,
      carrier: resolvedCarrier,
      confidence:
        typeof raw.ball?.confidence === "number" && Number.isFinite(raw.ball.confidence)
          ? Math.max(50, Math.min(99, Math.round(raw.ball.confidence)))
          : 91,
    },
    players,
    matchSituation: {
      phase: rawSituation.phase || "build_up",
      summaryEn: rawSituation.summaryEn || "Gameplay frame segmented.",
      summaryBn:
        rawSituation.summaryBn ||
        rawRec.explanationBn ||
        "বল ও খেলোয়াড়ের অবস্থান অনুযায়ী পরবর্তী পদক্ষেপ নির্ধারণ করা হয়েছে।",
      pressureLevel: rawSituation.pressureLevel || "medium",
      keyObservationBn: rawSituation.keyObservationBn || defaults.labelBn,
    },
    recommendation: {
      action,
      actionLabelBn: rawRec.actionLabelBn || defaults.labelBn,
      dlsButtonHint: rawRec.dlsButtonHint || defaults.hint,
      confidence:
        typeof rawRec.confidence === "number" && Number.isFinite(rawRec.confidence)
          ? Math.max(50, Math.min(99, Math.round(rawRec.confidence)))
          : 85,
      targetCoordinates: {
        fromX: clampPct(rawRec.targetCoordinates?.fromX, ballX),
        fromY: clampPct(rawRec.targetCoordinates?.fromY, ballY),
        toX: clampPct(rawRec.targetCoordinates?.toX, ballX + 10),
        toY: clampPct(rawRec.targetCoordinates?.toY, ballY),
      },
      explanationBn: rawRec.explanationBn || defaults.labelBn,
      stepByStepBn:
        Array.isArray(rawRec.stepByStepBn) && rawRec.stepByStepBn.length > 0
          ? rawRec.stepByStepBn
          : defaults.stepsBn,
      alternativeAction: rawRec.alternativeAction || "DRIBBLE",
      alternativeReasonBn: rawRec.alternativeReasonBn || defaults.altReasonBn,
    },
  } as DlsAnalysisResult;
}

interface VisionAnalyzeParams {
  imageBase64: string;
  mimeType?: string;
  ourTeamColorHint?: string;
  attackDirectionHint?: string;
  frameIndex?: number;
  totalFrames?: number;
  timestampLabel?: string;
  previousBaselineSummary?: string;
  visionProfile?: CloudVisionProfile;
  bypassCache?: boolean;
}

async function runVisionAnalysis(
  params: VisionAnalyzeParams,
  optimizer: CloudVisionOptimizer
) {
  const startMs = Date.now();
  const safeMimeType =
    typeof params.mimeType === "string" && params.mimeType.startsWith("image/")
      ? params.mimeType
      : "image/jpeg";
  const visionProfile: CloudVisionProfile =
    params.visionProfile === "fast_realtime" ? "fast_realtime" : "deep_coaching";
  const payloadKb = Number(
    ((params.imageBase64.length * 0.75) / 1024).toFixed(1)
  );

  const imageHash = CloudVisionOptimizer.computeImageHash(params.imageBase64);
  const cacheKey = CloudVisionOptimizer.buildCacheKey({
    imageHash,
    ourTeamColorHint: params.ourTeamColorHint,
    attackDirectionHint: params.attackDirectionHint,
    visionProfile,
  });

  if (!params.bypassCache) {
    const cached = optimizer.getCached(cacheKey);
    if (cached) {
      const cacheLatency = Math.max(1, Date.now() - startMs);
      optimizer.recordCacheHit(cacheLatency, payloadKb, cached.modelUsed);
      return {
        analysis: cached.analysis,
        modelUsed: cached.modelUsed,
        cacheHit: true,
        latencyMs: cacheLatency,
        payloadKb,
      };
    }
  }

  const ai = createAiClient();

  const hintLines: string[] = [];
  if (params.ourTeamColorHint && params.ourTeamColorHint !== "auto") {
    if (isCyanCamoKitHint(params.ourTeamColorHint)) {
      hintLines.push(
        `CRITICAL TEAM LOCK — OUR TEAM JERSEY IS SAVED AS: "${params.ourTeamColorHint}" (Light Sky Cyan / Aqua camo-patterned shirt with white shorts and bright cyan socks). You MUST label team="ours" ONLY for players wearing this sky-cyan/aqua-white kit (and our goalkeeper "goalkeeper_ours"). NEVER classify opponents in other kit colors (e.g., red, yellow, dark/navy blue, green, orange, black, or plain white) as "ours". Set ourTeamColor="${params.ourTeamColorHint}".`
      );
    } else {
      hintLines.push(
        `STRICT TEAM LOCK — OUR TEAM JERSEY: ${params.ourTeamColorHint}. Label team="ours" ONLY for players matching this jersey color and NEVER invert teams.`
      );
    }
  }
  if (params.attackDirectionHint && params.attackDirectionHint !== "auto") {
    hintLines.push(`Attacking direction: ${params.attackDirectionHint}.`);
  }
  if (
    typeof params.frameIndex === "number" &&
    typeof params.totalFrames === "number"
  ) {
    hintLines.push(
      `Frame ${params.frameIndex + 1}/${params.totalFrames}${
        params.timestampLabel ? ` (${params.timestampLabel})` : ""
      }.`
    );
  }
  if (params.previousBaselineSummary && visionProfile === "deep_coaching") {
    hintLines.push(
      `Previous baseline (keep consistent trackId): ${params.previousBaselineSummary}`
    );
  }

  const isFast = visionProfile === "fast_realtime";
  const systemInstruction = isFast
    ? [
        "You are a low-latency Dream League Soccer tactical vision extractor.",
        "Return compact JSON with: pitch polygon (4-6 points), ball center+bbox+carrier+zone, 6-14 player bboxes (xMin,yMin,xMax,yMax in 0-100%), and best action (PASS|THROUGH_PASS|SHOOT|DRIBBLE|DEFEND).",
        "Keep explanationBn to 1 crisp Bengali sentence.",
      ].join(" ")
    : [
        "You are DLS AI Assistant, an expert computer-vision segmentation and tactical football analyst for Dream League Soccer (DLS) gameplay frames.",
        "For EVERY frame, establish a precise visual baseline by performing full object & pitch segmentation:",
        "1. PITCH SEGMENTATION: Trace the visible playable green grass pitch polygon (4-8 clockwise vertices in 0-100% image space) excluding stadium stands, crowd, ad boards, and HUD overlays. Also trace the penalty box polygon if visible and compute coveragePercent.",
        "2. BALL BOUNDING BOX: Segment the football with exact center (x, y), tight bounding box (xMin, yMin, xMax, yMax in 0-100%), and confidence score.",
        "3. PLAYER BOUNDING BOXES: Segment EVERY clearly visible player and goalkeeper on the pitch (ours and opponents) with tight full-body bounding boxes (head to boots: xMin, yMin, xMax, yMax in 0-100%), center (x, y), consistent trackId (e.g., OUR-09, OPP-04, GK-OUR), role, marking status, and confidence score.",
        "4. TACTICAL RECOMMENDATION: Analyze the match situation and choose the single best tactical action strictly from: PASS, THROUGH_PASS, SHOOT, DRIBBLE, or DEFEND, with accurate targetCoordinates (fromX, fromY -> toX, toY).",
        "5. BENGALI EXPLANATION: Explain the decision clearly in natural, accurate Bengali (বাংলা) using football terms Bengali DLS players naturally use (থ্রু পাস, বক্স, গোলকিপার, উইং, ডিফেন্ডার, ফাঁকা জায়গা) along with DLS touch controls (A, B, C, Joystick).",
      ].join("\n");

  const promptText = isFast
    ? [
        "Extract pitch polygon, ball bbox, visible player bboxes, and tactical action in 0-100% coordinates.",
        ...hintLines,
      ].join(" ")
    : [
        "Segment the pitch polygon, the football bounding box, and every visible player bounding box on this Dream League Soccer frame, then return the tactical vision JSON.",
        ...hintLines,
        "Ensure all x, y, xMin, yMin, xMax, yMax values are accurate percentages (0 = left/top, 100 = right/bottom) tightly aligned to the visible objects in this exact frame.",
      ].join("\n");

  const activeSchema = isFast ? fastAnalysisSchema : analysisSchema;

  const callVisionModel = async (
    modelName: "gemini-4-hydrogen" | "gemini-3.1-flash-lite",
    thinkingLevel: ThinkingLevel
  ) => {
    return ai.models.generateContent({
      model: modelName,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: safeMimeType,
              data: params.imageBase64,
            },
          },
          { text: promptText },
        ],
      },
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: activeSchema,
        thinkingConfig: {
          thinkingLevel,
        },
      },
    });
  };

  let response;
  let modelUsed = isFast ? "gemini-3.1-flash-lite" : "gemini-4-hydrogen";
  try {
    if (isFast) {
      response = await callVisionModel(
        "gemini-3.1-flash-lite",
        ThinkingLevel.MINIMAL
      );
    } else {
      response = await callVisionModel("gemini-4-hydrogen", ThinkingLevel.LOW);
    }
  } catch (primaryErr: unknown) {
    const primaryStatus = (primaryErr as { status?: number })?.status;
    const primaryMsg = String(
      (primaryErr as { message?: string })?.message || ""
    );
    const isQuotaError =
      primaryStatus === 429 ||
      primaryMsg.includes("429") ||
      primaryMsg.includes("RESOURCE_EXHAUSTED");

    if (isQuotaError && !isFast) {
      console.warn(
        "Primary model quota reached (429); trying gemini-3.1-flash-lite."
      );
      modelUsed = "gemini-3.1-flash-lite";
      response = await callVisionModel(
        "gemini-3.1-flash-lite",
        ThinkingLevel.MINIMAL
      );
    } else {
      throw primaryErr;
    }
  }

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new Error("AI vision model returned an empty response.");
  }

  const parsed = normalizeAnalysisPayload(
    JSON.parse(rawText),
    params.ourTeamColorHint
  );
  const latencyMs = Math.max(1, Date.now() - startMs);
  optimizer.setCached(cacheKey, parsed, modelUsed);
  optimizer.recordCloudCall({
    latencyMs,
    payloadKb,
    modelUsed,
    profile: visionProfile,
  });

  return {
    analysis: parsed,
    modelUsed,
    cacheHit: false,
    latencyMs,
    payloadKb,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "20mb" }));
  const optimizer = new CloudVisionOptimizer();
  const bridge = new AndroidBridgeManager(() => optimizer.getMetrics());

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.get("/api/project-export.zip", (_req: Request, res: Response) => {
    try {
      const { zipBuffer } = buildProjectZip(__dirname);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="dls-ai-assistant-project.zip"'
      );
      res.setHeader("Content-Length", String(zipBuffer.length));
      res.setHeader("Cache-Control", "no-store");
      res.send(zipBuffer);
    } catch (err) {
      console.error("Project ZIP export failed:", err);
      res.status(500).json({ error: "Failed to build project ZIP archive." });
    }
  });

  app.get("/api/project-export/files", (_req: Request, res: Response) => {
    try {
      const files = collectProjectFiles(__dirname);
      const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
      res.setHeader("Cache-Control", "no-store");
      res.json({
        projectName: "dls-ai-assistant",
        fileCount: files.length,
        totalBytes,
        files: files.map((f) => ({
          path: f.path,
          category: f.category,
          sizeBytes: f.sizeBytes,
          isBinary: f.isBinary,
          content: f.content,
        })),
      });
    } catch (err) {
      console.error("Project file listing failed:", err);
      res.status(500).json({ error: "Failed to collect project files." });
    }
  });

  // --- Android MediaProjection & AccessibilityService Bridge API ---

  app.get("/api/bridge/session", (_req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(bridge.getSnapshot());
  });

  app.post("/api/bridge/session/rotate", (_req: Request, res: Response) => {
    const token = bridge.rotateToken();
    res.json({ token });
  });

  app.post("/api/bridge/config", (req: Request, res: Response) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const updated = bridge.updateConfig({
      autoAnalyze:
        typeof body.autoAnalyze === "boolean" ? body.autoAnalyze : undefined,
      autoDispatch:
        typeof body.autoDispatch === "boolean" ? body.autoDispatch : undefined,
      resolutionId:
        body.resolutionId === "2400x1080" ||
        body.resolutionId === "1920x1080" ||
        body.resolutionId === "1280x720"
          ? body.resolutionId
          : undefined,
      processingMode:
        body.processingMode === "hybrid_local_cloud" ||
        body.processingMode === "local_only" ||
        body.processingMode === "cloud_optimized"
          ? body.processingMode
          : undefined,
      cloudProfile:
        body.cloudProfile === "fast_realtime" ||
        body.cloudProfile === "deep_coaching"
          ? body.cloudProfile
          : undefined,
      ourTeamColorHint:
        typeof body.ourTeamColorHint === "string" && body.ourTeamColorHint.trim()
          ? body.ourTeamColorHint.trim().slice(0, 80)
          : undefined,
      lockOurTeamKit:
        typeof body.lockOurTeamKit === "boolean"
          ? body.lockOurTeamKit
          : undefined,
      humanization:
        body.humanization && typeof body.humanization === "object"
          ? (body.humanization as any)
          : undefined,
      hudLayout:
        body.hudLayout && typeof body.hudLayout === "object"
          ? (body.hudLayout as any)
          : undefined,
    });
    res.json({ config: updated });
  });

  app.get("/api/bridge/stream", (req: Request, res: Response) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders?.();

    bridge.addSseClient(res);
    const initial = bridge.getLatestStateForStream();
    res.write(`event: init\ndata: ${JSON.stringify(initial)}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(": keepalive\n\n");
      } catch {
        clearInterval(keepAlive);
      }
    }, 20000);

    req.on("close", () => {
      clearInterval(keepAlive);
      bridge.removeSseClient(res);
    });
  });

  app.post("/api/bridge/local-outcome", (req: Request, res: Response) => {
    const {
      dataUrl,
      analysis,
      inferenceMs,
      payloadKb,
      autoDispatch,
      deviceName,
      captureSource,
    } = req.body as {
      dataUrl?: string;
      analysis?: DlsAnalysisResult;
      inferenceMs?: number;
      payloadKb?: number;
      autoDispatch?: boolean;
      deviceName?: string;
      captureSource?: "android_mediaprojection" | "desktop_display_capture";
    };

    if (!analysis || typeof analysis !== "object") {
      res.status(400).json({ error: "Local vision analysis payload is required." });
      return;
    }

    const safeMs =
      typeof inferenceMs === "number" && Number.isFinite(inferenceMs)
        ? Math.max(1, Math.round(inferenceMs))
        : 12;
    const safeKb =
      typeof payloadKb === "number" && Number.isFinite(payloadKb) ? payloadKb : 0;

    optimizer.recordLocalInference(safeMs, safeKb);

    const cfg = bridge.getConfig();
    const prev = bridge.getLatestAnalysis();
    const engine = analysis.isValidGameplay
      ? evaluateGameStateMatrix(analysis, prev)
      : null;
    const plan =
      analysis.isValidGameplay && engine
        ? buildGesturePlan(
            analysis,
            engine,
            cfg.resolutionId,
            null,
            cfg.humanization,
            cfg.hudLayout
          )
        : null;

    let queuedCommand = null;
    let dispatchCooldownRemainingMs = 0;
    const shouldDispatch =
      typeof autoDispatch === "boolean" ? autoDispatch : cfg.autoDispatch;
    if (shouldDispatch && plan) {
      const dispatchAttempt = bridge.tryEnqueueAutoGestureCommand(plan);
      queuedCommand = dispatchAttempt.command;
      dispatchCooldownRemainingMs = dispatchAttempt.cooldownRemainingMs;
    }

    if (dataUrl) {
      bridge.recordIncomingFrame({
        dataUrl,
        deviceName: deviceName || "Local CV Vision Stream",
        captureSource:
          captureSource === "android_mediaprojection"
            ? "android_mediaprojection"
            : "desktop_display_capture",
        screenWidth: 2400,
        screenHeight: 1080,
      });
      bridge.recordAnalysisOutcome({
        frameId: `local-cv-${Date.now()}`,
        dataUrl,
        analysis,
        engine,
        plan,
      });
    } else {
      bridge.broadcastMetrics();
    }

    res.json({
      accepted: true,
      inferenceSource: "local_cv",
      latencyMs: safeMs,
      engine,
      plan,
      queuedCommand,
      dispatchCooldownRemainingMs,
      metrics: optimizer.getMetrics(),
    });
  });

  app.post("/api/bridge/frame", async (req: Request, res: Response) => {
    if (!bridge.verifyBearerToken(req.headers.authorization)) {
      res.status(401).json({ error: "Invalid or missing bridge Bearer token." });
      return;
    }

    try {
      const {
        imageBase64,
        mimeType,
        width,
        height,
        deviceName,
        captureSource,
        ourTeamColorHint,
        attackDirectionHint,
        autoAnalyze,
        autoDispatch,
        frameDHash,
        visionProfile,
        bypassDedupe,
      } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        width?: number;
        height?: number;
        deviceName?: string;
        captureSource?: "android_mediaprojection" | "desktop_display_capture";
        ourTeamColorHint?: string;
        attackDirectionHint?: string;
        autoAnalyze?: boolean;
        autoDispatch?: boolean;
        frameDHash?: string;
        visionProfile?: CloudVisionProfile;
        bypassDedupe?: boolean;
      };

      if (!imageBase64 || typeof imageBase64 !== "string") {
        res.status(400).json({ error: "Captured frame imageBase64 is required." });
        return;
      }

      const safeMime =
        typeof mimeType === "string" && mimeType.startsWith("image/")
          ? mimeType
          : "image/jpeg";
      const cleanBase64 = imageBase64.includes(",")
        ? imageBase64.split(",")[1] || ""
        : imageBase64;
      const dataUrl = `data:${safeMime};base64,${cleanBase64}`;
      const payloadKb = Number(((cleanBase64.length * 0.75) / 1024).toFixed(1));
      const safeWidth =
        typeof width === "number" && Number.isFinite(width) && width > 100
          ? Math.round(width)
          : 2400;
      const safeHeight =
        typeof height === "number" && Number.isFinite(height) && height > 100
          ? Math.round(height)
          : 1080;

      bridge.recordIncomingFrame({
        dataUrl,
        deviceName:
          typeof deviceName === "string" && deviceName.trim()
            ? deviceName.trim().slice(0, 60)
            : "Android Device (MediaProjection)",
        captureSource:
          captureSource === "desktop_display_capture"
            ? "desktop_display_capture"
            : "android_mediaprojection",
        screenWidth: safeWidth,
        screenHeight: safeHeight,
      });

      const cfg = bridge.getConfig();
      const shouldAnalyze =
        typeof autoAnalyze === "boolean" ? autoAnalyze : cfg.autoAnalyze;
      const shouldDispatch =
        typeof autoDispatch === "boolean" ? autoDispatch : cfg.autoDispatch;

      if (!shouldAnalyze || cfg.processingMode === "local_only") {
        res.json({
          accepted: true,
          analyzed: false,
          skippedReason:
            cfg.processingMode === "local_only" ? "local_only_mode" : "auto_analyze_off",
          metrics: optimizer.getMetrics(),
        });
        return;
      }

      const prev = bridge.getLatestAnalysis();
      const imageHash = CloudVisionOptimizer.computeImageHash(cleanBase64);
      const skipCheck = bypassDedupe
        ? { skip: false as const }
        : optimizer.shouldSkipBridgeFrame({
            imageHash,
            frameDHash,
            hasPreviousAnalysis: Boolean(prev),
          });

      if (skipCheck.skip && skipCheck.reason) {
        optimizer.recordSkipped(skipCheck.reason, payloadKb);
        bridge.broadcastMetrics();
        res.json({
          accepted: true,
          analyzed: false,
          skipped: true,
          skippedReason: skipCheck.reason,
          analysis: prev,
          engine: bridge.getLatestEngine(),
          plan: bridge.getLatestPlan(),
          metrics: optimizer.getMetrics(),
        });
        return;
      }

      const effectiveOurTeamColorHint =
        cfg.lockOurTeamKit && cfg.ourTeamColorHint && cfg.ourTeamColorHint !== "auto"
          ? cfg.ourTeamColorHint
          : ourTeamColorHint || cfg.ourTeamColorHint;

      optimizer.acquireBridgeSlot(imageHash, frameDHash);
      let visionOutcome;
      try {
        visionOutcome = await runVisionAnalysis(
          {
            imageBase64: cleanBase64,
            mimeType: safeMime,
            ourTeamColorHint: effectiveOurTeamColorHint,
            attackDirectionHint,
            timestampLabel: new Date().toISOString().slice(11, 19),
            visionProfile: visionProfile || cfg.cloudProfile || "fast_realtime",
          },
          optimizer
        );
      } finally {
        optimizer.releaseBridgeSlot();
      }

      const { analysis, modelUsed, cacheHit, latencyMs } = visionOutcome;

      let engine = null;
      let plan = null;
      let queuedCommand = null;
      let dispatchCooldownRemainingMs = 0;

      if (analysis.isValidGameplay) {
        engine = evaluateGameStateMatrix(analysis, prev);
        plan = buildGesturePlan(
          analysis,
          engine,
          cfg.resolutionId,
          null,
          cfg.humanization,
          cfg.hudLayout
        );
        if (shouldDispatch) {
          const dispatchAttempt = bridge.tryEnqueueAutoGestureCommand(plan);
          queuedCommand = dispatchAttempt.command;
          dispatchCooldownRemainingMs = dispatchAttempt.cooldownRemainingMs;
        }
      }

      bridge.recordAnalysisOutcome({
        frameId: `bridge-frame-${Date.now()}`,
        dataUrl,
        analysis,
        engine,
        plan,
      });

      res.json({
        accepted: true,
        analyzed: true,
        modelUsed,
        cacheHit,
        latencyMs,
        payloadKb,
        analysis,
        engine,
        plan,
        queuedCommand,
        dispatchCooldownRemainingMs,
        metrics: optimizer.getMetrics(),
      });
    } catch (error: unknown) {
      const msg =
        error instanceof Error
          ? error.message
          : "Bridge frame analysis failed.";
      res.status(500).json({ error: msg });
    }
  });

  app.get("/api/bridge/commands", (req: Request, res: Response) => {
    if (!bridge.verifyBearerToken(req.headers.authorization)) {
      res.status(401).json({ error: "Invalid or missing bridge Bearer token." });
      return;
    }
    const deviceHeader =
      typeof req.headers["x-device-name"] === "string"
        ? req.headers["x-device-name"].slice(0, 60)
        : undefined;
    const commands = bridge.pullPendingCommands(deviceHeader);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      serverTime: new Date().toISOString(),
      commands: commands.map((c) => ({
        commandId: c.commandId,
        actionType: c.plan.actionType,
        subLabel: c.plan.subLabel,
        reactionDelayMs: c.plan.reactionDelayMs,
        cooldownBeforeNextMs: c.plan.cooldownBeforeNextMs ?? 0,
        humanizationApplied: c.plan.humanizationApplied,
        resolution: c.plan.resolution,
        steps: c.plan.steps.map((s) => ({
          stepIndex: s.stepIndex,
          pointerId: s.pointerId,
          controlName: s.controlName,
          eventKind: s.eventKind,
          curveType: s.curveType ?? "linear_fixed",
          startOffsetMs: s.startOffsetMs,
          durationMs: s.durationMs,
          pixelStart: s.pixelStart,
          pixelControl: s.pixelControl ?? null,
          pixelControl1: s.pixelControl1 ?? null,
          pixelControl2: s.pixelControl2 ?? null,
          pixelEnd: s.pixelEnd,
          normStart: s.normStart,
          normControl: s.normControl ?? null,
          normControl1: s.normControl1 ?? null,
          normControl2: s.normControl2 ?? null,
          normEnd: s.normEnd,
        })),
      })),
    });
  });

  app.post("/api/bridge/command", (req: Request, res: Response) => {
    if (!bridge.verifyBearerToken(req.headers.authorization)) {
      res.status(401).json({ error: "Invalid or missing bridge Bearer token." });
      return;
    }
    const { plan } = req.body as { plan?: any };
    if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) {
      res.status(400).json({ error: "Valid gesture plan is required." });
      return;
    }
    const cmd = bridge.enqueueGestureCommand(plan, "manual");
    res.json({ command: cmd });
  });

  app.post("/api/bridge/ack", (req: Request, res: Response) => {
    if (!bridge.verifyBearerToken(req.headers.authorization)) {
      res.status(401).json({ error: "Invalid or missing bridge Bearer token." });
      return;
    }
    const { commandId, status, errorMessage } = req.body as {
      commandId?: string;
      status?: "executed" | "cancelled" | "failed";
      errorMessage?: string;
    };
    if (
      !commandId ||
      (status !== "executed" && status !== "cancelled" && status !== "failed")
    ) {
      res.status(400).json({ error: "commandId and valid status are required." });
      return;
    }
    const updated = bridge.acknowledgeCommand({
      commandId,
      status,
      errorMessage: typeof errorMessage === "string" ? errorMessage : undefined,
    });
    if (!updated) {
      res.status(404).json({ error: "Command not found in queue." });
      return;
    }
    res.json({ command: updated });
  });

  app.post("/api/analyze-screenshot", async (req: Request, res: Response) => {
    try {
      const {
        imageBase64,
        mimeType,
        ourTeamColorHint,
        attackDirectionHint,
        frameIndex,
        totalFrames,
        timestampLabel,
        previousBaselineSummary,
        visionProfile,
        bypassCache,
      } = req.body as VisionAnalyzeParams;

      if (!imageBase64 || typeof imageBase64 !== "string") {
        res.status(400).json({ error: "Screenshot image data is required." });
        return;
      }

      const outcome = await runVisionAnalysis(
        {
          imageBase64,
          mimeType,
          ourTeamColorHint,
          attackDirectionHint,
          frameIndex,
          totalFrames,
          timestampLabel,
          previousBaselineSummary,
          visionProfile,
          bypassCache,
        },
        optimizer
      );

      bridge.broadcastMetrics();
      res.json({
        analysis: outcome.analysis,
        modelUsed: outcome.modelUsed,
        cacheHit: outcome.cacheHit,
        latencyMs: outcome.latencyMs,
        payloadKb: outcome.payloadKb,
        metrics: optimizer.getMetrics(),
      });
    } catch (error: unknown) {
      const errObj = error as { status?: number; message?: string };
      const rawMessage = String(errObj?.message || "");
      const status = typeof errObj?.status === "number" ? errObj.status : 500;

      if (
        status === 429 ||
        rawMessage.includes("429") ||
        rawMessage.includes("RESOURCE_EXHAUSTED")
      ) {
        console.warn("Gemini API rate limit / daily quota exceeded (429).");
        res.status(429).json({
          error:
            "Daily free-tier Gemini API quota exceeded. Please retry later or select a billing-enabled API key in Settings > Secrets.",
        });
        return;
      }

      if (
        status === 403 ||
        status === 400 ||
        rawMessage.includes("API_KEY_INVALID") ||
        rawMessage.includes("PERMISSION_DENIED")
      ) {
        console.warn("Gemini API key validation error:", status);
        res.status(status).json({
          error:
            "Gemini API key is missing or invalid. Please check your key in Settings > Secrets.",
        });
        return;
      }

      console.error("Screenshot analysis error:", rawMessage || error);
      res.status(status >= 400 && status < 600 ? status : 500).json({
        error: "Failed to analyze the DLS screenshot. Please try again.",
      });
    }
  });

  const httpServer = http.createServer(app);

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr:
          process.env.DISABLE_HMR === "true" ? false : { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`DLS AI Assistant server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
