import { useMemo, useState } from "react";
import { Check, Copy, Download, Table2 } from "lucide-react";
import type {
  DlsAnalysisResult,
  FrameEntry,
} from "../types/dls";
import {
  buildGameStateMatrix,
  buildMultiFrameTimeline,
  gameStateMatrixToCsv,
  type GameStateMatrixRow,
} from "../utils/gameStateMatrix";

type TeamFilter = "all" | "ours" | "opponent";
type SortField = "ballDistance" | "nearestOpponentDist" | "trackId";

interface GameStateMatrixPanelProps {
  analysis: DlsAnalysisResult;
  previousAnalysis?: DlsAnalysisResult | null;
  frames?: FrameEntry[];
  activeFrameIndex?: number;
  onSelectFrame?: (index: number) => void;
  selectedPlayerId?: string | null;
  onSelectPlayer?: (playerId: string | null) => void;
}

const STATE_TEXT_COLOR: Record<string, string> = {
  "Ball Carrier": "text-amber-700 font-semibold",
  "Open Lane": "text-emerald-700 font-semibold",
  "Contested Lane": "text-sky-700 font-medium",
  Marked: "text-slate-500",
  "Immediate Press": "text-rose-700 font-semibold",
  Closing: "text-rose-600 font-medium",
  Recovering: "text-slate-500",
};

