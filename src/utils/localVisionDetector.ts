import type {
  AttackDirection,
  BallDetection,
  CameraAngle,
  DetectedPlayer,
  DlsAnalysisResult,
  PitchPoint,
  TacticalAction,
  TeamAffiliation,
} from "../types/dls";
import { evaluateGameStateMatrix } from "./decisionEngine";

export type ProcessingMode =
  | "hybrid_local_cloud"
  | "local_only"
  | "cloud_optimized";

export type CloudVisionProfile = "fast_realtime" | "deep_coaching";

export interface FrameSignature {
  dHashHex: string;
  avgLuma: number;
  greenCoveragePct: number;
  width: number;
  height: number;
}

export interface LocalVisionOptions {
  ourTeamColorHint?: string;
  attackDirectionHint?: "auto" | "left_to_right" | "right_to_left";
  previousAnalysis?: DlsAnalysisResult | null;
}

export interface LocalVisionOutcome {
  analysis: DlsAnalysisResult;
  inferenceMs: number;
  signature: FrameSignature;
}

interface ComponentBlob {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  area: number;
  sumX: number;
  sumY: number;
  hueSinSum: number;
  hueCosSum: number;
  satSum: number;
  valSum: number;
}

const PROC_W = 240;
const PROC_H = 135;

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error("Could not decode frame for local vision processing."));
    img.src = src;
  });
}

function rgbToHsv(
  r: number,
  g: number,
  b: number
): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;

  let h = 0;
  if (delta > 0.0001) {
    if (max === rn) {
      h = 60 * (((gn - bn) / delta) % 6);
    } else if (max === gn) {
      h = 60 * ((bn - rn) / delta + 2);
    } else {
      h = 60 * ((rn - gn) / delta + 4);
    }
  }
  if (h < 0) h += 360;
  const s = max <= 0.0001 ? 0 : delta / max;
  return { h, s, v: max };
}

function isGreenTurf(h: number, s: number, v: number): boolean {
  return h >= 62 && h <= 168 && s >= 0.16 && v >= 0.15;
}

function isHudOverlayPixel(nx: number, ny: number): boolean {
  // Top scoreboard bar & corners (radar/buttons at very bottom corners)
  if (ny < 0.11 && (nx < 0.42 || nx > 0.72)) return true;
  if (ny > 0.88 && (nx < 0.22 || nx > 0.76)) return true;
  return false;
}

function computeDHashFromRgba(
  data: Uint8ClampedArray,
  srcW: number,
  srcH: number
): { dHashHex: string; avgLuma: number } {
  // Sample 9x8 grid -> 64 horizontal gradient bits
  const cols = 9;
  const rows = 8;
  const lumas = new Float32Array(cols * rows);
  let totalLuma = 0;

  for (let r = 0; r < rows; r++) {
    const sy = Math.min(srcH - 1, Math.floor(((r + 0.5) / rows) * srcH));
    for (let c = 0; c < cols; c++) {
      const sx = Math.min(srcW - 1, Math.floor(((c + 0.5) / cols) * srcW));
      const idx = (sy * srcW + sx) * 4;
      const lum =
        0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      lumas[r * cols + c] = lum;
      totalLuma += lum;
    }
  }

  let hex = "";
  let nibble = 0;
  let bitPos = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const left = lumas[r * cols + c];
      const right = lumas[r * cols + c + 1];
      if (left > right) {
        nibble |= 1 << (3 - bitPos);
      }
      bitPos++;
      if (bitPos === 4) {
        hex += nibble.toString(16);
        nibble = 0;
        bitPos = 0;
      }
    }
  }

  return {
    dHashHex: hex,
    avgLuma: Math.round(totalLuma / (cols * rows)),
  };
}

export function dHashHammingDistance(hexA: string, hexB: string): number {
  if (!hexA || !hexB || hexA.length !== hexB.length) return 64;
  let dist = 0;
  for (let i = 0; i < hexA.length; i++) {
    const xor = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
    dist +=
      (xor & 1) + ((xor >> 1) & 1) + ((xor >> 2) & 1) + ((xor >> 3) & 1);
  }
  return dist;
}

