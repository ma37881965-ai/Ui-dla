import type {
  DlsAnalysisResult,
  FrameEntry,
  VisualBaselineSummary,
} from "../types/dls";
import { buildGameStateMatrix } from "./gameStateMatrix";

export interface PreparedImage {
  dataUrl: string;
  base64: string;
  mimeType: string;
  thumbnailDataUrl: string;
}

export interface ExtractedVideoFrame extends PreparedImage {
  frameIndex: number;
  timestampLabel: string;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load the selected image."));
    img.src = src;
  });
}

function resizeElementToDataUrl(
  source: HTMLImageElement | HTMLVideoElement,
  naturalWidth: number,
  naturalHeight: number,
  maxWidth: number,
  quality: number
): string {
  const scale = naturalWidth > maxWidth ? maxWidth / naturalWidth : 1;
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas context unavailable.");
  }

  ctx.drawImage(source, 0, 0, width, height);
  return canvas.toDataURL("image/jpeg", quality);
}

export async function prepareImageFile(file: File): Promise<PreparedImage> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please select an image file (PNG, JPG, or WebP).");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    const dataUrl = resizeElementToDataUrl(
      img,
      img.naturalWidth,
      img.naturalHeight,
      1280,
      0.88
    );
    const thumbnailDataUrl = resizeElementToDataUrl(
      img,
      img.naturalWidth,
      img.naturalHeight,
      640,
      0.76
    );
    const base64 = dataUrl.split(",")[1] || "";
    return {
      dataUrl,
      base64,
      mimeType: "image/jpeg",
      thumbnailDataUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function prepareImageFromUrl(url: string): Promise<PreparedImage> {
  const img = await loadImage(url);
  const dataUrl = resizeElementToDataUrl(
    img,
    img.naturalWidth,
    img.naturalHeight,
    1280,
    0.88
  );
  const thumbnailDataUrl = resizeElementToDataUrl(
    img,
    img.naturalWidth,
    img.naturalHeight,
    640,
    0.76
  );
  const base64 = dataUrl.split(",")[1] || "";
  return {
    dataUrl,
    base64,
    mimeType: "image/jpeg",
    thumbnailDataUrl,
  };
}

function formatVideoTimestamp(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${secs.toFixed(1).padStart(4, "0")}`;
}

export async function extractVideoFrames(
  file: File,
  maxFrames = 6
): Promise<ExtractedVideoFrame[]> {
  if (!file.type.startsWith("video/")) {
    throw new Error("Please select a valid video file (MP4, WebM, or MOV).");
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(new Error("Could not decode the selected gameplay video."));
      };
      const cleanup = () => {
        video.removeEventListener("loadeddata", onLoaded);
        video.removeEventListener("error", onError);
      };
      video.addEventListener("loadeddata", onLoaded);
      video.addEventListener("error", onError);
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    const frameCount =
      duration < 1.5 ? 2 : Math.min(maxFrames, Math.max(3, Math.round(duration / 1.2) + 1));

    const timestamps: number[] = [];
    for (let i = 0; i < frameCount; i++) {
      const ratio = frameCount === 1 ? 0 : i / (frameCount - 1);
      // Avoid exact 0.000 or duration end edge that may stall decoders
      const t = Math.min(Math.max(0.05, ratio * Math.max(0.1, duration - 0.1)), duration);
      timestamps.push(t);
    }

    const frames: ExtractedVideoFrame[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const targetTime = timestamps[i];
      await new Promise<void>((resolve, reject) => {
        const onSeeked = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(new Error("Failed while extracting video frames."));
        };
        const cleanup = () => {
          video.removeEventListener("seeked", onSeeked);
          video.removeEventListener("error", onError);
        };
        video.addEventListener("seeked", onSeeked);
        video.addEventListener("error", onError);
        video.currentTime = targetTime;
      });

      const dataUrl = resizeElementToDataUrl(video, width, height, 1280, 0.86);
      const thumbnailDataUrl = resizeElementToDataUrl(video, width, height, 640, 0.74);
      const base64 = dataUrl.split(",")[1] || "";
      frames.push({
        frameIndex: i,
        timestampLabel: formatVideoTimestamp(targetTime),
        dataUrl,
        base64,
        mimeType: "image/jpeg",
        thumbnailDataUrl,
      });
    }

    return frames;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressDataUrlForCloud(
  sourceDataUrl: string,
  maxWidth = 768,
  quality = 0.68
): Promise<{ base64: string; payloadKb: number }> {
  const img = await loadImage(sourceDataUrl);
  const compactUrl = resizeElementToDataUrl(
    img,
    img.naturalWidth,
    img.naturalHeight,
    maxWidth,
    quality
  );
  const base64 = compactUrl.split(",")[1] || "";
  const payloadKb = Number(((base64.length * 0.75) / 1024).toFixed(1));
  return { base64, payloadKb };
}

export function buildBaselineSummaryText(result: DlsAnalysisResult): string {
  const matrix = buildGameStateMatrix(result);
  const playerTokens = matrix.rows
    .slice(0, 14)
    .map(
      (r) =>
        `${r.trackId}(${r.team}:${r.role}@${r.x},${r.y},d=${r.ballDistance}u,${r.stateLabel})`
    )
    .join(", ");
  return `Ours=${result.ourTeamColor}, Opp=${result.opponentTeamColor}, Ball=(${matrix.ball.x},${matrix.ball.y}), NearestOpp=${matrix.ball.nearestOppDist}u, OpenLanes=${matrix.teamSummary.openPassingLanes}, PitchCoverage=${
    result.pitchSegmentation?.coveragePercent ?? 68
  }%, Matrix=[${playerTokens}]`;
}

export function computeVisualBaseline(frames: FrameEntry[]): VisualBaselineSummary {
  const validFrames = frames.filter(
    (f) => f.status === "done" && f.analysis && f.analysis.isValidGameplay
  );

  if (validFrames.length === 0) {
    return {
      totalFrames: frames.length,
      segmentedFrames: 0,
      avgPitchCoverage: 0,
      avgPlayersDetected: 0,
      ballDetectionRate: 0,
      uniqueTrackCount: 0,
    };
  }

  let coverageSum = 0;
  let playerSum = 0;
  let ballHits = 0;
  const trackIds = new Set<string>();

  for (const frame of validFrames) {
    const a = frame.analysis!;
    coverageSum += a.pitchSegmentation?.coveragePercent ?? 0;
    playerSum += a.players.length;
    if (a.ball && Number.isFinite(a.ball.x) && Number.isFinite(a.ball.y)) {
      ballHits += 1;
    }
    for (const p of a.players) {
      if (p.trackId) trackIds.add(p.trackId);
    }
  }

  return {
    totalFrames: frames.length,
    segmentedFrames: validFrames.length,
    avgPitchCoverage: Math.round(coverageSum / validFrames.length),
    avgPlayersDetected: Number((playerSum / validFrames.length).toFixed(1)),
    ballDetectionRate: Math.round((ballHits / validFrames.length) * 100),
    uniqueTrackCount: trackIds.size,
  };
}
