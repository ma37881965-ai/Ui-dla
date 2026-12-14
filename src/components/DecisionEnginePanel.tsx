import { useMemo, useState } from "react";
import {
  ArrowRight,
  Cpu,
  Crosshair,
  Footprints,
  GitBranch,
  Shield,
  Workflow,
  Zap,
} from "lucide-react";
import type {
  DlsAnalysisResult,
  FrameEntry,
  TacticalAction,
} from "../types/dls";
import {
  buildGameFlowTrace,
  evaluateGameStateMatrix,
  GAME_FLOW_STATES,
  TACTICAL_STRATEGIES,
  type DecisionEngineResult,
  type GameFlowStateId,
  type TacticalStrategyId,
} from "../utils/decisionEngine";

interface DecisionEnginePanelProps {
  analysis: DlsAnalysisResult;
  previousAnalysis?: DlsAnalysisResult | null;
  frames?: FrameEntry[];
  activeFrameIndex?: number;
  onSelectFrame?: (index: number) => void;
  strategy?: TacticalStrategyId;
  onChangeStrategy?: (strategy: TacticalStrategyId) => void;
  showEngineVectorOnCanvas?: boolean;
  onToggleEngineVector?: () => void;
  onSelectPlayer?: (playerId: string | null) => void;
}

const ACTION_ICONS: Record<TacticalAction, typeof ArrowRight> = {
  PASS: ArrowRight,
  THROUGH_PASS: Zap,
  SHOOT: Crosshair,
  DRIBBLE: Footprints,
  DEFEND: Shield,
};

const ACTION_BAR_COLORS: Record<TacticalAction, string> = {
  PASS: "bg-emerald-600",
  THROUGH_PASS: "bg-sky-500",
  SHOOT: "bg-amber-500",
  DRIBBLE: "bg-violet-600",
  DEFEND: "bg-rose-600",
};

const STATUS_TEXT_STYLES: Record<string, string> = {
  Triggered: "text-amber-700 font-semibold",
  Favorable: "text-emerald-700 font-semibold",
  Blocked: "text-rose-700 font-semibold",
  Neutral: "text-slate-500",
};

const BRANCH_TEXT_STYLES: Record<"YES" | "NO" | "LEAF", string> = {
  YES: "text-emerald-700",
  NO: "text-amber-700",
  LEAF: "text-sky-700",
};

const ORDERED_FLOW_STATES: GameFlowStateId[] = [
  "OUT_OF_PLAY_OR_SET_PIECE",
  "DEFENSIVE_EMERGENCY",
  "MID_BLOCK_CONTAIN",
  "HIGH_PRESS_TRAP",
  "COUNTER_TRANSITION",
  "BUILD_UP_PROGRESSION",
  "FINAL_THIRD_CREATION",
  "SHOOTING_WINDOW",
];

const STRATEGY_IDS: TacticalStrategyId[] = [
  "balanced",
  "high_press",
  "possession",
  "counter_attack",
];

const PHASE_LABEL: Record<
  "defense" | "transition" | "attack" | "set_piece",
  string
> = {
  defense: "Defense Phase",
  transition: "Transition Phase",
  attack: "Attack Phase",
  set_piece: "Set Piece / Restart",
};