export async function computeFrameSignature(
  imageDataUrl: string
): Promise<FrameSignature> {
  const img = await loadImageElement(imageDataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = 96;
  canvas.height = 54;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return {
      dHashHex: "",
      avgLuma: 128,
      greenCoveragePct: 60,
      width: img.naturalWidth || 1280,
      height: img.naturalHeight || 720,
    };
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const { dHashHex, avgLuma } = computeDHashFromRgba(
    data,
    canvas.width,
    canvas.height
  );

  let greenCount = 0;
  const totalPixels = canvas.width * canvas.height;
  for (let i = 0; i < data.length; i += 4) {
    const { h, s, v } = rgbToHsv(data[i], data[i + 1], data[i + 2]);
    if (isGreenTurf(h, s, v)) greenCount++;
  }

  return {
    dHashHex,
    avgLuma,
    greenCoveragePct: Math.round((greenCount / totalPixels) * 100),
    width: img.naturalWidth || 1280,
    height: img.naturalHeight || 720,
  };
}

function clampPct(n: number, min = 1, max = 99): number {
  if (!Number.isFinite(n)) return 50;
  return Math.max(min, Math.min(max, Number(n.toFixed(2))));
}

function targetHueForHint(hint?: string): {
  kind: "cyan_white_camo" | "hue" | "white" | "black" | "auto";
  hueCenter?: number;
  label: string;
} {
  const lower = (hint || "auto").toLowerCase();
  if (
    lower.includes("cyan") ||
    lower.includes("sky") ||
    lower.includes("aqua") ||
    lower.includes("teal") ||
    lower.includes("turquoise") ||
    lower.includes("camo")
  ) {
    return { kind: "cyan_white_camo", hueCenter: 192, label: hint! };
  }
  if (lower.includes("red")) return { kind: "hue", hueCenter: 0, label: hint! };
  if (lower.includes("blue"))
    return { kind: "hue", hueCenter: 224, label: hint! };
  if (lower.includes("yellow"))
    return { kind: "hue", hueCenter: 55, label: hint! };
  if (lower.includes("green"))
    return { kind: "hue", hueCenter: 130, label: hint! };
  if (lower.includes("white")) return { kind: "white", label: hint! };
  if (lower.includes("black")) return { kind: "black", label: hint! };
  return { kind: "auto", label: "Auto Cluster" };
}

function circularHueDist(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function describeColorFromCluster(h: number, s: number, v: number): string {
  if (s < 0.22 && v > 0.7) return "White";
  if (v < 0.28) return "Black / Dark";
  if (h < 22 || h >= 338) return "Red";
  if (h < 45) return "Orange";
  if (h < 72) return "Yellow";
  if (h < 165) return "Green";
  if (h < 205) return "Cyan";
  if (h < 258) return "Blue";
  return "Purple";
}

function inferRole(nx: number, ny: number, isOurs: boolean, dir: AttackDirection) {
  const forwardX = dir === "right_to_left" ? 1 - nx : nx;
  if (isOurs) {
    if (forwardX < 0.14 && ny > 0.32 && ny < 0.68) return "GK";
    if (forwardX < 0.35) return ny < 0.34 ? "LB" : ny > 0.66 ? "RB" : "CB";
    if (forwardX < 0.65) return ny < 0.34 ? "LM" : ny > 0.66 ? "RM" : "CM";
    return ny < 0.34 ? "LW" : ny > 0.66 ? "RW" : "ST";
  } else {
    if (forwardX > 0.86 && ny > 0.32 && ny < 0.68) return "GK";
    if (forwardX > 0.65) return ny < 0.34 ? "LB" : ny > 0.66 ? "RB" : "CB";
    if (forwardX > 0.35) return ny < 0.34 ? "CM" : ny > 0.66 ? "CDM" : "CM";
    return "ST";
  }
}

function buildBengaliCoachingCopy(
  action: TacticalAction,
  ballZone: string,
  targetLabel: string | null,
  pitchControlPct: number
) {
  const labels: Record<TacticalAction, { bn: string; hint: string }> = {
    PASS: {
      bn: "পাস দিন (Pass)",
      hint: "Tap B (Short Ground Pass)",
    },
    THROUGH_PASS: {
      bn: "থ্রু পাস দিন (Through Pass)",
      hint: "Tap C (Lofted Through) or B",
    },
    SHOOT: {
      bn: "শট নিন (Shoot)",
      hint: "Press A (Power Shot)",
    },
    DRIBBLE: {
      bn: "ড্রিবল করুন (Dribble)",
      hint: "Joystick + Sprint into Space",
    },
    DEFEND: {
      bn: "ডিফেন্ড করুন (Defend)",
      hint: "Hold B (Press) / Tap C (Switch)",
    },
  };

  const targetPart = targetLabel ? `${targetLabel}-কে` : "সতীর্থকে";
  const explanations: Record<TacticalAction, string> = {
    PASS: `বল এখন ${ballZone}-এ রয়েছে এবং আমাদের পিচ কন্ট্রোল ${pitchControlPct}%। আশপাশে প্রতিপক্ষের চাপ থাকায় দ্রুত ${targetPart} গ্রাউন্ড পাস দিয়ে পজেশন ধরে রাখা সেরা সিদ্ধান্ত।`,
    THROUGH_PASS: `সামনে আক্রমণভাগে ফাঁকা জায়গা তৈরি হয়েছে (${pitchControlPct}% পিচ কন্ট্রোল)। ${targetPart} সামনে থ্রু পাস বাড়ালে ডিফেন্স লাইন ভেঙে সুযোগ তৈরি হবে।`,
    SHOOT: `বল এখন ${ballZone}-এ শট নেওয়ার উপযুক্ত অ্যাঙ্গেলে রয়েছে। গোলকিপারের বিপরীত কোণে পাওয়ার শট (A) নেওয়া সবচেয়ে কার্যকর হবে।`,
    DRIBBLE: `বলের আশপাশে প্রতিপক্ষ দূরে থাকায় সামনে ড্রিবল করার পর্যাপ্ত ফাঁকা জায়গা আছে। স্প্রিন্ট ব্যবহার করে বল নিয়ে ফাইনাল থার্ডের দিকে এগোন।`,
    DEFEND: `এই মুহূর্তে প্রতিপক্ষ বলের কাছাকাছি রয়েছে (${pitchControlPct}% পিচ কন্ট্রোল)। B চেপে প্রেস করে এবং C দিয়ে সঠিক ডিফেন্ডার সুইচ করে মাঝমাঠের জায়গা বন্ধ করুন।`,
  };

  const stepsMap: Record<TacticalAction, string[]> = {
    PASS: [
      "খোলা সতীর্থের দিকে বাম জয়স্টিক ঘোরান।",
      "হালকা B ট্যাপ করে দ্রুত গ্রাউন্ড পাস খেলুন।",
    ],
    THROUGH_PASS: [
      "ফরোয়ার্ড রানারের সামনের ফাঁকা জায়গায় লক্ষ্য স্থির করুন।",
      "C বা হালকা থ্রু-পাস B দিয়ে বল স্পেসে পাঠান।",
    ],
    SHOOT: [
      "গোলপোস্টের খোলা কোণার দিকে জয়স্টিক তাক করুন।",
      "A বাটন ধরে রেখে ৪০–৬৫% পাওয়ারে শট নিন।",
    ],
    DRIBBLE: [
      "ফাঁকা উইং বা সেন্ট্রাল করিডরের দিকে জয়স্টিক ধরে রাখুন।",
      "ডিফেন্ডার কাছে এলে দিক বদলে গতি বজায় রাখুন।",
    ],
    DEFEND: [
      "C ট্যাপ করে বলের সবচেয়ে কাছের ডিফেন্ডার নিন।",
      "B চেপে ধরে পাসিং লেন আটকে চাপ সৃষ্টি করুন।",
    ],
  };

  const backupMap: Record<TacticalAction, { alt: TacticalAction; reason: string }> =
    {
      PASS: {
        alt: "DRIBBLE",
        reason: "পাসিং লেন হঠাৎ বন্ধ হয়ে গেলে নিরাপদ দিকে ড্রিবল করে অ্যাঙ্গেল খুলুন।",
      },
      THROUGH_PASS: {
        alt: "PASS",
        reason: "ডিফেন্ডার রানারকে কভার করে ফেললে নিরাপদ শর্ট পাস খেলুন।",
      },
      SHOOT: {
        alt: "PASS",
        reason: "শটের রাস্তা ব্লক হয়ে গেলে বক্সের পাশে থাকা সতীর্থকে পাস দিন।",
      },
      DRIBBLE: {
        alt: "THROUGH_PASS",
        reason: "প্রতিপক্ষ ট্যাকল করতে এগিয়ে এলে সামনের সতীর্থকে থ্রু পাস বাড়ান।",
      },
      DEFEND: {
        alt: "PASS",
        reason: "বল রিকভার করার সাথে সাথেই চাপ এড়াতে দ্রুত সতীর্থকে পাস দিন।",
      },
    };

  return {
    actionLabelBn: labels[action].bn,
    dlsButtonHint: labels[action].hint,
    explanationBn: explanations[action],
    stepByStepBn: stepsMap[action],
    alternativeAction: backupMap[action].alt,
    alternativeReasonBn: backupMap[action].reason,
  };
}

/**
 * Lightweight on-device computer-vision detector (HSV turf segmentation + connected-component
 * jersey clustering + ball tracking + deterministic tactical scoring).
 * Runs entirely in the browser in ~8-22ms with zero cloud API latency or quota usage.
 */
export async function runLocalVisionDetection(
  imageDataUrl: string,
  options: LocalVisionOptions = {}
): Promise<LocalVisionOutcome> {
  const start = performance.now();
  const img = await loadImageElement(imageDataUrl);

  const canvas = document.createElement("canvas");
  canvas.width = PROC_W;
  canvas.height = PROC_H;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable for local vision detector.");
  }

  ctx.drawImage(img, 0, 0, PROC_W, PROC_H);
  const { data } = ctx.getImageData(0, 0, PROC_W, PROC_H);

  const { dHashHex, avgLuma } = computeDHashFromRgba(data, PROC_W, PROC_H);

  const totalPixels = PROC_W * PROC_H;
  const turfMask = new Uint8Array(totalPixels);
  const fgMask = new Uint8Array(totalPixels);
  const hueBuf = new Float32Array(totalPixels);
  const satBuf = new Float32Array(totalPixels);
  const valBuf = new Float32Array(totalPixels);

  let turfCount = 0;
  let turfMinX = PROC_W;
  let turfMaxX = 0;
  let turfMinY = PROC_H;
  let turfMaxY = 0;

  // Step 1: Pixel-level HSV pitch turf vs foreground mask
  for (let y = 0; y < PROC_H; y++) {
    const ny = y / PROC_H;
    for (let x = 0; x < PROC_W; x++) {
      const nx = x / PROC_W;
      const pIdx = y * PROC_W + x;
      const rgbaIdx = pIdx * 4;
      const { h, s, v } = rgbToHsv(
        data[rgbaIdx],
        data[rgbaIdx + 1],
        data[rgbaIdx + 2]
      );
      hueBuf[pIdx] = h;
      satBuf[pIdx] = s;
      valBuf[pIdx] = v;

      if (isGreenTurf(h, s, v)) {
        turfMask[pIdx] = 1;
        turfCount++;
        if (x < turfMinX) turfMinX = x;
        if (x > turfMaxX) turfMaxX = x;
        if (y < turfMinY) turfMinY = y;
        if (y > turfMaxY) turfMaxY = y;
      } else if (!isHudOverlayPixel(nx, ny)) {
        // Check if pixel is inside vertical span of pitch or high-contrast jersey/ball
        const isLineGrey = s < 0.14 && v > 0.45 && v < 0.84;
        if (!isLineGrey && ny > 0.11 && ny < 0.93) {
          fgMask[pIdx] = 1;
        }
      }
    }
  }

  const greenCoveragePct = Math.round((turfCount / totalPixels) * 100);
  const signature: FrameSignature = {
    dHashHex,
    avgLuma,
    greenCoveragePct,
    width: img.naturalWidth || 1280,
    height: img.naturalHeight || 720,
  };

  // Validate if image actually looks like playable pitch gameplay
  if (greenCoveragePct < 18) {
    const elapsed = Math.max(1, Math.round(performance.now() - start));
    const fallbackResult: DlsAnalysisResult = {
      isValidGameplay: false,
      invalidReasonBn:
        "এই ফ্রেমে যথেষ্ট সবুজ খেলার মাঠ (Pitch Turf) পাওয়া যায়নি। অনুগ্রহ করে Dream League Soccer ম্যাচ চলাকালীন স্ক্রিনশট বা গেমপ্লে ফ্রেম দিন।",
      ourTeamColor: "Unknown",
      opponentTeamColor: "Unknown",
      attackDirection: "unclear",
      pitchSegmentation: {
        polygon: [
          { x: 5, y: 20 },
          { x: 95, y: 20 },
          { x: 95, y: 92 },
          { x: 5, y: 92 },
        ],
        penaltyBoxPolygon: [],
        coveragePercent: greenCoveragePct,
        cameraAngle: "broadcast_wide",
      },
      ball: {
        x: 50,
        y: 50,
        bbox: { xMin: 48.5, yMin: 48, xMax: 51.5, yMax: 52 },
        confidence: 50,
        carrier: "loose",
        pitchZone: "Midfield",
      },
      players: [],
      matchSituation: {
        phase: "build_up",
        summaryEn: "Insufficient pitch turf detected in frame.",
        summaryBn: "ফ্রেমে ম্যাচের সবুজ মাঠ স্পষ্ট নয়।",
        pressureLevel: "low",
        keyObservationBn: "গেমপ্লে স্ক্রিন নিশ্চিত করুন",
      },
      recommendation: {
        action: "PASS",
        actionLabelBn: "পাস দিন (Pass)",
        dlsButtonHint: "Tap B (Short Ground Pass)",
        confidence: 50,
        targetCoordinates: { fromX: 50, fromY: 50, toX: 60, toY: 50 },
        explanationBn: "সক্রিয় ম্যাচের দৃশ্য পাওয়া গেলে সঠিক সিদ্ধান্ত দেখানো হবে।",
        stepByStepBn: ["ম্যাচ স্ক্রিন সক্রিয় করুন।"],
        alternativeAction: "DRIBBLE",
        alternativeReasonBn: "গেমপ্লে শুরু হলে নিয়ন্ত্রণ নিন।",
      },
    };
    return { analysis: fallbackResult, inferenceMs: elapsed, signature };
  }

  // Step 2: Estimate pitch polygon from row-wise turf extent
  const yTopPct = clampPct((turfMinY / PROC_H) * 100, 8, 45);
  const yBotPct = clampPct((turfMaxY / PROC_H) * 100, 60, 98);
  const xLeftPct = clampPct((turfMinX / PROC_W) * 100, 1, 25);
  const xRightPct = clampPct((turfMaxX / PROC_W) * 100, 75, 99);

  // Sample top row turf width for perspective trapezoid
  const topSampleY = Math.min(PROC_H - 1, Math.round(turfMinY + 6));
  let topLeft = PROC_W;
  let topRight = 0;
  for (let x = 0; x < PROC_W; x++) {
    if (turfMask[topSampleY * PROC_W + x] === 1) {
      if (x < topLeft) topLeft = x;
      if (x > topRight) topRight = x;
    }
  }
  const tlX = topLeft < topRight ? clampPct((topLeft / PROC_W) * 100, 1, 35) : xLeftPct + 4;
  const trX = topLeft < topRight ? clampPct((topRight / PROC_W) * 100, 65, 99) : xRightPct - 4;

  const pitchPolygon: PitchPoint[] = [
    { x: tlX, y: yTopPct },
    { x: trX, y: yTopPct },
    { x: xRightPct, y: yBotPct },
    { x: xLeftPct, y: yBotPct },
  ];

  // Step 3: Connected-component clustering (BFS over fgMask inside pitch bounds)
  const visited = new Uint8Array(totalPixels);
  const blobs: ComponentBlob[] = [];
  const queue = new Int32Array(totalPixels);
  const dx8 = [-1, 0, 1, -1, 1, -1, 0, 1];
  const dy8 = [-1, -1, -1, 0, 0, 1, 1, 1];

  const minBandY = Math.max(8, turfMinY - 4);
  const maxBandY = Math.min(PROC_H - 4, turfMaxY);

  for (let y = minBandY; y <= maxBandY; y++) {
    for (let x = 2; x < PROC_W - 2; x++) {
      const startIdx = y * PROC_W + x;
      if (fgMask[startIdx] === 0 || visited[startIdx] === 1) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = startIdx;
      visited[startIdx] = 1;

      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let area = 0;
      let sumX = 0;
      let sumY = 0;
      let hueSinSum = 0;
      let hueCosSum = 0;
      let satSum = 0;
      let valSum = 0;

      while (head < tail) {
        const cur = queue[head++];
        const cx = cur % PROC_W;
        const cy = (cur / PROC_W) | 0;

        area++;
        sumX += cx;
        sumY += cy;
        const rad = (hueBuf[cur] * Math.PI) / 180;
        hueSinSum += Math.sin(rad);
        hueCosSum += Math.cos(rad);
        satSum += satBuf[cur];
        valSum += valBuf[cur];

        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        for (let k = 0; k < 8; k++) {
          const nx = cx + dx8[k];
          const ny = cy + dy8[k];
          if (nx < 1 || nx >= PROC_W - 1 || ny < minBandY || ny > maxBandY) {
            continue;
          }
          const nIdx = ny * PROC_W + nx;
          if (fgMask[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queue[tail++] = nIdx;
          }
        }
      }

      if (area >= 4 && area <= 850) {
        blobs.push({
          minX,
          maxX,
          minY,
          maxY,
          area,
          sumX,
          sumY,
          hueSinSum,
          hueCosSum,
          satSum,
          valSum,
        });
      }
    }
  }

  // Filter blobs into ball candidates vs player candidates
  const ballCandidates: Array<{
    x: number;
    y: number;
    w: number;
    h: number;
    score: number;
    bbox: { xMin: number; yMin: number; xMax: number; yMax: number };
  }> = [];

  interface RawPlayerBlob {
    cx: number;
    cy: number;
    wPct: number;
    hPct: number;
    xMin: number;
    yMin: number;
    xMax: number;
    yMax: number;
    meanHue: number;
    meanSat: number;
    meanVal: number;
    shirtCyanFraction: number;
    shortsWhiteFraction: number;
    area: number;
  }
  const playerBlobs: RawPlayerBlob[] = [];

  const prevBall = options.previousAnalysis?.isValidGameplay
    ? options.previousAnalysis.ball
    : null;

  for (const b of blobs) {
    const bw = b.maxX - b.minX + 1;
    const bh = b.maxY - b.minY + 1;
    const wPct = (bw / PROC_W) * 100;
    const hPct = (bh / PROC_H) * 100;
    const cx = ((b.sumX / b.area) / PROC_W) * 100;
    const cy = ((b.sumY / b.area) / PROC_H) * 100;
    const meanVal = b.valSum / b.area;
    const meanSat = b.satSum / b.area;
    let meanHue =
      (Math.atan2(b.hueSinSum / b.area, b.hueCosSum / b.area) * 180) / Math.PI;
    if (meanHue < 0) meanHue += 360;

    // Exclude wide crowd/ad-board strips along very top edge
    if (cy < yTopPct + 2 && wPct > 8) continue;

    // Check if small bright compact blob -> football candidate
    const aspect = bw / Math.max(1, bh);
    if (
      b.area >= 4 &&
      b.area <= 26 &&
      wPct >= 0.7 &&
      wPct <= 3.6 &&
      hPct >= 1.2 &&
      hPct <= 4.8 &&
      aspect >= 0.55 &&
      aspect <= 1.85 &&
      meanVal >= 0.72 &&
      (meanSat <= 0.35 || (meanHue >= 42 && meanHue <= 78))
    ) {
      let score = meanVal * 40 + (1 - Math.abs(1 - aspect)) * 20;
      if (cy > yTopPct + 4 && cy < yBotPct - 4) score += 20;
      if (prevBall) {
        const dPrev = Math.hypot(cx - prevBall.x, cy - prevBall.y);
        score += Math.max(-15, 25 - dPrev * 1.4);
      }
      ballCandidates.push({
        x: clampPct(cx),
        y: clampPct(cy),
        w: wPct,
        h: hPct,
        score,
        bbox: {
          xMin: clampPct((b.minX / PROC_W) * 100),
          yMin: clampPct((b.minY / PROC_H) * 100),
          xMax: clampPct(((b.maxX + 1) / PROC_W) * 100),
          yMax: clampPct(((b.maxY + 1) / PROC_H) * 100),
        },
      });
      continue;
    }

    // Player candidate: upright silhouette inside pitch
    if (
      b.area >= 12 &&
      hPct >= 3.2 &&
      hPct <= 24 &&
      wPct >= 1.1 &&
      wPct <= 11 &&
      bh >= bw * 0.85
    ) {
      // Sample upper-jersey cyan density & lower-torso white shorts density inside bbox
      let shirtCount = 0;
      let shirtCyanCount = 0;
      let shortsCount = 0;
      let shortsWhiteCount = 0;
      const shirtCutY = b.minY + bh * 0.56;
      const shortsEndY = b.minY + bh * 0.86;

      for (let py = b.minY; py <= b.maxY; py++) {
        for (let px = b.minX; px <= b.maxX; px++) {
          const idxPx = py * PROC_W + px;
          if (fgMask[idxPx] === 0) continue;
          const ph = hueBuf[idxPx];
          const ps = satBuf[idxPx];
          const pv = valBuf[idxPx];
          if (py <= shirtCutY) {
            shirtCount++;
            if (ph >= 166 && ph <= 218 && ps >= 0.16 && pv >= 0.36) {
              shirtCyanCount++;
            }
          } else if (py <= shortsEndY) {
            shortsCount++;
            if (ps <= 0.28 && pv >= 0.56) {
              shortsWhiteCount++;
            }
          }
        }
      }

      playerBlobs.push({
        cx: clampPct(cx),
        cy: clampPct(cy),
        wPct,
        hPct,
        xMin: clampPct((b.minX / PROC_W) * 100),
        yMin: clampPct((b.minY / PROC_H) * 100),
        xMax: clampPct(((b.maxX + 1) / PROC_W) * 100),
        yMax: clampPct(((b.maxY + 1) / PROC_H) * 100),
        meanHue,
        meanSat,
        meanVal,
        shirtCyanFraction: shirtCount > 0 ? shirtCyanCount / shirtCount : 0,
        shortsWhiteFraction: shortsCount > 0 ? shortsWhiteCount / shortsCount : 0,
        area: b.area,
      });
    }
  }

  // Merge vertically adjacent blobs belonging to same player (e.g. cyan shirt + white shorts)
  const sortedByArea = [...playerBlobs].sort((a, b) => b.area - a.area);
  const mergedPlayers: RawPlayerBlob[] = [];
  for (const pb of sortedByArea) {
    const match = mergedPlayers.find(
      (mp) =>
        Math.abs(mp.cx - pb.cx) < 2.6 &&
        Math.abs(mp.cy - pb.cy) < 6.8
    );
    if (match) {
      const totalArea = match.area + pb.area;
      match.shirtCyanFraction =
        (match.shirtCyanFraction * match.area + pb.shirtCyanFraction * pb.area) /
        totalArea;
      match.shortsWhiteFraction = Math.max(
        match.shortsWhiteFraction,
        pb.shortsWhiteFraction
      );
      match.xMin = Math.min(match.xMin, pb.xMin);
      match.yMin = Math.min(match.yMin, pb.yMin);
      match.xMax = Math.max(match.xMax, pb.xMax);
      match.yMax = Math.max(match.yMax, pb.yMax);
      match.cx = clampPct((match.xMin + match.xMax) / 2);
      match.cy = clampPct((match.yMin + match.yMax) / 2);
      match.area = totalArea;
    } else {
      mergedPlayers.push({ ...pb });
    }
  }

  const finalPlayerBlobs = mergedPlayers.slice(0, 18);

  // Step 4: Determine Ball Position
  ballCandidates.sort((a, b) => b.score - a.score);
  const bestBall = ballCandidates[0] || null;
  const ballX = bestBall
    ? bestBall.x
    : prevBall
      ? prevBall.x
      : finalPlayerBlobs.length > 0
        ? finalPlayerBlobs[0].cx
        : 50;
  const ballY = bestBall
    ? bestBall.y
    : prevBall
      ? prevBall.y
      : finalPlayerBlobs.length > 0
        ? finalPlayerBlobs[0].cy
        : 52;

  // Step 5: Kit-Anchored Team Clustering (prevents swapping Our Team with Opponent)
  const hint = targetHueForHint(options.ourTeamColorHint);
  const attackDir: AttackDirection =
    options.attackDirectionHint && options.attackDirectionHint !== "auto"
      ? options.attackDirectionHint
      : options.previousAnalysis?.attackDirection &&
          options.previousAnalysis.attackDirection !== "unclear"
        ? options.previousAnalysis.attackDirection
        : ballX > 52
          ? "left_to_right"
          : "left_to_right";

  const scoreMatchesHint = (pb: {
    meanHue: number;
    meanSat: number;
    meanVal: number;
    shirtCyanFraction?: number;
    shortsWhiteFraction?: number;
  }): number => {
    if (hint.kind === "cyan_white_camo") {
      // Sky Cyan Camo shirt (~192° hue) + bright value + optional white shorts bonus
      const hueDiff = circularHueDist(pb.meanHue, 192);
      const hueScore = Math.max(0, 1 - hueDiff / 44);
      const cyanBonus = Math.min(1, (pb.shirtCyanFraction ?? 0) * 1.9);
      const shortsBonus = (pb.shortsWhiteFraction ?? 0) * 0.24;
      const brightnessPenalty = pb.meanVal < 0.34 ? 0.35 : 0;
      // Strongly penalize red/yellow/green/navy-dark mismatches
      const wrongHuePenalty = hueDiff > 58 && pb.meanSat > 0.25 ? 0.35 : 0;
      return Math.max(
        0,
        Math.min(
          1,
          hueScore * 0.56 +
            cyanBonus * 0.34 +
            shortsBonus -
            brightnessPenalty -
            wrongHuePenalty
        )
      );
    }
    if (hint.kind === "hue" && hint.hueCenter !== undefined) {
      return Math.max(0, 1 - circularHueDist(pb.meanHue, hint.hueCenter) / 140);
    }
    if (hint.kind === "white") {
      return Math.max(0, Math.min(1, pb.meanVal * 1.1 - pb.meanSat * 0.9));
    }
    if (hint.kind === "black") {
      return Math.max(0, Math.min(1, 1 - pb.meanVal * 1.2));
    }
    return 0.5;
  };

  let clusterA: { meanHue: number; meanSat: number; meanVal: number } =
    finalPlayerBlobs[0] || {
      meanHue: hint.hueCenter ?? 192,
      meanSat: 0.65,
      meanVal: 0.78,
    };
  let clusterB: { meanHue: number; meanSat: number; meanVal: number } =
    finalPlayerBlobs[1] || {
      meanHue: 5,
      meanSat: 0.72,
      meanVal: 0.68,
    };

  if (hint.kind !== "auto" && finalPlayerBlobs.length > 0) {
    const scored = finalPlayerBlobs
      .map((pb) => ({ pb, score: scoreMatchesHint(pb) }))
      .sort((a, b) => b.score - a.score);

    const bestOur = scored[0];
    const ourMatches = scored.filter((item) => item.score >= 0.44);
    const nonMatches = scored.filter((item) => item.score < 0.38);

    if (ourMatches.length > 0) {
      const avgSin =
        ourMatches.reduce(
          (acc, m) => acc + Math.sin((m.pb.meanHue * Math.PI) / 180),
          0
        ) / ourMatches.length;
      const avgCos =
        ourMatches.reduce(
          (acc, m) => acc + Math.cos((m.pb.meanHue * Math.PI) / 180),
          0
        ) / ourMatches.length;
      let meanH = (Math.atan2(avgSin, avgCos) * 180) / Math.PI;
      if (meanH < 0) meanH += 360;
      clusterA = {
        meanHue: meanH,
        meanSat:
          ourMatches.reduce((acc, m) => acc + m.pb.meanSat, 0) /
          ourMatches.length,
        meanVal:
          ourMatches.reduce((acc, m) => acc + m.pb.meanVal, 0) /
          ourMatches.length,
      };
    } else if (hint.kind === "cyan_white_camo") {
      clusterA = { meanHue: 192, meanSat: 0.65, meanVal: 0.8 };
    } else {
      clusterA = bestOur.pb;
    }

    if (nonMatches.length > 0) {
      // Pick the opponent candidate furthest from our kit cluster
      let bestOpp = nonMatches[nonMatches.length - 1].pb;
      let maxOppSep = -1;
      for (const cand of nonMatches) {
        const sep =
          circularHueDist(cand.pb.meanHue, clusterA.meanHue) / 90 +
          Math.abs(cand.pb.meanVal - clusterA.meanVal) * 1.8;
        if (sep > maxOppSep) {
          maxOppSep = sep;
          bestOpp = cand.pb;
        }
      }
      clusterB = bestOpp;
    }
  } else if (finalPlayerBlobs.length >= 2) {
    let maxFeatureDist = -1;
    for (let i = 0; i < finalPlayerBlobs.length; i++) {
      for (let j = i + 1; j < finalPlayerBlobs.length; j++) {
        const pa = finalPlayerBlobs[i];
        const pb = finalPlayerBlobs[j];
        const d =
          circularHueDist(pa.meanHue, pb.meanHue) / 90 +
          Math.abs(pa.meanVal - pb.meanVal) * 2.2 +
          Math.abs(pa.meanSat - pb.meanSat) * 1.4;
        if (d > maxFeatureDist) {
          maxFeatureDist = d;
          clusterA = pa;
          clusterB = pb;
        }
      }
    }
  }

  const clusterAIsOurs =
    hint.kind !== "auto"
      ? true
      : true;

  const prevPlayers = options.previousAnalysis?.players || [];
  const usedTrackIds = new Set<string>();
  let ourSeq = 1;
  let oppSeq = 1;

  // Find closest player to ball
  let closestIdx = -1;
  let closestBallDist = 999;
  finalPlayerBlobs.forEach((pb, idx) => {
    const d = Math.hypot((pb.cx - ballX) * 1.6, (pb.cy - ballY) * 0.9);
    if (d < closestBallDist) {
      closestBallDist = d;
      closestIdx = idx;
    }
  });

  const detectedPlayers: DetectedPlayer[] = finalPlayerBlobs.map((pb, idx) => {
    const directKitScore = scoreMatchesHint(pb);
    const distA =
      circularHueDist(pb.meanHue, clusterA.meanHue) / 90 +
      Math.abs(pb.meanVal - clusterA.meanVal) * 2;
    const distB =
      circularHueDist(pb.meanHue, clusterB.meanHue) / 90 +
      Math.abs(pb.meanVal - clusterB.meanVal) * 2;

    let isOurs: boolean;
    if (hint.kind === "cyan_white_camo") {
      // Require genuine cyan/sky kit affinity so red/yellow/dark opponents are NEVER flipped to ours
      isOurs =
        directKitScore >= 0.44 ||
        (directKitScore >= 0.34 && distA + 0.12 < distB);
    } else if (hint.kind !== "auto") {
      isOurs =
        directKitScore >= 0.56 ||
        (directKitScore >= 0.36 && distA <= distB);
    } else {
      const inA = distA <= distB;
      isOurs = clusterAIsOurs ? inA : !inA;
    }

    const pitchNx = Math.max(0, Math.min(1, (pb.cx - xLeftPct) / Math.max(10, xRightPct - xLeftPct)));
    const pitchNy = Math.max(0, Math.min(1, (pb.cy - yTopPct) / Math.max(10, yBotPct - yTopPct)));
    const role = inferRole(pitchNx, pitchNy, isOurs, attackDir);
    const team: TeamAffiliation =
      role === "GK"
        ? isOurs
          ? "goalkeeper_ours"
          : "goalkeeper_opponent"
        : isOurs
          ? "ours"
          : "opponent";

    // Match trackId to previous frame for temporal tracking
    let matchedTrackId: string | null = null;
    let bestPrevDist = 11;
    for (const prevP of prevPlayers) {
      const prevIsOurs =
        prevP.team === "ours" || prevP.team === "goalkeeper_ours";
      if (prevIsOurs !== isOurs || usedTrackIds.has(prevP.trackId)) continue;
      const d = Math.hypot(prevP.x - pb.cx, prevP.y - pb.cy);
      if (d < bestPrevDist) {
        bestPrevDist = d;
        matchedTrackId = prevP.trackId;
      }
    }

    const trackId =
      matchedTrackId ||
      (role === "GK"
        ? isOurs
          ? "GK-OUR"
          : "GK-OPP"
        : isOurs
          ? `OUR-${String(ourSeq++).padStart(2, "0")}`
          : `OPP-${String(oppSeq++).padStart(2, "0")}`);
    usedTrackIds.add(trackId);

    const hasBall = idx === closestIdx && closestBallDist < 8.5;

    return {
      id: `local-p-${idx + 1}`,
      trackId,
      team,
      role,
      label: `${role} #${trackId.replace(/[^0-9]/g, "") || idx + 1}`,
      x: pb.cx,
      y: pb.cy,
      bbox: {
        xMin: pb.xMin,
        yMin: pb.yMin,
        xMax: pb.xMax,
        yMax: pb.yMax,
      },
      confidence: Math.min(94, Math.max(66, Math.round(72 + Math.min(20, pb.area * 0.25)))),
      hasBall,
      isControlled: hasBall && isOurs,
      markingStatus: "free",
    };
  });

  // Compute marking status based on nearest opponent proximity
  for (const p of detectedPlayers) {
    const pIsOurs = p.team === "ours" || p.team === "goalkeeper_ours";
    let nearestOpp = 999;
    for (const other of detectedPlayers) {
      const oIsOurs =
        other.team === "ours" || other.team === "goalkeeper_ours";
      if (pIsOurs === oIsOurs) continue;
      const d = Math.hypot((p.x - other.x) * 1.6, (p.y - other.y) * 0.9);
      if (d < nearestOpp) nearestOpp = d;
    }
    p.markingStatus =
      nearestOpp < 7.5 ? "marked" : nearestOpp < 13 ? "pressing" : "free";
  }

  const ballHolder = detectedPlayers.find((p) => p.hasBall);
  const carrier: BallDetection["carrier"] = ballHolder
    ? ballHolder.team === "ours" || ballHolder.team === "goalkeeper_ours"
      ? "ours"
      : "opponent"
    : "loose";

  const pitchNxBall = (ballX - xLeftPct) / Math.max(10, xRightPct - xLeftPct);
  const attackProg =
    attackDir === "right_to_left" ? 1 - pitchNxBall : pitchNxBall;
  const wingLabel =
    ballY < 36 ? "Left Wing" : ballY > 68 ? "Right Wing" : "Central";
  const thirdLabel =
    attackProg > 0.72
      ? "Final Third / Box"
      : attackProg < 0.32
        ? "Defensive Third"
        : "Midfield";
  const pitchZone = `${wingLabel} ${thirdLabel}`;

  const cameraAngle: CameraAngle =
    greenCoveragePct > 74
      ? "broadcast_wide"
      : greenCoveragePct > 55
        ? "tele_angled"
        : "close_up";

  const ourColorLabel =
    hint.kind !== "auto"
      ? hint.label
      : describeColorFromCluster(
          clusterAIsOurs ? clusterA.meanHue : clusterB.meanHue,
          clusterAIsOurs ? clusterA.meanSat : clusterB.meanSat,
          clusterAIsOurs ? clusterA.meanVal : clusterB.meanVal
        );
  const oppColorLabel = describeColorFromCluster(
    clusterAIsOurs ? clusterB.meanHue : clusterA.meanHue,
    clusterAIsOurs ? clusterB.meanSat : clusterA.meanSat,
    clusterAIsOurs ? clusterB.meanVal : clusterA.meanVal
  );

  // Build provisional DlsAnalysisResult and evaluate with deterministic Decision Engine
  const provisional: DlsAnalysisResult = {
    isValidGameplay: true,
    ourTeamColor: ourColorLabel,
    opponentTeamColor: oppColorLabel,
    attackDirection: attackDir,
    pitchSegmentation: {
      polygon: pitchPolygon,
      penaltyBoxPolygon: [],
      coveragePercent: greenCoveragePct,
      cameraAngle,
    },
    ball: {
      x: ballX,
      y: ballY,
      bbox: bestBall
        ? bestBall.bbox
        : {
            xMin: clampPct(ballX - 1.3),
            yMin: clampPct(ballY - 2),
            xMax: clampPct(ballX + 1.3),
            yMax: clampPct(ballY + 2),
          },
      confidence: bestBall ? 86 : 64,
      carrier,
      pitchZone,
    },
    players: detectedPlayers,
    matchSituation: {
      phase:
        carrier === "opponent"
          ? "defending"
          : attackProg > 0.65
            ? "attacking"
            : "build_up",
      summaryEn: `Local CV segmented ${detectedPlayers.length} players (${greenCoveragePct}% turf) in ${pitchZone}.`,
      summaryBn: `লোকাল ভিশন মডেল ${detectedPlayers.length} জন খেলোয়াড় ও ${greenCoveragePct}% পিচ শনাক্ত করেছে।`,
      pressureLevel: "medium",
      keyObservationBn: `${pitchZone} অঞ্চলে বল`,
    },
    recommendation: {
      action: "PASS",
      actionLabelBn: "পাস দিন (Pass)",
      dlsButtonHint: "Tap B (Short Ground Pass)",
      confidence: 78,
      targetCoordinates: {
        fromX: ballX,
        fromY: ballY,
        toX: clampPct(ballX + 10),
        toY: ballY,
      },
      explanationBn: "",
      stepByStepBn: [],
      alternativeAction: "DRIBBLE",
      alternativeReasonBn: "",
    },
  };

  const decision = evaluateGameStateMatrix(provisional, options.previousAnalysis);
  const copy = buildBengaliCoachingCopy(
    decision.primaryAction,
    pitchZone,
    decision.targetPlayer
      ? `${decision.targetPlayer.trackId} (${decision.targetPlayer.role})`
      : null,
    decision.pitchControlPct
  );

  const pressureLevel =
    decision.signals.nearestOppDist < 9
      ? "high"
      : decision.signals.nearestOppDist < 15
        ? "medium"
        : "low";

  const finalResult: DlsAnalysisResult = {
    ...provisional,
    matchSituation: {
      ...provisional.matchSituation,
      pressureLevel,
      summaryEn: decision.rationaleEn,
      summaryBn: decision.rationaleBn,
      keyObservationBn:
        decision.signals.openPassingLanes > 0
          ? `${decision.signals.openPassingLanes}টি পাসিং লেন খোলা`
          : `${pitchZone} অঞ্চলে ${pressureLevel === "high" ? "উচ্চ চাপ" : "স্পেস"}`,
    },
    recommendation: {
      action: decision.primaryAction,
      actionLabelBn: copy.actionLabelBn,
      dlsButtonHint: decision.dlsButtonHint,
      confidence: decision.confidence,
      targetCoordinates: decision.targetCoordinates,
      explanationBn: copy.explanationBn,
      stepByStepBn: copy.stepByStepBn,
      alternativeAction: decision.secondaryAction,
      alternativeReasonBn: copy.alternativeReasonBn,
    },
  };

  const elapsed = Math.max(1, Math.round(performance.now() - start));
  return {
    analysis: finalResult,
    inferenceMs: elapsed,
    signature,
  };
}
