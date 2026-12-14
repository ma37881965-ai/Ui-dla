import { useMemo, useState, type RefObject } from "react";
import {
  CheckCircle2,
  Eye,
  Film,
  Layers,
  Loader2,
  Pause,
  Play,
  Plus,
  Scan,
  Upload,
} from "lucide-react";
import type {
  BoundingBox,
  DlsAnalysisResult,
  FrameEntry,
  TacticalAction,
  VisualBaselineSummary,
} from "../types/dls";
import {
  aspectDistance,
  buildGameStateMatrix,
} from "../utils/gameStateMatrix";
import {
  ALL_MENU_NAV_TARGETS,
  DEFAULT_HUD_LAYOUT,
  getAspectCorrectedJoystickRadii,
  SCREEN_RESOLUTIONS,
  type GesturePlan,
  type LiveTouchCursor,
  type ReactionWaitState,
} from "../utils/gestureSimulator";

export type OverlayMode = "all" | "segments" | "vector" | "players" | "clean";

interface TacticalCanvasProps {
  imageSrc: string | null;
  analysis: DlsAnalysisResult | null;
  previousAnalysis?: DlsAnalysisResult | null;
  isAnalyzing: boolean;
  onTriggerUpload: () => void;
  onAddFrames?: () => void;
  frames?: FrameEntry[];
  activeFrameIndex?: number;
  onSelectFrame?: (index: number) => void;
  isPlayingSequence?: boolean;
  onTogglePlaySequence?: () => void;
  baselineSummary?: VisualBaselineSummary | null;
  selectedPlayerId?: string | null;
  onSelectPlayer?: (playerId: string | null) => void;
  analyzingProgressLabel?: string | null;
  engineVector?: {
    action: TacticalAction;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
  } | null;
  surfaceRef?: RefObject<HTMLDivElement | null>;
  showTouchHud?: boolean;
  gesturePlan?: GesturePlan | null;
  liveTouchCursors?: LiveTouchCursor[];
  gestureReactionState?: ReactionWaitState | null;
}

const ACTION_VECTOR_COLORS: Record<TacticalAction, string> = {
  PASS: "#10B981",
  THROUGH_PASS: "#38BDF8",
  SHOOT: "#F59E0B",
  DRIBBLE: "#A78BFA",
  DEFEND: "#F43F5E",
};

function clampCoord(val: number, min = 1, max = 99): number {
  if (!Number.isFinite(val)) return 50;
  return Math.max(min, Math.min(max, val));
}

function getSafeBbox(
  bbox: BoundingBox | undefined,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number
): BoundingBox {
  if (!bbox) {
    return {
      xMin: clampCoord(cx - halfW, 0, 98),
      yMin: clampCoord(cy - halfH, 0, 98),
      xMax: clampCoord(cx + halfW, 2, 100),
      yMax: clampCoord(cy + halfH, 2, 100),
    };
  }
  const xMin = clampCoord(bbox.xMin, 0, 98);
  const yMin = clampCoord(bbox.yMin, 0, 98);
  const xMax = clampCoord(Math.max(bbox.xMax, xMin + 1.2), 1, 100);
  const yMax = clampCoord(Math.max(bbox.yMax, yMin + 1.8), 1, 100);
  return { xMin, yMin, xMax, yMax };
}

