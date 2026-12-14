import { useMemo } from "react";
import type { DlsAnalysisResult, FrameEntry, TacticalAction } from "../types/dls";
import { buildGameStateMatrix } from "../utils/gameStateMatrix";
import {
  PITCH_LENGTH_M,
  PITCH_WIDTH_M,
  projectScreenToPitch,
} from "../utils/pitchProjection";

interface MiniPitchRadarProps {
  analysis: DlsAnalysisResult;
  previousAnalysis?: DlsAnalysisResult | null;
  frames?: FrameEntry[];
  activeFrameIndex?: number;
  selectedPlayerId?: string | null;
  onSelectPlayer?: (playerId: string | null) => void;
}

const VECTOR_COLORS: Record<TacticalAction, string> = {
  PASS: "#34D399",
  THROUGH_PASS: "#38BDF8",
  SHOOT: "#FBBF24",
  DRIBBLE: "#C084FC",
  DEFEND: "#FB7185",
};

function toRadarX(nx: number): number {
  if (!Number.isFinite(nx)) return 50;
  return Math.max(4, Math.min(96, 4 + nx * 92));
}

function toRadarY(ny: number): number {
  if (!Number.isFinite(ny)) return 32;
  return Math.max(4, Math.min(60, 4 + ny * 56));
}