export default function GameStateMatrixPanel({
  analysis,
  previousAnalysis = null,
  frames = [],
  activeFrameIndex = 0,
  onSelectFrame,
  selectedPlayerId = null,
  onSelectPlayer,
}: GameStateMatrixPanelProps) {
  const [teamFilter, setTeamFilter] = useState<TeamFilter>("all");
  const [sortField, setSortField] = useState<SortField>("ballDistance");
  const [copiedJson, setCopiedJson] = useState(false);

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

  const timeline = useMemo(() => buildMultiFrameTimeline(frames), [frames]);

  const filteredRows = useMemo(() => {
    const base =
      teamFilter === "all"
        ? matrix.rows
        : matrix.rows.filter((r) => r.team === teamFilter);

    return [...base].sort((a, b) => {
      if (sortField === "ballDistance") {
        return a.ballDistance - b.ballDistance;
      }
      if (sortField === "nearestOpponentDist") {
        return b.nearestOpponentDist - a.nearestOpponentDist;
      }
      return a.trackId.localeCompare(b.trackId);
    });
  }, [matrix.rows, teamFilter, sortField]);

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(matrix, null, 2));
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleExportCsv = () => {
    const csv = gameStateMatrixToCsv(matrix);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `dls_game_state_matrix_f${activeFrameIndex + 1}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <section
      aria-label="Structured game state matrix"
      className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
    >
      {/* Header & Controls */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Table2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">
              Structured Game State Matrix
            </h2>
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            Player coordinates, pitch-normalized vectors, and relative ball distances for decision making · {matrix.rows.length} entities
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Team Filter */}
          <div
            role="tablist"
            aria-label="Filter matrix by team"
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl"
          >
            {(
              [
                { id: "all", label: `All (${matrix.rows.length})` },
                { id: "ours", label: `Ours (${matrix.teamSummary.oursCount})` },
                {
                  id: "opponent",
                  label: `Opp (${matrix.teamSummary.opponentCount})`,
                },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={teamFilter === tab.id}
                onClick={() => setTeamFilter(tab.id)}
                className={`min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  teamFilter === tab.id
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Sort Selector */}
          <select
            aria-label="Sort game state matrix"
            value={sortField}
            onChange={(e) => setSortField(e.target.value as SortField)}
            className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            <option value="ballDistance">Sort: Ball Distance</option>
            <option value="nearestOpponentDist">Sort: Opp Clearance</option>
            <option value="trackId">Sort: Track ID</option>
          </select>

          <button
            type="button"
            onClick={() => void handleCopyJson()}
            className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedJson ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                <span>Copied JSON</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy JSON</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* Decision Matrix KPI Summary Strip */}
      <div className="px-4 sm:px-5 py-3.5 bg-slate-50/70 border-b border-slate-100 grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
        <div>
          <div className="text-xs text-slate-500">Ball Pitch Coords & Speed</div>
          <div className="text-sm font-semibold text-slate-900 mt-0.5">
            ({matrix.ball.pitchXM.toFixed(1)}m, {matrix.ball.pitchYM.toFixed(1)}m) ·{" "}
            {matrix.ballTrajectory.velocity.speedMps.toFixed(1)} m/s
          </div>
          <div className="text-xs text-slate-500 capitalize">
            Carrier: {matrix.ball.carrier} · {matrix.homography.method === "perspective_dlt" ? "3×3 DLT" : "Trapezoid"} ({matrix.ballTrajectory.source === "multi_frame_kinematics" ? "kinematics" : "preview"})
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-500">Closest Opponent & Intercept</div>
          <div className="text-sm font-semibold text-slate-900 mt-0.5">
            {matrix.ball.nearestOppDistMeters.toFixed(1)}m ({matrix.ball.nearestOppDist}u)
            {matrix.ballTrajectory.intercept
              ? ` · ${matrix.ballTrajectory.intercept.trackId} @ ${matrix.ballTrajectory.intercept.timeToInterceptSec}s`
              : ""}
          </div>
          <div className="text-xs text-slate-500 truncate">
            {matrix.teamSummary.closestChallenger
              ? `${matrix.teamSummary.closestChallenger.trackId} · ${matrix.teamSummary.closestChallenger.role} (${matrix.teamSummary.closestChallenger.stateLabel})`
              : "No opponent nearby"}
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-500">Best Open Passing Target</div>
          <div className="text-sm font-semibold text-slate-900 mt-0.5">
            {matrix.teamSummary.bestOpenTarget
              ? `${matrix.teamSummary.bestOpenTarget.trackId} · ${matrix.teamSummary.bestOpenTarget.role}`
              : "No Open Lane"}
          </div>
          <div className="text-xs text-slate-500 truncate">
            {matrix.teamSummary.bestOpenTarget
              ? `Ball ${matrix.teamSummary.bestOpenTarget.ballDistanceMeters.toFixed(1)}m · Opp clear ${matrix.teamSummary.bestOpenTarget.nearestOpponentDistMeters.toFixed(1)}m`
              : `${matrix.teamSummary.openPassingLanes} open lanes detected`}
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-500">Metric Centroid & Spread</div>
          <div className="text-sm font-semibold text-slate-900 mt-0.5">
            Ours {matrix.teamSummary.oursSpreadMeters.toFixed(1)}m / Opp{" "}
            {matrix.teamSummary.opponentSpreadMeters.toFixed(1)}m
          </div>
          <div className="text-xs text-slate-500">
            Center ({matrix.teamSummary.oursCentroidMeters.x.toFixed(1)},{" "}
            {matrix.teamSummary.oursCentroidMeters.y.toFixed(1)})m ·{" "}
            {matrix.teamSummary.openPassingLanes} open lanes
          </div>
        </div>
      </div>

      {/* Player Coordinate & Relative Ball Distance Matrix Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs sm:text-[13px] tabular-nums">
          <thead>
            <tr className="border-b border-slate-200 bg-white text-slate-500 font-medium">
              <th className="py-2.5 pl-4 sm:pl-5 pr-2 whitespace-nowrap">#</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Track ID</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Player & Role</th>
              <th className="py-2.5 px-2 text-right whitespace-nowrap">
                Frame (x, y)
              </th>
              <th className="py-2.5 px-2 text-right whitespace-nowrap">
                Pitch (m)
              </th>
              <th className="py-2.5 px-2 text-right whitespace-nowrap">
                Δ Pitch (m)
              </th>
              <th className="py-2.5 px-2 text-right whitespace-nowrap">
                Ball Dist
              </th>
              <th className="py-2.5 px-2 text-right whitespace-nowrap">
                Opp Clear
              </th>
              {previousAnalysis && (
                <th className="py-2.5 px-2 text-right whitespace-nowrap">
                  Velocity
                </th>
              )}
              <th className="py-2.5 pl-2 pr-4 sm:pr-5 whitespace-nowrap">
                Decision State
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredRows.map((row: GameStateMatrixRow) => {
              const isSelected = selectedPlayerId === row.playerId;

              return (
                <tr
                  key={row.playerId}
                  onClick={() =>
                    onSelectPlayer?.(isSelected ? null : row.playerId)
                  }
                  className={`h-10 transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-amber-50/90"
                      : "hover:bg-slate-50"
                  }`}
                >
                  <td className="py-2 pl-4 sm:pl-5 pr-2 text-slate-400 font-mono text-xs">
                    {row.ballProximityRank}
                  </td>
                  <td className="py-2 px-2 whitespace-nowrap">
                    <span className="inline-flex items-center gap-1.5 font-mono font-semibold text-slate-900">
                      <span
                        className={`w-2 h-2 rounded-xs shrink-0 ${
                          row.team === "ours" ? "bg-emerald-600" : "bg-rose-600"
                        }`}
                      />
                      {row.trackId}
                    </span>
                  </td>
                  <td className="py-2 px-2 whitespace-nowrap">
                    <span className="font-medium text-slate-900">
                      {row.label}
                    </span>{" "}
                    <span className="text-slate-500">· {row.role}</span>
                  </td>
                  <td className="py-2 px-2 text-right font-mono text-slate-700 whitespace-nowrap">
                    {row.x.toFixed(1)}, {row.y.toFixed(1)}
                  </td>
                  <td className="py-2 px-2 text-right font-mono text-slate-600 whitespace-nowrap">
                    {row.pitchXM.toFixed(1)}, {row.pitchYM.toFixed(1)}
                  </td>
                  <td className="py-2 px-2 text-right font-mono text-slate-600 whitespace-nowrap">
                    {row.dxPitchM >= 0 ? `+${row.dxPitchM.toFixed(1)}` : row.dxPitchM.toFixed(1)},{" "}
                    {row.dyPitchM >= 0 ? `+${row.dyPitchM.toFixed(1)}` : row.dyPitchM.toFixed(1)}
                  </td>
                  <td className="py-2 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {row.ballDistanceMeters.toFixed(1)}m ({row.ballDistance.toFixed(1)}u)
                  </td>
                  <td className="py-2 px-2 text-right font-mono text-slate-700 whitespace-nowrap">
                    {row.nearestOpponentDistMeters.toFixed(1)}m
                  </td>
                  {previousAnalysis && (
                    <td className="py-2 px-2 text-right font-mono text-sky-700 whitespace-nowrap">
                      {row.velocity
                        ? `${row.velocity.speedMps.toFixed(1)} m/s`
                        : "—"}
                    </td>
                  )}
                  <td
                    className={`py-2 pl-2 pr-4 sm:pr-5 whitespace-nowrap ${
                      STATE_TEXT_COLOR[row.stateLabel] || "text-slate-700"
                    }`}
                  >
                    {row.stateLabel}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Multi-Frame Matrix Timeline (when 2+ frames are segmented) */}
      {timeline.length > 1 && (
        <div className="border-t border-slate-200 px-4 sm:px-5 py-4 space-y-2.5 bg-slate-50/40">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-900">
              Cross-Frame Decision State Timeline ({timeline.length} frames)
            </h3>
            <span className="text-xs text-slate-500">
              Click any frame row to inspect its matrix & visual overlay
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-medium">
                  <th className="py-2 pr-3 whitespace-nowrap">Frame</th>
                  <th className="py-2 px-3 whitespace-nowrap">Ball (x, y)</th>
                  <th className="py-2 px-3 whitespace-nowrap">Carrier</th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">
                    Nearest Our
                  </th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">
                    Nearest Opp
                  </th>
                  <th className="py-2 px-3 text-right whitespace-nowrap">
                    Open Lanes
                  </th>
                  <th className="py-2 px-3 whitespace-nowrap">Pressure</th>
                  <th className="py-2 pl-3 whitespace-nowrap">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {timeline.map((snap) => {
                  const isCurrent = snap.frameIndex === activeFrameIndex;
                  return (
                    <tr
                      key={`tl-${snap.frameIndex}`}
                      onClick={() => onSelectFrame?.(snap.frameIndex)}
                      className={`h-9 transition-colors cursor-pointer ${
                        isCurrent ? "bg-emerald-50/80" : "hover:bg-slate-50"
                      }`}
                    >
                      <td className="py-1.5 pr-3 font-semibold text-slate-900 whitespace-nowrap">
                        F{snap.frameIndex + 1} · {snap.timestampLabel}
                      </td>
                      <td className="py-1.5 px-3 font-mono text-slate-700 whitespace-nowrap">
                        {snap.ballX.toFixed(1)}, {snap.ballY.toFixed(1)}
                      </td>
                      <td className="py-1.5 px-3 capitalize text-slate-700 whitespace-nowrap">
                        {snap.ballCarrier}
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono text-slate-800 whitespace-nowrap">
                        {snap.nearestOurDist.toFixed(1)} u
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono text-slate-800 whitespace-nowrap">
                        {snap.nearestOppDist.toFixed(1)} u
                      </td>
                      <td className="py-1.5 px-3 text-right font-mono text-slate-800 whitespace-nowrap">
                        {snap.openLanesCount}
                      </td>
                      <td className="py-1.5 px-3 capitalize text-slate-700 whitespace-nowrap">
                        {snap.pressureLevel}
                      </td>
                      <td className="py-1.5 pl-3 font-semibold text-emerald-800 whitespace-nowrap">
                        {snap.recommendedAction.replace("_", " ")} (
                        {snap.confidence}%)
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