export default function DecisionEnginePanel({
  analysis,
  previousAnalysis = null,
  frames = [],
  activeFrameIndex = 0,
  onSelectFrame,
  strategy,
  onChangeStrategy,
  showEngineVectorOnCanvas = false,
  onToggleEngineVector,
  onSelectPlayer,
}: DecisionEnginePanelProps) {
  const [localStrategy, setLocalStrategy] =
    useState<TacticalStrategyId>("balanced");

  const activeStrategy = strategy ?? localStrategy;
  const handleSelectStrategy = (next: TacticalStrategyId) => {
    if (onChangeStrategy) {
      onChangeStrategy(next);
    } else {
      setLocalStrategy(next);
    }
  };

  const evaluation: DecisionEngineResult = useMemo(
    () =>
      evaluateGameStateMatrix(
        analysis,
        previousAnalysis,
        undefined,
        activeStrategy
      ),
    [analysis, previousAnalysis, activeStrategy]
  );

  const flowTrace = useMemo(() => {
    if (!frames || frames.length <= 1) return [];
    return buildGameFlowTrace(frames, activeStrategy);
  }, [frames, activeStrategy]);

  const PrimaryIcon = ACTION_ICONS[evaluation.primaryAction] || ArrowRight;
  const { stateMachine, decisionTree } = evaluation;
  const allowedNextIdSet = useMemo(
    () => new Set(stateMachine.allowedNextStates.map((s) => s.id)),
    [stateMachine.allowedNextStates]
  );

  return (
    <section
      aria-label="Decision engine evaluation"
      className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">
              Decision Engine: State Machine & Decision Tree
            </h2>
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            {stateMachine.strategyLabel} · {stateMachine.stateLabel} ·{" "}
            {evaluation.matchesVisionAction
              ? "Aligned with AI Vision recommendation"
              : `Engine maps ${evaluation.primaryLabel} (${evaluation.primarySubType}) vs Vision ${analysis.recommendation.action.replace("_", " ")}`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {evaluation.targetPlayer && onSelectPlayer && (
            <button
              type="button"
              onClick={() => onSelectPlayer(evaluation.targetPlayer!.playerId)}
              className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 whitespace-nowrap shrink-0 cursor-pointer tabular-nums"
            >
              Highlight {evaluation.targetPlayer.trackId}
            </button>
          )}
          {onToggleEngineVector && (
            <button
              type="button"
              onClick={onToggleEngineVector}
              className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                showEngineVectorOnCanvas
                  ? "border-emerald-700 bg-emerald-700 text-white"
                  : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800"
              }`}
            >
              {showEngineVectorOnCanvas
                ? "Showing Engine Vector"
                : "Preview Engine Vector"}
            </button>
          )}
        </div>
      </div>

      {/* Strategy Preset Selector + Game-Flow State Machine */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Workflow className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span>Tactical Strategy & Game-Flow State Machine</span>
            </div>
            <p className="text-xs text-slate-500">
              {TACTICAL_STRATEGIES[activeStrategy].description}
            </p>
          </div>

          <div
            role="group"
            aria-label="Select tactical strategy"
            className="flex flex-wrap items-center gap-1.5"
          >
            {STRATEGY_IDS.map((sid) => {
              const profile = TACTICAL_STRATEGIES[sid];
              const isSelected = activeStrategy === sid;
              return (
                <button
                  key={sid}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleSelectStrategy(sid)}
                  className={`min-h-[34px] px-3 py-1 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? "border-emerald-700 bg-emerald-700 text-white"
                      : "border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700"
                  }`}
                >
                  {profile.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 8-State Match Flow Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-px bg-slate-200 border border-slate-200 rounded-xl overflow-hidden tabular-nums">
          {ORDERED_FLOW_STATES.map((stateId, idx) => {
            const def = GAME_FLOW_STATES[stateId];
            const isCurrent = stateMachine.currentState === stateId;
            const isPrevious =
              !isCurrent && stateMachine.previousState === stateId;
            const isNextCandidate =
              !isCurrent && allowedNextIdSet.has(stateId);

            return (
              <div
                key={stateId}
                className={`px-2.5 py-2 transition-colors ${
                  isCurrent
                    ? "bg-emerald-800 text-white"
                    : isPrevious
                      ? "bg-emerald-50 text-emerald-950"
                      : isNextCandidate
                        ? "bg-white text-slate-900"
                        : "bg-slate-50 text-slate-500"
                }`}
              >
                <div className="flex items-center justify-between gap-1 text-[10px] font-mono">
                  <span
                    className={
                      isCurrent
                        ? "text-emerald-200"
                        : isPrevious
                          ? "text-emerald-700"
                          : "text-slate-400"
                    }
                  >
                    S{idx + 1}
                  </span>
                  <span
                    className={
                      isCurrent
                        ? "text-emerald-200 font-semibold"
                        : isPrevious
                          ? "text-emerald-800 font-medium"
                          : isNextCandidate
                            ? "text-sky-700 font-medium"
                            : "text-slate-400"
                    }
                  >
                    {isCurrent
                      ? "ACTIVE"
                      : isPrevious
                        ? "PREV"
                        : isNextCandidate
                          ? "NEXT →"
                          : def.phaseCategory.replace("_", " ").toUpperCase()}
                  </span>
                </div>
                <div
                  className={`text-xs font-semibold leading-tight mt-1 ${
                    isCurrent ? "text-white" : ""
                  }`}
                >
                  {def.label}
                </div>
                <div
                  className={`text-[11px] font-bengali leading-tight mt-0.5 truncate ${
                    isCurrent
                      ? "text-emerald-100"
                      : isPrevious
                        ? "text-emerald-800"
                        : "text-slate-500"
                  }`}
                >
                  {def.labelBn}
                </div>
              </div>
            );
          })}
        </div>

        {/* Active Transition Details + Directive */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-1 text-xs">
          <div className="lg:col-span-7 space-y-1">
            <div className="text-slate-500 tabular-nums">
              {PHASE_LABEL[stateMachine.phaseCategory]} ·{" "}
              <span className="font-semibold text-slate-900">
                {stateMachine.previousState
                  ? `${GAME_FLOW_STATES[stateMachine.previousState].label} → ${stateMachine.stateLabel}`
                  : `Entered ${stateMachine.stateLabel}`}
              </span>
            </div>
            <p className="text-slate-700">
              Trigger: <span className="font-medium text-slate-900">{stateMachine.transitionTrigger}</span>
            </p>
            <p className="text-slate-600">
              Directive: {stateMachine.directive}
            </p>
            <p className="text-slate-800 font-bengali">
              {stateMachine.directiveBn}
            </p>
          </div>

          <div className="lg:col-span-5 space-y-1 lg:border-l lg:border-slate-100 lg:pl-4">
            <div className="text-slate-500 font-medium">
              Allowed Next State Transitions
            </div>
            <p className="text-slate-800 leading-relaxed">
              {stateMachine.allowedNextStates.map((s) => s.label).join(" · ")}
            </p>
            {flowTrace.length > 1 && (
              <div className="pt-1.5 border-t border-slate-100 space-y-1">
                <div className="text-slate-500 font-medium tabular-nums">
                  Sequence State Flow ({flowTrace.length} frames)
                </div>
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 tabular-nums">
                  {flowTrace.map((entry, idx) => {
                    const isActive = entry.frameIndex === activeFrameIndex;
                    return (
                      <span
                        key={`${entry.frameIndex}-${entry.stateId}`}
                        className="inline-flex items-center gap-1"
                      >
                        <button
                          type="button"
                          onClick={() => onSelectFrame?.(entry.frameIndex)}
                          disabled={!onSelectFrame}
                          className={`text-[11px] font-medium transition-colors ${
                            onSelectFrame ? "cursor-pointer hover:underline" : ""
                          } ${
                            isActive
                              ? "text-emerald-800 font-bold underline"
                              : "text-slate-600"
                          }`}
                        >
                          F{entry.frameIndex + 1}: {entry.stateLabel}
                        </button>
                        {idx < flowTrace.length - 1 && (
                          <span className="text-slate-300">→</span>
                        )}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Evaluated Optimal Action Banner */}
      <div className="px-4 sm:px-5 py-4 bg-slate-50/60 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="text-xs font-medium text-slate-500 tabular-nums">
            Optimal Matrix Decision · {decisionTree.selectedLeafLabel} ·{" "}
            {evaluation.confidence}% engine confidence
          </div>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="font-display text-2xl sm:text-3xl font-bold text-slate-900">
              {evaluation.primaryLabel} ({evaluation.primarySubType})
            </span>
            <span className="text-xs font-medium text-emerald-800">
              Control: {evaluation.dlsButtonHint}
            </span>
          </div>
          <p className="text-sm text-slate-700 leading-relaxed">
            {evaluation.rationaleEn}
          </p>
          <p className="text-sm text-slate-800 font-bengali leading-relaxed">
            {evaluation.rationaleBn}
          </p>
        </div>

        <div className="w-12 h-12 rounded-2xl border border-slate-200 bg-white flex items-center justify-center text-emerald-700 shrink-0">
          <PrimaryIcon className="w-6 h-6" />
        </div>
      </div>

      {/* Hierarchical Binary Decision Tree Traversal Path */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
            <GitBranch className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>Hierarchical Decision Tree Path</span>
          </div>
          <span className="text-xs text-slate-500 tabular-nums">
            Root ({decisionTree.rootId}) → {decisionTree.path.length} nodes →{" "}
            <strong className="text-slate-900 font-semibold">
              {decisionTree.selectedLeafLabel}
            </strong>
          </span>
        </div>

        <div className="divide-y divide-slate-100 border-t border-slate-100">
          {decisionTree.path.map((step, idx) => (
            <div
              key={step.nodeId}
              className="py-2 grid grid-cols-1 md:grid-cols-12 gap-1.5 md:gap-3 items-baseline text-xs tabular-nums"
            >
              <div className="md:col-span-5 flex items-baseline gap-2 min-w-0">
                <span className="font-mono text-[11px] text-slate-400 shrink-0">
                  D{step.depth}
                </span>
                <span
                  className={`font-mono text-[11px] font-bold shrink-0 ${
                    BRANCH_TEXT_STYLES[step.branchTaken]
                  }`}
                >
                  [{step.branchTaken}]
                </span>
                <span
                  className={
                    step.branchTaken === "LEAF"
                      ? "font-semibold text-slate-900"
                      : "font-medium text-slate-800"
                  }
                >
                  {step.question}
                </span>
              </div>

              <div className="md:col-span-4 font-mono text-[11px] text-slate-600 truncate">
                {step.measuredFact}
              </div>

              <div className="md:col-span-3 text-[11px] text-slate-700 md:text-right">
                {idx === decisionTree.path.length - 1 ? (
                  <span className="font-semibold text-emerald-800">
                    {step.outcomeNote}
                  </span>
                ) : (
                  step.outcomeNote
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 3 Primary Condition Signals */}
      <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-nums">
        <div>
          <div className="text-xs text-slate-500">Opponent Distance</div>
          <div className="text-sm font-semibold text-slate-900 mt-0.5">
            {evaluation.signals.nearestOppDist.toFixed(1)} u to ball
          </div>
          <div className="text-xs text-slate-500">
            {evaluation.signals.nearestOppDist < 10.5
              ? "Press zone (<10.5 u) · quick release favored"
              : evaluation.signals.nearestOppDist >= 14.0
                ? "Open pocket (>=14.0 u) · dribble space available"
                : "Moderate gap · balanced options"}
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-500">Teammate Availability</div>
          <div className="text-sm font-semibold text-slate-900 mt-0.5">
            {evaluation.signals.openPassingLanes} open ·{" "}
            {evaluation.signals.forwardRunnersCount} forward runners
          </div>
          <div className="text-xs text-slate-500">
            {evaluation.targetPlayer
              ? `Best target: ${evaluation.targetPlayer.trackId} (${evaluation.targetPlayer.nearestOpponentDist} u clear)`
              : `${evaluation.signals.contestedPassingLanes} contested support lanes`}
          </div>
        </div>

        <div>
          <div className="text-xs text-slate-500">Pitch Control & Depth</div>
          <div className="text-sm font-semibold text-slate-900 mt-0.5">
            {evaluation.pitchControlPct}% ours · {evaluation.attackProgressPct}%
            attack depth
          </div>
          <div className="text-xs text-slate-500">
            {evaluation.inShootingZone
              ? "Inside shooting angle & range"
              : `Ball carrier: ${evaluation.signals.ballCarrier}`}
          </div>
        </div>
      </div>

      {/* Action Scoring Breakdown + Condition Rule Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-100">
        {/* Left: 5-Action Score Bars */}
        <div className="lg:col-span-5 p-4 sm:p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-900">
              Action Scoring Matrix (0–100)
            </h3>
            <span className="text-xs text-slate-500">Sorted by utility</span>
          </div>

          <div className="space-y-3">
            {evaluation.actionScores.map((item, idx) => {
              const barColor =
                ACTION_BAR_COLORS[item.action] || "bg-emerald-600";
              return (
                <div key={item.action} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                    <span
                      className={
                        idx === 0
                          ? "font-semibold text-slate-900"
                          : "font-medium text-slate-700"
                      }
                    >
                      {item.label} ·{" "}
                      <span className="text-slate-500 font-normal">
                        {item.subType}
                      </span>
                    </span>
                    <span className="font-mono font-semibold text-slate-900">
                      {item.score}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${barColor}`}
                      style={{ width: `${item.score}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 leading-snug">
                    {item.reasons.slice(0, 2).join(" · ")}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Right: Evaluated Condition Gates Table */}
        <div className="lg:col-span-7 p-4 sm:p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-900">
              Evaluated Condition Gates
            </h3>
            <span className="text-xs text-slate-500">
              Matrix signals → DLS action bias
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 font-medium">
                  <th className="py-2 pr-3 whitespace-nowrap">Condition</th>
                  <th className="py-2 px-2 whitespace-nowrap">Measured</th>
                  <th className="py-2 px-2 whitespace-nowrap">Rule</th>
                  <th className="py-2 px-2 whitespace-nowrap">Status</th>
                  <th className="py-2 pl-2 whitespace-nowrap">Action Bias</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {evaluation.conditions.map((cond) => (
                  <tr key={cond.id} className="h-9">
                    <td className="py-1.5 pr-3 font-medium text-slate-900 whitespace-nowrap">
                      {cond.factor}
                    </td>
                    <td className="py-1.5 px-2 font-mono text-slate-700 whitespace-nowrap">
                      {cond.measuredValue}
                    </td>
                    <td className="py-1.5 px-2 text-slate-500 whitespace-nowrap">
                      {cond.thresholdRule}
                    </td>
                    <td
                      className={`py-1.5 px-2 whitespace-nowrap ${
                        STATUS_TEXT_STYLES[cond.status] || "text-slate-600"
                      }`}
                    >
                      {cond.status}
                    </td>
                    <td className="py-1.5 pl-2 text-slate-700 whitespace-nowrap">
                      {cond.mappedBias}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}