export default function MiniPitchRadar({
  analysis,
  previousAnalysis = null,
  frames = [],
  activeFrameIndex = 0,
  selectedPlayerId = null,
  onSelectPlayer,
}: MiniPitchRadarProps) {
  const vectorColor = VECTOR_COLORS[analysis.recommendation.action] || "#34D399";

  const matrix = useMemo(
    () =>
      buildGameStateMatrix(
        analysis,
        previousAnalysis,
        frames,
        activeFrameIndex
      ),
    [analysis, previousAnalysis, frames, activeFrameIndex]
  );

  const actionFromPitch = useMemo(
    () =>
      projectScreenToPitch(
        matrix.homography,
        analysis.recommendation.targetCoordinates.fromX,
        analysis.recommendation.targetCoordinates.fromY
      ),
    [matrix.homography, analysis]
  );

  const actionToPitch = useMemo(
    () =>
      projectScreenToPitch(
        matrix.homography,
        analysis.recommendation.targetCoordinates.toX,
        analysis.recommendation.targetCoordinates.toY
      ),
    [matrix.homography, analysis]
  );

  const ballRx = toRadarX(matrix.ball.pitchNx);
  const ballRy = toRadarY(matrix.ball.pitchNy);

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            2D Unwarped Pitch Map & Trajectory
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            {analysis.ball.pitchZone} · {matrix.teamSummary.oursCount} ours /{" "}
            {matrix.teamSummary.opponentCount} opp ·{" "}
            {matrix.homography.method === "perspective_dlt"
              ? "3×3 DLT Homography"
              : "Trapezoid Projection"}
          </p>
        </div>
        <span className="text-xs font-medium text-slate-600 tabular-nums">
          Ball ({matrix.ball.pitchXM.toFixed(1)}m,{" "}
          {matrix.ball.pitchYM.toFixed(1)}m)
          {matrix.ballTrajectory.velocity.speedMps >= 0.8
            ? ` · ${matrix.ballTrajectory.velocity.speedMps.toFixed(1)} m/s`
            : ""}
        </span>
      </div>

      {/* 2D Unwarped Pitch Radar SVG */}
      <div className="relative w-full aspect-[16/10] rounded-xl overflow-hidden bg-[#0E291E] border border-emerald-900/40">
        <svg
          viewBox="0 0 100 64"
          className="w-full h-full block"
          role="img"
          aria-label="2D unwarped tactical pitch radar showing homography-projected player and ball positions"
        >
          {/* Pitch Stripes */}
          <rect x="0" y="0" width="100" height="64" fill="#0E291E" />
          <rect x="10" y="0" width="10" height="64" fill="#113124" />
          <rect x="30" y="0" width="10" height="64" fill="#113124" />
          <rect x="50" y="0" width="10" height="64" fill="#113124" />
          <rect x="70" y="0" width="10" height="64" fill="#113124" />
          <rect x="90" y="0" width="10" height="64" fill="#113124" />

          {/* Pitch Markings */}
          <rect
            x="4"
            y="4"
            width="92"
            height="56"
            fill="none"
            stroke="rgba(255,255,255,0.28)"
            strokeWidth="0.45"
          />
          <line
            x1="50"
            y1="4"
            x2="50"
            y2="60"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />
          <circle
            cx="50"
            cy="32"
            r="8"
            fill="none"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />
          <circle cx="50" cy="32" r="0.7" fill="rgba(255,255,255,0.4)" />

          {/* Left Penalty Box */}
          <rect
            x="4"
            y="16"
            width="14"
            height="32"
            fill="none"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />
          <rect
            x="4"
            y="24"
            width="5"
            height="16"
            fill="none"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />

          {/* Right Penalty Box */}
          <rect
            x="82"
            y="16"
            width="14"
            height="32"
            fill="none"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />
          <rect
            x="91"
            y="24"
            width="5"
            height="16"
            fill="none"
            stroke="rgba(255,255,255,0.25)"
            strokeWidth="0.4"
          />

          <defs>
            <marker
              id="radar-arrow"
              viewBox="0 0 10 10"
              refX="7"
              refY="5"
              markerWidth="3.8"
              markerHeight="3.8"
              orient="auto-start-reverse"
            >
              <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill={vectorColor} />
            </marker>
          </defs>

          {/* Projected Ball Trajectory Curve (Turf-Drag Physics) */}
          {matrix.ballTrajectory.waypoints.length >= 2 &&
            matrix.ballTrajectory.velocity.speedMps >= 0.8 && (
              <g>
                <polyline
                  points={matrix.ballTrajectory.waypoints
                    .map((wp) => `${toRadarX(wp.pitchNx)},${toRadarY(wp.pitchNy)}`)
                    .join(" ")}
                  fill="none"
                  stroke="#38BDF8"
                  strokeWidth="0.65"
                  strokeDasharray="1.5 1"
                />
                {matrix.ballTrajectory.intercept && (
                  <circle
                    cx={toRadarX(
                      matrix.ballTrajectory.intercept.interceptPitchXM /
                        PITCH_LENGTH_M
                    )}
                    cy={toRadarY(
                      matrix.ballTrajectory.intercept.interceptPitchYM /
                        PITCH_WIDTH_M
                    )}
                    r="2.5"
                    fill="none"
                    stroke={
                      matrix.ballTrajectory.intercept.team === "ours"
                        ? "#34D399"
                        : "#FB7185"
                    }
                    strokeWidth="0.5"
                    strokeDasharray="1 0.8"
                  />
                )}
              </g>
            )}

          {/* Tactical Action Vector (Unwarped) */}
          <line
            x1={toRadarX(actionFromPitch.pitchNx)}
            y1={toRadarY(actionFromPitch.pitchNy)}
            x2={toRadarX(actionToPitch.pitchNx)}
            y2={toRadarY(actionToPitch.pitchNy)}
            stroke={vectorColor}
            strokeWidth="0.9"
            strokeDasharray={
              analysis.recommendation.action === "THROUGH_PASS" ? "2 1.2" : undefined
            }
            markerEnd="url(#radar-arrow)"
          />

          {/* Player Velocity Vectors (+0.45s lookahead) */}
          {matrix.rows.map((row) => {
            if (!row.velocity || row.velocity.speedMps < 1.2) return null;
            const px = toRadarX(row.pitchNx);
            const py = toRadarY(row.pitchNy);
            const projX = toRadarX(row.projectedPosM.x / PITCH_LENGTH_M);
            const projY = toRadarY(row.projectedPosM.y / PITCH_WIDTH_M);
            return (
              <line
                key={`rvel-${row.playerId}`}
                x1={px}
                y1={py}
                x2={projX}
                y2={projY}
                stroke={row.team === "ours" ? "#6EE7B7" : "#FDA4AF"}
                strokeWidth="0.55"
                strokeLinecap="round"
              />
            );
          })}

          {/* Players (Homography-Unwarped Ground Coordinates) */}
          {matrix.rows.map((row) => {
            const isOurs = row.team === "ours";
            const isSelected = selectedPlayerId === row.playerId;
            const cx = toRadarX(row.pitchNx);
            const cy = toRadarY(row.pitchNy);
            return (
              <g key={row.playerId}>
                <circle
                  cx={cx}
                  cy={cy}
                  r={isSelected ? "3.1" : row.isControlled ? "2.6" : "2.1"}
                  fill={isOurs ? "#10B981" : "#EF4444"}
                  stroke={isSelected || row.isControlled ? "#FCD34D" : "#FFFFFF"}
                  strokeWidth={isSelected || row.isControlled ? "0.75" : "0.45"}
                />
                <text
                  x={cx}
                  y={cy - 3.2}
                  textAnchor="middle"
                  fill="#F8FAFC"
                  fontSize="2.5"
                  fontWeight="600"
                >
                  {row.role}
                </text>
              </g>
            );
          })}

          {/* Selected Player Relative Metric Distance Line */}
          {selectedPlayerId &&
            (() => {
              const target = matrix.rows.find(
                (r) => r.playerId === selectedPlayerId
              );
              if (!target) return null;
              return (
                <line
                  x1={ballRx}
                  y1={ballRy}
                  x2={toRadarX(target.pitchNx)}
                  y2={toRadarY(target.pitchNy)}
                  stroke="#FCD34D"
                  strokeWidth="0.65"
                  strokeDasharray="1.4 1"
                />
              );
            })()}

          {/* Football */}
          <circle
            cx={ballRx}
            cy={ballRy}
            r="1.5"
            fill="#FBBF24"
            stroke="#0F172A"
            strokeWidth="0.45"
          />
        </svg>
      </div>

      {/* Intercept Prediction Telemetry Line */}
      {matrix.ballTrajectory.intercept && (
        <div className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span>
            First Intercept:{" "}
            <strong className="text-slate-900">
              {matrix.ballTrajectory.intercept.trackId}
            </strong>{" "}
            ({matrix.ballTrajectory.intercept.team === "ours" ? "Ours" : "Opp"}) at{" "}
            <span className="font-mono">
              t={matrix.ballTrajectory.intercept.timeToInterceptSec}s
            </span>
          </span>
          <span
            className={
              matrix.ballTrajectory.intercept.advantageMarginSec >= 0
                ? "text-emerald-700 font-semibold"
                : "text-rose-700 font-semibold"
            }
          >
            {matrix.ballTrajectory.intercept.advantageMarginSec >= 0
              ? `+${matrix.ballTrajectory.intercept.advantageMarginSec}s our edge`
              : `${matrix.ballTrajectory.intercept.advantageMarginSec}s opp edge`}
          </span>
        </div>
      )}

      {/* Detected Player Roster Table */}
      <div className="divide-y divide-slate-100 border-t border-slate-100">
        {matrix.rows.map((row) => {
          const isOurs = row.team === "ours";
          const isSelected = selectedPlayerId === row.playerId;
          return (
            <button
              key={row.playerId}
              type="button"
              onClick={() =>
                onSelectPlayer?.(isSelected ? null : row.playerId)
              }
              className={`w-full py-2.5 px-2 -mx-2 rounded-lg flex items-center justify-between gap-3 text-sm text-left transition-colors cursor-pointer ${
                isSelected ? "bg-amber-50" : "hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-xs shrink-0 ${
                    isOurs ? "bg-emerald-600" : "bg-rose-600"
                  }`}
                />
                <span className="font-semibold text-slate-900 text-xs tabular-nums shrink-0">
                  {row.trackId}
                </span>
                <span className="font-medium text-slate-800 truncate">
                  {row.label}
                </span>
                <span className="text-xs text-slate-500 whitespace-nowrap">
                  {row.role}
                  {row.hasBall ? " · Ball" : ""}
                  {row.isControlled ? " · Active" : ""}
                </span>
              </div>

              <div className="flex items-center gap-2.5 text-xs text-slate-500 tabular-nums shrink-0">
                <span className="text-slate-700 font-medium">
                  {row.ballDistanceMeters.toFixed(1)}m
                </span>
                <span>
                  ({row.pitchXM.toFixed(0)}, {row.pitchYM.toFixed(0)})m
                </span>
                {row.velocity && (
                  <span className="text-sky-700 font-mono">
                    {row.velocity.speedMps.toFixed(1)}m/s
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