export default function TacticalCanvas({
  imageSrc,
  analysis,
  previousAnalysis = null,
  isAnalyzing,
  onTriggerUpload,
  onAddFrames,
  frames = [],
  activeFrameIndex = 0,
  onSelectFrame,
  isPlayingSequence = false,
  onTogglePlaySequence,
  baselineSummary,
  selectedPlayerId = null,
  onSelectPlayer,
  analyzingProgressLabel,
  engineVector = null,
  surfaceRef,
  showTouchHud = false,
  gesturePlan = null,
  liveTouchCursors = [],
  gestureReactionState = null,
}: TacticalCanvasProps) {
  const [overlayMode, setOverlayMode] = useState<OverlayMode>("all");
  const [imgError, setImgError] = useState(false);
  const [hoveredPlayerId, setHoveredPlayerId] = useState<string | null>(null);

  const isValid = Boolean(analysis && analysis.isValidGameplay);
  const showPitch =
    isValid && (overlayMode === "all" || overlayMode === "segments");
  const showPlayers =
    isValid &&
    (overlayMode === "all" ||
      overlayMode === "segments" ||
      overlayMode === "players");
  const showVector =
    isValid && (overlayMode === "all" || overlayMode === "vector");
  const showBall = isValid && overlayMode !== "clean";

  const activeVectorAction =
    engineVector?.action || analysis?.recommendation.action || "PASS";
  const vectorColor = ACTION_VECTOR_COLORS[activeVectorAction] || "#10B981";

  const fromX = engineVector
    ? clampCoord(engineVector.fromX)
    : analysis
      ? clampCoord(analysis.recommendation.targetCoordinates.fromX)
      : 50;
  const fromY = engineVector
    ? clampCoord(engineVector.fromY)
    : analysis
      ? clampCoord(analysis.recommendation.targetCoordinates.fromY)
      : 50;
  const toX = engineVector
    ? clampCoord(engineVector.toX)
    : analysis
      ? clampCoord(analysis.recommendation.targetCoordinates.toX)
      : 50;
  const toY = engineVector
    ? clampCoord(engineVector.toY)
    : analysis
      ? clampCoord(analysis.recommendation.targetCoordinates.toY)
      : 50;

  const pitchPolygonPoints = useMemo(() => {
    const pts = analysis?.pitchSegmentation?.polygon;
    if (!pts || pts.length < 3) return "";
    return pts
      .map((p) => `${clampCoord(p.x, 0, 100)},${clampCoord(p.y, 0, 100)}`)
      .join(" ");
  }, [analysis]);

  const pitchMaskPath = useMemo(() => {
    const pts = analysis?.pitchSegmentation?.polygon;
    if (!pts || pts.length < 3) return "";
    const polyPath =
      pts
        .map(
          (p, i) =>
            `${i === 0 ? "M" : "L"} ${clampCoord(p.x, 0, 100)} ${clampCoord(
              p.y,
              0,
              100
            )}`
        )
        .join(" ") + " Z";
    return `M 0 0 H 100 V 100 H 0 Z ${polyPath}`;
  }, [analysis]);

  const penaltyPolygonPoints = useMemo(() => {
    const pts = analysis?.pitchSegmentation?.penaltyBoxPolygon;
    if (!pts || pts.length < 3) return "";
    return pts
      .map((p) => `${clampCoord(p.x, 0, 100)},${clampCoord(p.y, 0, 100)}`)
      .join(" ");
  }, [analysis]);

  const ballBbox = useMemo(() => {
    if (!analysis?.ball) return null;
    return getSafeBbox(
      analysis.ball.bbox,
      analysis.ball.x,
      analysis.ball.y,
      1.6,
      2.4
    );
  }, [analysis]);

  // Multi-frame ball trajectory path across segmented frames
  const ballTrajectory = useMemo(() => {
    if (frames.length < 2) return [];
    return frames
      .slice(0, activeFrameIndex + 1)
      .filter((f) => f.status === "done" && f.analysis?.isValidGameplay)
      .map((f) => ({
        frameIndex: f.frameIndex,
        x: clampCoord(f.analysis!.ball.x),
        y: clampCoord(f.analysis!.ball.y),
      }));
  }, [frames, activeFrameIndex]);

  const inspectedPlayer = useMemo(() => {
    const targetId = hoveredPlayerId || selectedPlayerId;
    if (!targetId || !analysis?.players) return null;
    return analysis.players.find((p) => p.id === targetId) || null;
  }, [analysis, hoveredPlayerId, selectedPlayerId]);

  const projectionMatrix = useMemo(() => {
    if (!isValid || !analysis) return null;
    return buildGameStateMatrix(
      analysis,
      previousAnalysis,
      frames,
      activeFrameIndex
    );
  }, [isValid, analysis, previousAnalysis, frames, activeFrameIndex]);

  const inspectedRow = useMemo(() => {
    if (!inspectedPlayer || !projectionMatrix) return null;
    return (
      projectionMatrix.rows.find((r) => r.playerId === inspectedPlayer.id) ||
      null
    );
  }, [inspectedPlayer, projectionMatrix]);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
        <div className="flex items-center gap-2 min-w-0">
          <Eye className="w-4 h-4 text-emerald-700 shrink-0" />
          <h2 className="text-sm font-semibold text-slate-900 truncate">
            Gameplay Segmentation & Vision Canvas
          </h2>
        </div>

        {isValid ? (
          <div
            role="tablist"
            aria-label="Overlay visibility"
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto"
          >
            {(
              [
                { id: "all", label: "All" },
                { id: "segments", label: "Segments" },
                { id: "vector", label: "Arrow" },
                { id: "players", label: "Boxes" },
                { id: "clean", label: "Raw" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={overlayMode === tab.id}
                onClick={() => setOverlayMode(tab.id)}
                className={`min-h-[34px] px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  overlayMode === tab.id
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-xs text-slate-500 whitespace-nowrap">
            16:9 Pitch View
          </span>
        )}
      </div>

      {/* Main 16:9 Frame & SVG Segmentation Overlay */}
      <div
        ref={surfaceRef}
        className="relative w-full aspect-video bg-[#0B1F17] overflow-hidden select-none"
      >
        {imageSrc && !imgError ? (
          <img
            src={imageSrc}
            alt="Uploaded Dream League Soccer gameplay frame"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover block"
          />
        ) : (
          <button
            type="button"
            onClick={onTriggerUpload}
            className="w-full h-full flex flex-col items-center justify-center gap-3 p-6 text-center text-slate-200 hover:bg-emerald-950/60 transition-colors cursor-pointer"
          >
            <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center">
              <Upload className="w-6 h-6 text-emerald-300" />
            </div>
            <div className="space-y-1 max-w-md">
              <p className="text-base font-semibold text-white">
                Upload DLS Screenshots or Gameplay Video
              </p>
              <p className="text-xs text-slate-300 leading-relaxed">
                Upload a single screenshot, a multi-frame image sequence, or an MP4/WebM gameplay clip to segment the pitch, ball, and every player bounding box across frames.
              </p>
            </div>
          </button>
        )}

        {/* SVG Segmentation Mask + Bounding Boxes + Tactical Vector */}
        {imageSrc && isValid && analysis && (
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              <marker
                id="dls-tactical-arrow"
                viewBox="0 0 10 10"
                refX="7"
                refY="5"
                markerWidth="4.2"
                markerHeight="4.2"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={vectorColor} />
              </marker>
            </defs>

            {/* 1. Pitch Segmentation Mask */}
            {showPitch && pitchPolygonPoints && (
              <g>
                {overlayMode === "segments" && pitchMaskPath && (
                  <path
                    d={pitchMaskPath}
                    fillRule="evenodd"
                    fill="rgba(2, 6, 23, 0.44)"
                  />
                )}
                <polygon
                  points={pitchPolygonPoints}
                  fill={
                    overlayMode === "segments"
                      ? "rgba(16, 185, 129, 0.16)"
                      : "rgba(16, 185, 129, 0.08)"
                  }
                  stroke="#34D399"
                  strokeWidth="0.45"
                  strokeDasharray="1.8 1"
                />
                {analysis.pitchSegmentation?.polygon?.map((pt, idx) => (
                  <circle
                    key={`pitch-v-${idx}`}
                    cx={clampCoord(pt.x, 0, 100)}
                    cy={clampCoord(pt.y, 0, 100)}
                    r="0.65"
                    fill="#34D399"
                    stroke="#064E3B"
                    strokeWidth="0.25"
                  />
                ))}
                {penaltyPolygonPoints && (
                  <polygon
                    points={penaltyPolygonPoints}
                    fill="rgba(56, 189, 248, 0.06)"
                    stroke="#6EE7B7"
                    strokeWidth="0.35"
                    strokeDasharray="1 0.8"
                  />
                )}
              </g>
            )}

            {/* 2. Multi-frame Ball Trajectory Baseline */}
            {showBall && ballTrajectory.length >= 2 && (
              <g>
                <polyline
                  points={ballTrajectory.map((b) => `${b.x},${b.y}`).join(" ")}
                  fill="none"
                  stroke="rgba(251, 191, 36, 0.85)"
                  strokeWidth="0.45"
                  strokeDasharray="1.1 0.9"
                />
                {ballTrajectory.slice(0, -1).map((pt) => (
                  <circle
                    key={`traj-${pt.frameIndex}`}
                    cx={pt.x}
                    cy={pt.y}
                    r="0.65"
                    fill="#FCD34D"
                    fillOpacity="0.7"
                  />
                ))}
              </g>
            )}

            {/* 2b. Homography-Projected Future Ball Trajectory & Intercept */}
            {showBall &&
              projectionMatrix &&
              projectionMatrix.ballTrajectory.waypoints.length >= 2 &&
              projectionMatrix.ballTrajectory.velocity.speedMps >= 0.8 && (
                <g>
                  <polyline
                    points={projectionMatrix.ballTrajectory.waypoints
                      .map((wp) => `${wp.screenX},${wp.screenY}`)
                      .join(" ")}
                    fill="none"
                    stroke="#38BDF8"
                    strokeWidth="0.55"
                    strokeDasharray="1.4 0.9"
                    strokeLinecap="round"
                  />
                  {projectionMatrix.ballTrajectory.waypoints
                    .filter((_, idx) => idx > 0 && idx % 2 === 0)
                    .map((wp) => (
                      <circle
                        key={`proj-wp-${wp.tSec}`}
                        cx={wp.screenX}
                        cy={wp.screenY}
                        r="0.55"
                        fill="#38BDF8"
                        stroke="#0F172A"
                        strokeWidth="0.2"
                      />
                    ))}
                  {projectionMatrix.ballTrajectory.intercept && (
                    <g>
                      <circle
                        cx={
                          projectionMatrix.ballTrajectory.intercept
                            .interceptScreenX
                        }
                        cy={
                          projectionMatrix.ballTrajectory.intercept
                            .interceptScreenY
                        }
                        r="1.9"
                        fill="none"
                        stroke={
                          projectionMatrix.ballTrajectory.intercept.team ===
                          "ours"
                            ? "#34D399"
                            : "#FB7185"
                        }
                        strokeWidth="0.45"
                        strokeDasharray="0.9 0.6"
                      />
                    </g>
                  )}
                </g>
              )}

            {/* 2c. Player Ground-Plane Velocity Vectors */}
            {showPlayers &&
              projectionMatrix &&
              projectionMatrix.rows.map((row) => {
                if (!row.velocity || row.velocity.speedMps < 1.2) return null;
                return (
                  <line
                    key={`vel-${row.playerId}`}
                    x1={row.groundX}
                    y1={row.groundY}
                    x2={row.projectedScreenPos.x}
                    y2={row.projectedScreenPos.y}
                    stroke={row.team === "ours" ? "#6EE7B7" : "#FDA4AF"}
                    strokeWidth="0.5"
                    strokeLinecap="round"
                    strokeDasharray="1 0.6"
                  />
                );
              })}

            {/* 3. Tactical Recommendation Vector */}
            {showVector && (
              <>
                <line
                  x1={fromX}
                  y1={fromY}
                  x2={toX}
                  y2={toY}
                  stroke="rgba(15, 23, 42, 0.72)"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
                <line
                  x1={fromX}
                  y1={fromY}
                  x2={toX}
                  y2={toY}
                  stroke={vectorColor}
                  strokeWidth="0.8"
                  strokeDasharray={
                    activeVectorAction === "THROUGH_PASS"
                      ? "2.2 1.4"
                      : undefined
                  }
                  strokeLinecap="round"
                  markerEnd="url(#dls-tactical-arrow)"
                />
                <circle
                  cx={toX}
                  cy={toY}
                  r="2.4"
                  fill="none"
                  stroke={vectorColor}
                  strokeWidth="0.5"
                  strokeDasharray="1.2 1"
                />
              </>
            )}

            {/* 4. Player Bounding Boxes */}
            {showPlayers &&
              analysis.players.map((player) => {
                const box = getSafeBbox(
                  player.bbox,
                  player.x,
                  player.y,
                  2.2,
                  5.8
                );
                const w = box.xMax - box.xMin;
                const h = box.yMax - box.yMin;
                const isOurs =
                  player.team === "ours" || player.team === "goalkeeper_ours";
                const isGk =
                  player.team === "goalkeeper_ours" ||
                  player.team === "goalkeeper_opponent";
                const isSelected =
                  hoveredPlayerId === player.id ||
                  selectedPlayerId === player.id;

                const strokeColor = isSelected
                  ? "#FCD34D"
                  : isGk
                    ? "#38BDF8"
                    : isOurs
                      ? "#10B981"
                      : "#F43F5E";
                const fillColor = isSelected
                  ? "rgba(252, 211, 77, 0.16)"
                  : isGk
                    ? "rgba(56, 189, 248, 0.12)"
                    : isOurs
                      ? "rgba(16, 185, 129, 0.11)"
                      : "rgba(244, 63, 94, 0.11)";

                const tick = Math.min(1.3, w * 0.28, h * 0.22);

                return (
                  <g key={`bbox-${player.id}`}>
                    <rect
                      x={box.xMin}
                      y={box.yMin}
                      width={w}
                      height={h}
                      fill={fillColor}
                      stroke={strokeColor}
                      strokeWidth={isSelected || player.isControlled ? "0.55" : "0.35"}
                    />
                    {/* Corner brackets for crisp computer-vision framing */}
                    <path
                      d={`M ${box.xMin} ${box.yMin + tick} V ${box.yMin} H ${
                        box.xMin + tick
                      } M ${box.xMax - tick} ${box.yMin} H ${box.xMax} V ${
                        box.yMin + tick
                      } M ${box.xMin} ${box.yMax - tick} V ${box.yMax} H ${
                        box.xMin + tick
                      } M ${box.xMax - tick} ${box.yMax} H ${box.xMax} V ${
                        box.yMax - tick
                      }`}
                      fill="none"
                      stroke={player.isControlled ? "#FCD34D" : "#FFFFFF"}
                      strokeWidth="0.45"
                    />
                  </g>
                );
              })}

            {/* 5. Ball Bounding Box */}
            {showBall && ballBbox && (
              <g>
                <rect
                  x={ballBbox.xMin}
                  y={ballBbox.yMin}
                  width={ballBbox.xMax - ballBbox.xMin}
                  height={ballBbox.yMax - ballBbox.yMin}
                  fill="rgba(251, 191, 36, 0.22)"
                  stroke="#FBBF24"
                  strokeWidth="0.55"
                />
                <circle
                  cx={clampCoord(analysis.ball.x)}
                  cy={clampCoord(analysis.ball.y)}
                  r="0.55"
                  fill="#FFFFFF"
                />
              </g>
            )}

            {/* 6. Selected / Inspected Player Relative Ball Distance Line */}
            {showBall && inspectedPlayer && (
              <g>
                <line
                  x1={clampCoord(analysis.ball.x)}
                  y1={clampCoord(analysis.ball.y)}
                  x2={clampCoord(inspectedPlayer.x)}
                  y2={clampCoord(inspectedPlayer.y)}
                  stroke="#FCD34D"
                  strokeWidth="0.45"
                  strokeDasharray="1.2 0.8"
                />
                <circle
                  cx={clampCoord(inspectedPlayer.x)}
                  cy={clampCoord(inspectedPlayer.y)}
                  r="0.7"
                  fill="#FCD34D"
                />
              </g>
            )}
          </svg>
        )}

        {/* Interactive Player Bounding Box Tags */}
        {imageSrc &&
          showPlayers &&
          analysis &&
          analysis.players.map((player) => {
            const box = getSafeBbox(player.bbox, player.x, player.y, 2.2, 5.8);
            const isOurs =
              player.team === "ours" || player.team === "goalkeeper_ours";
            const isSelected =
              hoveredPlayerId === player.id || selectedPlayerId === player.id;

            return (
              <button
                key={`hit-${player.id}`}
                type="button"
                onMouseEnter={() => setHoveredPlayerId(player.id)}
                onMouseLeave={() => setHoveredPlayerId(null)}
                onClick={() =>
                  onSelectPlayer?.(
                    selectedPlayerId === player.id ? null : player.id
                  )
                }
                style={{
                  left: `${box.xMin}%`,
                  top: `${box.yMin}%`,
                  width: `${box.xMax - box.xMin}%`,
                  height: `${box.yMax - box.yMin}%`,
                }}
                aria-label={`${player.trackId} ${player.label} (${player.role})`}
                className="absolute cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                <span
                  className={`absolute -top-4 left-0 px-1 py-[1px] rounded text-[9px] sm:text-[10px] font-semibold whitespace-nowrap leading-none shadow-xs tabular-nums ${
                    isSelected
                      ? "bg-amber-300 text-slate-950"
                      : isOurs
                        ? "bg-emerald-700/90 text-white"
                        : "bg-rose-700/90 text-white"
                  }`}
                >
                  {overlayMode === "segments"
                    ? `${player.trackId} ${player.confidence}%`
                    : `${player.role} ${player.isControlled ? "★" : ""}`}
                </span>
              </button>
            );
          })}

        {/* Ball Label Tag */}
        {imageSrc && showBall && analysis && ballBbox && (
          <div
            style={{
              left: `${ballBbox.xMin}%`,
              top: `${Math.max(1, ballBbox.yMin)}%`,
            }}
            className="absolute -translate-y-full pointer-events-none pb-0.5"
          >
            <span className="px-1 py-[1px] rounded bg-amber-400 text-[9px] font-bold text-slate-950 whitespace-nowrap leading-none shadow-xs tabular-nums">
              BALL {analysis.ball.confidence ?? 92}%
            </span>
          </div>
        )}

        {/* Active Player BBox & Homography Projection Readout Bar */}
        {imageSrc && isValid && analysis && inspectedPlayer && (
          <div className="absolute bottom-2.5 left-2.5 right-2.5 sm:right-auto bg-slate-950/88 text-white px-3 py-1.5 rounded-lg text-[11px] flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pointer-events-none tabular-nums">
            <span className="font-semibold text-emerald-300">
              {inspectedPlayer.trackId}
            </span>
            <span>{inspectedPlayer.label}</span>
            <span className="text-slate-400">·</span>
            <span className="text-amber-300 font-semibold">
              Ball Dist{" "}
              {inspectedRow
                ? `${inspectedRow.ballDistanceMeters.toFixed(1)}m (${inspectedRow.ballDistance.toFixed(1)}u)`
                : `${aspectDistance(
                    analysis.ball.x,
                    analysis.ball.y,
                    inspectedPlayer.x,
                    inspectedPlayer.y
                  ).toFixed(1)} u`}
            </span>
            {inspectedRow && (
              <>
                <span className="text-slate-400">·</span>
                <span className="text-sky-300">
                  Pitch ({inspectedRow.pitchXM.toFixed(1)}m,{" "}
                  {inspectedRow.pitchYM.toFixed(1)}m)
                </span>
              </>
            )}
            {inspectedRow?.velocity && (
              <>
                <span className="text-slate-400">·</span>
                <span>{inspectedRow.velocity.speedMps.toFixed(1)} m/s</span>
              </>
            )}
            <span className="text-slate-400">·</span>
            <span className="capitalize">{inspectedPlayer.markingStatus}</span>
          </div>
        )}

        {/* Virtual DLS Touch HUD & Live Automated Clicker Cursors */}
        {imageSrc &&
          (isValid || gesturePlan?.actionType === "MENU_NAV") &&
          (showTouchHud ||
            liveTouchCursors.length > 0 ||
            Boolean(gestureReactionState?.active) ||
            gesturePlan?.actionType === "MENU_NAV") &&
          (() => {
            const activeHud = gesturePlan?.hudLayout ?? DEFAULT_HUD_LAYOUT;
            const activeResolution =
              gesturePlan?.resolution ?? SCREEN_RESOLUTIONS["2400x1080"];
            const aspectRatio =
              activeResolution.width / Math.max(1, activeResolution.height);
            const activeRadii =
              gesturePlan?.joystickVector?.radiiPct ??
              (() => {
                const r = getAspectCorrectedJoystickRadii(
                  activeResolution,
                  activeHud
                );
                return { rx: r.rxPct, ry: r.ryPct, radiusPx: r.radiusPx };
              })();
            const dzRx = Number(
              ((activeRadii.rx * activeHud.deadzonePct) / 100).toFixed(2)
            );
            const dzRy = Number(
              ((activeRadii.ry * activeHud.deadzonePct) / 100).toFixed(2)
            );
            const joyTarget = gesturePlan?.joystickVector?.joystickTargetPct;
            const isMenuMode = gesturePlan?.actionType === "MENU_NAV";

            return (
              <div className="absolute inset-0 pointer-events-none">
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="w-full h-full"
                  aria-hidden="true"
                >
                  {!isMenuMode && (
                    <>
                      {/* Calibrated Left Virtual Joystick Outer Boundary */}
                      <ellipse
                        cx={activeHud.joystickCenter.x}
                        cy={activeHud.joystickCenter.y}
                        rx={activeRadii.rx}
                        ry={activeRadii.ry}
                        fill="rgba(15, 23, 42, 0.28)"
                        stroke="rgba(255, 255, 255, 0.58)"
                        strokeWidth="0.38"
                      />
                      {/* Deadzone Inner Ring */}
                      <ellipse
                        cx={activeHud.joystickCenter.x}
                        cy={activeHud.joystickCenter.y}
                        rx={dzRx}
                        ry={dzRy}
                        fill="rgba(255, 255, 255, 0.08)"
                        stroke="rgba(255, 255, 255, 0.42)"
                        strokeWidth="0.24"
                        strokeDasharray="0.8 0.6"
                      />
                      {/* Joystick Center Anchor */}
                      <circle
                        cx={activeHud.joystickCenter.x}
                        cy={activeHud.joystickCenter.y}
                        r="0.9"
                        fill="rgba(255, 255, 255, 0.72)"
                      />

                      {/* Intended Pitch-Mapped Input Vector Axis */}
                      {joyTarget && (
                        <line
                          x1={activeHud.joystickCenter.x}
                          y1={activeHud.joystickCenter.y}
                          x2={joyTarget.x}
                          y2={joyTarget.y}
                          stroke="rgba(16, 185, 129, 0.8)"
                          strokeWidth="0.45"
                          strokeLinecap="round"
                        />
                      )}

                      {/* Action Button Inner 58% Anti-Misclick Safe Zones */}
                      {[
                        activeHud.buttonC,
                        activeHud.buttonB,
                        activeHud.buttonA,
                        activeHud.sprintPoint,
                      ].map((btn, idx) => {
                        const safeRx = Math.max(0.8, btn.radiusPct * 0.58);
                        const safeRy = Math.max(1.1, safeRx * aspectRatio);
                        return (
                          <g key={`safe-zone-${idx}`}>
                            <ellipse
                              cx={btn.x}
                              cy={btn.y}
                              rx={btn.radiusPct}
                              ry={btn.radiusPct * aspectRatio}
                              fill="rgba(15, 23, 42, 0.14)"
                              stroke="rgba(255, 255, 255, 0.35)"
                              strokeWidth="0.22"
                            />
                            <ellipse
                              cx={btn.x}
                              cy={btn.y}
                              rx={safeRx}
                              ry={safeRy}
                              fill="rgba(16, 185, 129, 0.14)"
                              stroke="#34D399"
                              strokeWidth="0.28"
                              strokeDasharray="0.7 0.5"
                            />
                          </g>
                        );
                      })}
                    </>
                  )}

                  {/* Menu Navigation Safe-Zone Targets */}
                  {isMenuMode &&
                    ALL_MENU_NAV_TARGETS.map((mTarget) => {
                      const anchor = activeHud.menuAnchors[mTarget.id];
                      const isActive = gesturePlan?.menuTargetId === mTarget.id;
                      const safeRx = Math.max(0.8, anchor.radiusPct * 0.56);
                      const safeRy = Math.max(1.1, safeRx * aspectRatio);
                      return (
                        <g key={`menu-zone-${mTarget.id}`}>
                          <ellipse
                            cx={anchor.x}
                            cy={anchor.y}
                            rx={anchor.radiusPct}
                            ry={anchor.radiusPct * aspectRatio}
                            fill={
                              isActive
                                ? "rgba(16, 185, 129, 0.18)"
                                : "rgba(15, 23, 42, 0.18)"
                            }
                            stroke={
                              isActive
                                ? "#34D399"
                                : "rgba(255, 255, 255, 0.35)"
                            }
                            strokeWidth={isActive ? "0.45" : "0.22"}
                          />
                          {isActive && (
                            <ellipse
                              cx={anchor.x}
                              cy={anchor.y}
                              rx={safeRx}
                              ry={safeRy}
                              fill="rgba(251, 191, 36, 0.22)"
                              stroke="#FBBF24"
                              strokeWidth="0.35"
                              strokeDasharray="0.7 0.5"
                            />
                          )}
                        </g>
                      );
                    })}

                  {/* Planned Gesture Swipe Paths (Cubic Bezier, Quadratic Bezier, or Linear) */}
                  {gesturePlan?.steps
                    .filter((s) => s.eventKind === "swipe")
                    .map((s) =>
                      s.normControl1 && s.normControl2 ? (
                        <g key={`gpath-${s.id}`}>
                          <path
                            d={`M ${s.normStart.x} ${s.normStart.y} C ${s.normControl1.x} ${s.normControl1.y}, ${s.normControl2.x} ${s.normControl2.y}, ${s.normEnd.x} ${s.normEnd.y}`}
                            fill="none"
                            stroke="#38BDF8"
                            strokeWidth="0.72"
                            strokeDasharray="1.4 0.8"
                            strokeLinecap="round"
                          />
                          {s.curveWaypoints?.slice(1, -1).map((wp, wIdx) => (
                            <circle
                              key={`wp-${s.id}-${wIdx}`}
                              cx={wp.x}
                              cy={wp.y}
                              r="0.46"
                              fill="#BAE6FD"
                            />
                          ))}
                          <circle
                            cx={s.normEnd.x}
                            cy={s.normEnd.y}
                            r="0.85"
                            fill="#38BDF8"
                          />
                        </g>
                      ) : s.normControl ? (
                        <g key={`gpath-${s.id}`}>
                          <path
                            d={`M ${s.normStart.x} ${s.normStart.y} Q ${s.normControl.x} ${s.normControl.y} ${s.normEnd.x} ${s.normEnd.y}`}
                            fill="none"
                            stroke="#38BDF8"
                            strokeWidth="0.7"
                            strokeDasharray="1.4 0.8"
                            strokeLinecap="round"
                          />
                          {s.curveWaypoints?.slice(1, -1).map((wp, wIdx) => (
                            <circle
                              key={`wp-${s.id}-${wIdx}`}
                              cx={wp.x}
                              cy={wp.y}
                              r="0.48"
                              fill="#BAE6FD"
                            />
                          ))}
                          <circle
                            cx={s.normEnd.x}
                            cy={s.normEnd.y}
                            r="0.85"
                            fill="#38BDF8"
                          />
                        </g>
                      ) : (
                        <line
                          key={`gpath-${s.id}`}
                          x1={s.normStart.x}
                          y1={s.normStart.y}
                          x2={s.normEnd.x}
                          y2={s.normEnd.y}
                          stroke="#38BDF8"
                          strokeWidth="0.65"
                          strokeDasharray="1.4 0.9"
                        />
                      )
                    )}

                  {/* Jittered Tap / Hold Landing Markers */}
                  {gesturePlan?.humanizationApplied &&
                    gesturePlan.steps
                      .filter((s) => s.eventKind !== "swipe")
                      .map((s) => (
                        <circle
                          key={`jtap-${s.id}`}
                          cx={s.normStart.x}
                          cy={s.normStart.y}
                          r="0.75"
                          fill="#FBBF24"
                          stroke="#0F172A"
                          strokeWidth="0.25"
                        />
                      ))}
                </svg>

                {gestureReactionState?.active && (
                  <div className="absolute top-3 left-3 bg-slate-950/88 border border-amber-400/50 text-amber-200 px-3 py-1.5 rounded-lg text-[11px] font-medium tabular-nums shadow-sm">
                    Human Reaction Wait · {gestureReactionState.remainingMs} /{" "}
                    {gestureReactionState.totalMs} ms
                  </div>
                )}

                {/* Virtual Action Buttons C, B, A & Sprint */}
                {!isMenuMode &&
                  [
                    {
                      key: "C",
                      x: activeHud.buttonC.x,
                      y: activeHud.buttonC.y,
                    },
                    {
                      key: "B",
                      x: activeHud.buttonB.x,
                      y: activeHud.buttonB.y,
                    },
                    {
                      key: "A",
                      x: activeHud.buttonA.x,
                      y: activeHud.buttonA.y,
                    },
                    {
                      key: "S",
                      x: activeHud.sprintPoint.x,
                      y: activeHud.sprintPoint.y,
                    },
                  ].map((btn) => {
                    const isPressed = liveTouchCursors.some(
                      (c) => Math.hypot(c.x - btn.x, c.y - btn.y) < 4
                    );
                    return (
                      <div
                        key={btn.key}
                        style={{ left: `${btn.x}%`, top: `${btn.y}%` }}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 ${
                          btn.key === "S"
                            ? "w-7 h-7 sm:w-8 sm:h-8 text-[11px]"
                            : "w-8 h-8 sm:w-9 sm:h-9 text-xs"
                        } rounded-full border flex items-center justify-center font-bold transition-transform ${
                          isPressed
                            ? "bg-amber-400 text-slate-950 border-white scale-110 shadow-lg"
                            : "bg-slate-950/45 text-white/90 border-white/55"
                        }`}
                      >
                        {btn.key}
                      </div>
                    );
                  })}

                {/* Menu Navigation Anchor Labels */}
                {isMenuMode &&
                  ALL_MENU_NAV_TARGETS.map((mTarget) => {
                    const anchor = activeHud.menuAnchors[mTarget.id];
                    const isActive = gesturePlan?.menuTargetId === mTarget.id;
                    return (
                      <div
                        key={`menu-lbl-${mTarget.id}`}
                        style={{ left: `${anchor.x}%`, top: `${anchor.y}%` }}
                        className={`absolute -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 rounded text-[10px] font-semibold whitespace-nowrap border shadow-xs ${
                          isActive
                            ? "bg-emerald-700 text-white border-emerald-300"
                            : "bg-slate-950/70 text-slate-200 border-white/30"
                        }`}
                      >
                        {mTarget.shortLabel}
                      </div>
                    );
                  })}

              {/* Live Animated Touch Cursors */}
              {liveTouchCursors.map((cursor) => (
                <div
                  key={`cursor-${cursor.pointerId}`}
                  style={{ left: `${cursor.x}%`, top: `${cursor.y}%` }}
                  className="absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center"
                >
                  <div className="relative w-7 h-7 rounded-full border-2 border-amber-300 bg-amber-400/30 flex items-center justify-center shadow-md">
                    <div className="w-2.5 h-2.5 rounded-full bg-white" />
                  </div>
                  <span className="mt-0.5 px-1.5 py-[1px] rounded bg-slate-950/90 text-[9px] font-semibold text-amber-300 whitespace-nowrap tabular-nums">
                    {cursor.label} · {Math.round(cursor.progress * 100)}%
                  </span>
                </div>
              ))}
              </div>
            );
          })()}

        {/* Analyzing Overlay */}
        {isAnalyzing && (
          <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-[2px] flex flex-col items-center justify-center gap-3 p-4 text-center">
            <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">
                {analyzingProgressLabel ||
                  "Segmenting Pitch, Ball & Player Boxes..."}
              </p>
              <p className="text-xs text-slate-300 font-bengali">
                পিচ, বল এবং প্রতিটি খেলোয়াড়ের বাউন্ডিং বক্স শনাক্ত করা হচ্ছে
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Multi-Frame Filmstrip & Visual Baseline Bar */}
      {frames.length > 0 && (
        <div className="px-4 py-3 bg-white border-t border-slate-100 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 tabular-nums">
              <Film className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>
                Frame Sequence ({frames.length}{" "}
                {frames.length === 1 ? "frame" : "frames"})
              </span>
              {baselineSummary && baselineSummary.segmentedFrames > 0 && (
                <span className="font-normal text-slate-500">
                  · {baselineSummary.segmentedFrames}/
                  {baselineSummary.totalFrames} segmented
                </span>
              )}
            </div>

            <div className="flex items-center gap-2">
              {frames.length > 1 && onTogglePlaySequence && (
                <button
                  type="button"
                  onClick={onTogglePlaySequence}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isPlayingSequence ? (
                    <>
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      <span>Play Frames</span>
                    </>
                  )}
                </button>
              )}

              {onAddFrames && (
                <button
                  type="button"
                  onClick={onAddFrames}
                  className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Frames</span>
                </button>
              )}
            </div>
          </div>

          {/* Filmstrip Thumbnails */}
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {frames.map((frame, idx) => {
              const isActive = idx === activeFrameIndex;
              return (
                <button
                  key={frame.id}
                  type="button"
                  onClick={() => onSelectFrame?.(idx)}
                  className={`relative shrink-0 w-24 rounded-lg overflow-hidden border text-left transition-colors cursor-pointer ${
                    isActive
                      ? "border-emerald-700 ring-2 ring-emerald-600/30"
                      : "border-slate-200 hover:border-slate-300"
                  }`}
                >
                  <div className="aspect-video bg-slate-900 relative">
                    <img
                      src={frame.thumbnailDataUrl}
                      alt={frame.timestampLabel}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    {frame.status === "analyzing" && (
                      <div className="absolute inset-0 bg-slate-950/60 flex items-center justify-center">
                        <Loader2 className="w-3.5 h-3.5 text-emerald-400 animate-spin" />
                      </div>
                    )}
                  </div>
                  <div className="px-1.5 py-1 bg-slate-50 flex items-center justify-between gap-1 text-[10px] text-slate-700 tabular-nums">
                    <span className="font-semibold truncate">
                      F{idx + 1} · {frame.timestampLabel}
                    </span>
                    {frame.status === "done" && (
                      <CheckCircle2 className="w-3 h-3 text-emerald-700 shrink-0" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Visual Baseline Summary Strip */}
          {baselineSummary && baselineSummary.segmentedFrames > 0 && (
            <div className="pt-2.5 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
              <div>
                <div className="text-slate-500">Pitch Coverage</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {baselineSummary.avgPitchCoverage}% avg mask
                </div>
              </div>
              <div>
                <div className="text-slate-500">Players Segmented</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {baselineSummary.avgPlayersDetected} / frame
                </div>
              </div>
              <div>
                <div className="text-slate-500">Ball Lock Rate</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {baselineSummary.ballDetectionRate}% across baseline
                </div>
              </div>
              <div>
                <div className="text-slate-500">Tracked Player IDs</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {baselineSummary.uniqueTrackCount} unique tracks
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bottom Legend Strip */}
      {isValid && analysis && (
        <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs border border-emerald-500 bg-emerald-500/20 inline-block" />
              Pitch Mask ({analysis.pitchSegmentation?.coveragePercent ?? 68}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs border border-emerald-600 bg-emerald-600/20 inline-block" />
              Ours ({analysis.ourTeamColor})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs border border-rose-600 bg-rose-600/20 inline-block" />
              Opponent ({analysis.opponentTeamColor})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-xs border border-amber-400 bg-amber-400/25 inline-block" />
              Ball Box
            </span>
          </div>
          <span className="inline-flex items-center gap-1 text-slate-500 tabular-nums">
            <Scan className="w-3.5 h-3.5" />
            {analysis.players.length} boxes ·{" "}
            <Layers className="w-3.5 h-3.5 ml-0.5" />
            {projectionMatrix?.homography.method === "perspective_dlt"
              ? "3×3 DLT Homography"
              : analysis.pitchSegmentation?.cameraAngle?.replace("_", " ") ||
                "trapezoid"}
            {projectionMatrix &&
              projectionMatrix.ballTrajectory.velocity.speedMps >= 0.8 && (
                <>
                  {" · "}Ball{" "}
                  {projectionMatrix.ballTrajectory.velocity.speedMps.toFixed(1)}{" "}
                  m/s
                </>
              )}
          </span>
        </div>
      )}
    </div>
  );
}
