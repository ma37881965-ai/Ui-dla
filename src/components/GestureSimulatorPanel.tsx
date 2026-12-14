import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  Check,
  Code2,
  Compass,
  Copy,
  Hand,
  MousePointerClick,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Square,
  Terminal,
} from "lucide-react";
import type { DlsAnalysisResult } from "../types/dls";
import type { DecisionEngineResult } from "../utils/decisionEngine";
import {
  ACTION_TIMING_LABELS,
  ALL_GESTURE_ACTIONS,
  ALL_MENU_NAV_TARGETS,
  buildGesturePlan,
  buildMenuNavigationGesturePlan,
  DEFAULT_HUD_LAYOUT,
  DEFAULT_HUMANIZATION_CONFIG,
  dispatchSyntheticPointerEvent,
  evaluateTouchStepPoint,
  HUD_LAYOUT_PRESETS,
  HUMANIZATION_PRESETS,
  mapDecisionToGestureAction,
  normalizeHudLayout,
  normalizeHumanizationConfig,
  sampleCursorsAtTime,
  SCREEN_RESOLUTIONS,
  type ActionTimingTriggerId,
  type ActionTriggerTiming,
  type GestureActionType,
  type GesturePlan,
  type HudButtonAnchor,
  type HudControlLayout,
  type HudLayoutPresetId,
  type HumanizationConfig,
  type HumanizationCurveMode,
  type HumanizationPresetId,
  type LiveTouchCursor,
  type MenuNavTargetId,
  type ReactionWaitState,
  type ScreenResolutionId,
} from "../utils/gestureSimulator";

const HUMANIZATION_STORAGE_KEY = "dls_ai_accessibility_humanization_v1";
const HUD_LAYOUT_STORAGE_KEY = "dls_ai_hud_layout_v1";

function loadHumanizationConfig(): HumanizationConfig {
  try {
    const raw = localStorage.getItem(HUMANIZATION_STORAGE_KEY);
    if (!raw) return DEFAULT_HUMANIZATION_CONFIG;
    const parsed = JSON.parse(raw) as Partial<HumanizationConfig>;
    return normalizeHumanizationConfig(parsed);
  } catch {
    return DEFAULT_HUMANIZATION_CONFIG;
  }
}

function loadHudLayout(): HudControlLayout {
  try {
    const raw = localStorage.getItem(HUD_LAYOUT_STORAGE_KEY);
    if (!raw) return DEFAULT_HUD_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<HudControlLayout>;
    return normalizeHudLayout(parsed);
  } catch {
    return DEFAULT_HUD_LAYOUT;
  }
}

interface GestureSimulatorPanelProps {
  analysis: DlsAnalysisResult;
  engineEvaluation: DecisionEngineResult;
  surfaceRef: RefObject<HTMLDivElement | null>;
  showTouchHud: boolean;
  onToggleTouchHud: () => void;
  autoExecuteOnFrame: boolean;
  onToggleAutoExecute: () => void;
  frameExecutionKey: string;
  onLiveCursorsChange: (cursors: LiveTouchCursor[]) => void;
  onActivePlanChange: (plan: GesturePlan | null) => void;
  onReactionWaitChange?: (state: ReactionWaitState | null) => void;
  bridgeToken?: string | null;
  onDispatchToAndroid?: (plan: GesturePlan) => Promise<void>;
}

export default function GestureSimulatorPanel({
  analysis,
  engineEvaluation,
  surfaceRef,
  showTouchHud,
  onToggleTouchHud,
  autoExecuteOnFrame,
  onToggleAutoExecute,
  frameExecutionKey,
  onLiveCursorsChange,
  onActivePlanChange,
  onReactionWaitChange,
  bridgeToken,
  onDispatchToAndroid,
}: GestureSimulatorPanelProps) {
  const [resolutionId, setResolutionId] =
    useState<ScreenResolutionId>("2400x1080");
  const [overrideAction, setOverrideAction] =
    useState<GestureActionType | null>(null);
  const [humanization, setHumanization] = useState<HumanizationConfig>(() =>
    loadHumanizationConfig()
  );
  const [hudLayout, setHudLayout] = useState<HudControlLayout>(() =>
    loadHudLayout()
  );
  const [rollSeed, setRollSeed] = useState(0);
  const [selectedTimingTrigger, setSelectedTimingTrigger] =
    useState<ActionTimingTriggerId>("PASS");
  const [activeMenuTarget, setActiveMenuTarget] =
    useState<MenuNavTargetId | null>(null);
  const [isExecuting, setIsExecuting] = useState(false);
  const [activeStepIds, setActiveStepIds] = useState<string[]>([]);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [reactionWaitState, setReactionWaitState] =
    useState<ReactionWaitState | null>(null);
  const [lastExecutionText, setLastExecutionText] = useState<string | null>(
    null
  );
  const [copiedKey, setCopiedKey] = useState<
    "adb" | "json" | "a11y" | "kotlin" | null
  >(null);
  const [isSendingToAndroid, setIsSendingToAndroid] = useState(false);

  const rafRef = useRef<number | null>(null);
  const executionRunIdRef = useRef<number>(0);
  const nextAutoEligibleAtRef = useRef<number>(0);

  useEffect(() => {
    try {
      localStorage.setItem(
        HUMANIZATION_STORAGE_KEY,
        JSON.stringify(humanization)
      );
      localStorage.setItem(HUD_LAYOUT_STORAGE_KEY, JSON.stringify(hudLayout));
    } catch {
      // ignore
    }
    // Keep server-side Android Bridge auto-dispatch aligned with humanization, resolution & HUD layout
    void fetch("/api/bridge/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ humanization, resolutionId, hudLayout }),
    }).catch(() => {});
  }, [humanization, hudLayout, resolutionId]);

  const autoMappedAction = useMemo(
    () => mapDecisionToGestureAction(engineEvaluation),
    [engineEvaluation]
  );

  const currentPlan = useMemo(
    () =>
      activeMenuTarget
        ? buildMenuNavigationGesturePlan(
            activeMenuTarget,
            resolutionId,
            humanization,
            hudLayout
          )
        : buildGesturePlan(
            analysis,
            engineEvaluation,
            resolutionId,
            overrideAction,
            humanization,
            hudLayout
          ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      activeMenuTarget,
      analysis,
      engineEvaluation,
      resolutionId,
      overrideAction,
      humanization,
      hudLayout,
      rollSeed,
    ]
  );

  useEffect(() => {
    onActivePlanChange(currentPlan);
  }, [currentPlan, onActivePlanChange]);

  const stopExecution = useCallback(() => {
    executionRunIdRef.current += 1;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setIsExecuting(false);
    setActiveStepIds([]);
    setReactionWaitState(null);
    onReactionWaitChange?.(null);
    onLiveCursorsChange([]);
  }, [onLiveCursorsChange, onReactionWaitChange]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  const executePlan = useCallback(
    (planToRun: GesturePlan) => {
      stopExecution();
      const runId = ++executionRunIdRef.current;
      const startedSteps = new Set<string>();
      const endedSteps = new Set<string>();

      // Enforce inter-action cooldown gate for subsequent auto-frame executions
      nextAutoEligibleAtRef.current =
        Date.now() +
        (planToRun.humanizationApplied
          ? planToRun.totalDurationMs + planToRun.cooldownBeforeNextMs
          : 0);

      onActivePlanChange(planToRun);
      setIsExecuting(true);
      setElapsedMs(0);

      const startTime = performance.now();

      const tick = (now: number) => {
        if (executionRunIdRef.current !== runId) return;
        const elapsed = now - startTime;
        setElapsedMs(Math.min(planToRun.totalDurationMs, Math.round(elapsed)));

        const surface = surfaceRef.current;

        if (elapsed >= planToRun.reactionDelayMs) {
          const touchElapsed = elapsed - planToRun.reactionDelayMs;
          for (const step of planToRun.steps) {
            const stepStart = step.startOffsetMs;
            const stepEnd = step.startOffsetMs + step.durationMs;

            if (touchElapsed >= stepStart && !startedSteps.has(step.id)) {
              startedSteps.add(step.id);
              dispatchSyntheticPointerEvent(
                surface,
                "pointerdown",
                step.normStart.x,
                step.normStart.y,
                step.pointerId
              );
            }

            if (
              touchElapsed > stepStart &&
              touchElapsed < stepEnd &&
              (step.eventKind === "swipe" || step.eventKind === "hold")
            ) {
              const rawProgress =
                (touchElapsed - stepStart) / Math.max(1, step.durationMs);
              const { x: curX, y: curY } = evaluateTouchStepPoint(
                step,
                rawProgress,
                planToRun.humanizationApplied
              );
              dispatchSyntheticPointerEvent(
                surface,
                "pointermove",
                curX,
                curY,
                step.pointerId
              );
            }

            if (touchElapsed >= stepEnd && !endedSteps.has(step.id)) {
              endedSteps.add(step.id);
              dispatchSyntheticPointerEvent(
                surface,
                "pointerup",
                step.normEnd.x,
                step.normEnd.y,
                step.pointerId
              );
            }
          }
        }

        const {
          cursors,
          activeStepIds: activeIds,
          reactionWait,
        } = sampleCursorsAtTime(planToRun, elapsed);
        setActiveStepIds(activeIds);
        setReactionWaitState(reactionWait);
        onReactionWaitChange?.(reactionWait);
        onLiveCursorsChange(cursors);

        if (elapsed < planToRun.totalDurationMs + 40) {
          rafRef.current = requestAnimationFrame(tick);
        } else {
          setIsExecuting(false);
          setActiveStepIds([]);
          setReactionWaitState(null);
          onReactionWaitChange?.(null);
          onLiveCursorsChange([]);
          const microNote =
            planToRun.microPauseAppliedMs > 0
              ? ` · Micro-pause +${planToRun.microPauseAppliedMs}ms`
              : "";
          setLastExecutionText(
            `Dispatched ${planToRun.actionType} · Reaction ${planToRun.reactionDelayMs}ms + ${planToRun.activeTouchDurationMs}ms · Cooldown ${planToRun.cooldownBeforeNextMs}ms${microNote} · ${planToRun.curveStrategySummary}`
          );
        }
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [
      onActivePlanChange,
      onLiveCursorsChange,
      onReactionWaitChange,
      stopExecution,
      surfaceRef,
    ]
  );

  // Auto-execute when switching frames if Auto-Execute is enabled, honoring human cooldown interval
  const prevFrameKeyRef = useRef<string>(frameExecutionKey);
  useEffect(() => {
    if (prevFrameKeyRef.current !== frameExecutionKey) {
      prevFrameKeyRef.current = frameExecutionKey;
      if (autoExecuteOnFrame) {
        const now = Date.now();
        if (humanization.enabled && now < nextAutoEligibleAtRef.current) {
          const remaining = Math.max(0, nextAutoEligibleAtRef.current - now);
          setLastExecutionText(
            `Auto-dispatch held by human input cooldown (${remaining}ms remaining)`
          );
          return;
        }
        const autoPlan = buildGesturePlan(
          analysis,
          engineEvaluation,
          resolutionId,
          null,
          humanization,
          hudLayout
        );
        executePlan(autoPlan);
      }
    }
  }, [
    analysis,
    autoExecuteOnFrame,
    engineEvaluation,
    executePlan,
    frameExecutionKey,
    hudLayout,
    humanization,
    resolutionId,
  ]);

  const handleActionTrigger = (action: GestureActionType) => {
    setActiveMenuTarget(null);
    setOverrideAction(action);
    setRollSeed((s) => s + 1);
    const plan = buildGesturePlan(
      analysis,
      engineEvaluation,
      resolutionId,
      action,
      humanization,
      hudLayout
    );
    executePlan(plan);
  };

  const handleMenuTargetTrigger = (targetId: MenuNavTargetId) => {
    setActiveMenuTarget(targetId);
    setSelectedTimingTrigger("MENU_NAV");
    setRollSeed((s) => s + 1);
    const menuPlan = buildMenuNavigationGesturePlan(
      targetId,
      resolutionId,
      humanization,
      hudLayout
    );
    executePlan(menuPlan);
  };

  const handleExecuteWithFreshSample = () => {
    setRollSeed((s) => s + 1);
    const freshPlan = activeMenuTarget
      ? buildMenuNavigationGesturePlan(
          activeMenuTarget,
          resolutionId,
          humanization,
          hudLayout
        )
      : buildGesturePlan(
          analysis,
          engineEvaluation,
          resolutionId,
          overrideAction,
          humanization,
          hudLayout
        );
    executePlan(freshPlan);
  };

  const handleDispatchAndroid = async () => {
    if (!onDispatchToAndroid || !bridgeToken) return;
    setIsSendingToAndroid(true);
    try {
      setRollSeed((s) => s + 1);
      const freshPlan = activeMenuTarget
        ? buildMenuNavigationGesturePlan(
            activeMenuTarget,
            resolutionId,
            humanization,
            hudLayout
          )
        : buildGesturePlan(
            analysis,
            engineEvaluation,
            resolutionId,
            overrideAction,
            humanization,
            hudLayout
          );
      onActivePlanChange(freshPlan);
      await onDispatchToAndroid(freshPlan);
      setLastExecutionText(
        freshPlan.actionType === "MENU_NAV"
          ? `Queued ${freshPlan.subLabel} (${freshPlan.reactionDelayMs}ms reaction · ${freshPlan.cooldownBeforeNextMs}ms cooldown) for Android AccessibilityService`
          : `Queued ${freshPlan.actionType} (${freshPlan.reactionDelayMs}ms reaction · ${freshPlan.curveStrategySummary} · Stick ${freshPlan.joystickVector.magnitudePct}% @ ${freshPlan.aimAngleDeg}°) for Android AccessibilityService`
      );
    } catch (err: unknown) {
      setLastExecutionText(
        err instanceof Error ? err.message : "Failed to queue Android gesture."
      );
    } finally {
      setIsSendingToAndroid(false);
    }
  };

  const applyPreset = (presetId: Exclude<HumanizationPresetId, "custom">) => {
    const p = HUMANIZATION_PRESETS[presetId];
    setHumanization(
      normalizeHumanizationConfig({
        enabled: true,
        preset: presetId,
        reactionDelayMinMs: p.reactionDelayMinMs,
        reactionDelayMaxMs: p.reactionDelayMaxMs,
        inputIntervalMinMs: p.inputIntervalMinMs,
        inputIntervalMaxMs: p.inputIntervalMaxMs,
        microPauseChancePct: p.microPauseChancePct,
        curveMode: p.curveMode,
        curveIntensityPct: p.curveIntensityPct,
        tapJitterPx: p.tapJitterPx,
        durationVariancePct: p.durationVariancePct,
        actionTimings: p.actionTimings,
      })
    );
    setRollSeed((s) => s + 1);
  };

  const updateCustomField = (
    patch: Partial<Omit<HumanizationConfig, "preset">>
  ) => {
    setHumanization((prev) => {
      const nextRMin =
        patch.reactionDelayMinMs !== undefined
          ? patch.reactionDelayMinMs
          : prev.reactionDelayMinMs;
      const nextRMax =
        patch.reactionDelayMaxMs !== undefined
          ? patch.reactionDelayMaxMs
          : prev.reactionDelayMaxMs;
      const nextIMin =
        patch.inputIntervalMinMs !== undefined
          ? patch.inputIntervalMinMs
          : prev.inputIntervalMinMs;
      const nextIMax =
        patch.inputIntervalMaxMs !== undefined
          ? patch.inputIntervalMaxMs
          : prev.inputIntervalMaxMs;

      return normalizeHumanizationConfig({
        ...prev,
        ...patch,
        preset: "custom",
        reactionDelayMinMs: Math.min(nextRMin, nextRMax),
        reactionDelayMaxMs: Math.max(nextRMin, nextRMax),
        inputIntervalMinMs: Math.min(nextIMin, nextIMax),
        inputIntervalMaxMs: Math.max(nextIMin, nextIMax),
      });
    });
    setRollSeed((s) => s + 1);
  };

  const updateActionTimingField = (
    triggerId: ActionTimingTriggerId,
    patch: Partial<ActionTriggerTiming>
  ) => {
    setHumanization((prev) => {
      const cur = prev.actionTimings[triggerId];
      const rMin = patch.reactionDelayMinMs ?? cur.reactionDelayMinMs;
      const rMax = patch.reactionDelayMaxMs ?? cur.reactionDelayMaxMs;
      const hMin = patch.buttonHoldMinMs ?? cur.buttonHoldMinMs;
      const hMax = patch.buttonHoldMaxMs ?? cur.buttonHoldMaxMs;
      return normalizeHumanizationConfig({
        ...prev,
        preset: "custom",
        actionTimings: {
          ...prev.actionTimings,
          [triggerId]: {
            ...cur,
            ...patch,
            reactionDelayMinMs: Math.min(rMin, rMax),
            reactionDelayMaxMs: Math.max(rMin, rMax),
            buttonHoldMinMs: Math.min(hMin, hMax),
            buttonHoldMaxMs: Math.max(hMin, hMax),
          },
        },
      });
    });
    setRollSeed((s) => s + 1);
  };

  const updateActionButtonAnchor = (
    key: "buttonB" | "buttonC" | "buttonA" | "sprintPoint",
    patch: Partial<HudButtonAnchor>
  ) => {
    setHudLayout((prev) =>
      normalizeHudLayout({
        ...prev,
        preset: "custom",
        [key]: {
          ...prev[key],
          ...patch,
        },
      })
    );
    setRollSeed((s) => s + 1);
  };

  const updateMenuAnchor = (
    targetId: MenuNavTargetId,
    patch: Partial<HudButtonAnchor>
  ) => {
    setHudLayout((prev) =>
      normalizeHudLayout({
        ...prev,
        preset: "custom",
        menuAnchors: {
          ...prev.menuAnchors,
          [targetId]: {
            ...prev.menuAnchors[targetId],
            ...patch,
          },
        },
      })
    );
    setRollSeed((s) => s + 1);
  };

  const copyPayload = async (
    key: "adb" | "json" | "a11y" | "kotlin",
    text: string
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <section
      aria-label="Automated clicker and Accessibility Service simulator"
      className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <MousePointerClick className="w-4 h-4 text-emerald-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">
              Automated Clicker & Accessibility Service Simulator
            </h2>
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            {currentPlan.actionType === "MENU_NAV"
              ? `${currentPlan.subLabel} · Reaction ${currentPlan.reactionDelayMs}ms · Cooldown ${currentPlan.cooldownBeforeNextMs}ms · ${currentPlan.curveStrategySummary}`
              : `Pitch Vec ${currentPlan.joystickVector.pitchAngleDeg}° · Stick ${currentPlan.joystickVector.magnitudePct}% (${currentPlan.joystickVector.normalizedX}, ${currentPlan.joystickVector.normalizedY}) · Reaction ${currentPlan.reactionDelayMs}ms · ${currentPlan.curveStrategySummary}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Target device screen resolution"
            value={resolutionId}
            onChange={(e) => {
              const nextRes = e.target.value as ScreenResolutionId;
              setResolutionId(nextRes);
              if (hudLayout.preset !== "custom") {
                const targetPreset: Exclude<HudLayoutPresetId, "custom"> =
                  nextRes === "2400x1080" ? "dls_20_9_standard" : "dls_16_9_hd";
                setHudLayout(
                  normalizeHudLayout({
                    ...HUD_LAYOUT_PRESETS[targetPreset],
                    preset: targetPreset,
                  })
                );
              }
            }}
            className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          >
            {Object.values(SCREEN_RESOLUTIONS).map((res) => (
              <option key={res.id} value={res.id}>
                {res.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onToggleTouchHud}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showTouchHud
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            }`}
          >
            <Hand className="w-3.5 h-3.5" />
            <span>{showTouchHud ? "Hide Touch HUD" : "Show Touch HUD"}</span>
          </button>

          <button
            type="button"
            onClick={onToggleAutoExecute}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              autoExecuteOnFrame
                ? "border-emerald-700 bg-emerald-50 text-emerald-900"
                : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            }`}
          >
            Auto-Run on Frame: {autoExecuteOnFrame ? "On" : "Off"}
          </button>

          {isExecuting ? (
            <button
              type="button"
              onClick={stopExecution}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleExecuteWithFreshSample}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Execute {currentPlan.actionType}</span>
            </button>
          )}

          {onDispatchToAndroid && bridgeToken && (
            <button
              type="button"
              disabled={isSendingToAndroid}
              onClick={() => void handleDispatchAndroid()}
              className="min-h-[36px] px-3.5 py-1.5 rounded-xl border border-slate-900 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {isSendingToAndroid ? "Queueing..." : "Send to Android"}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Accessibility Service Humanization Configuration */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 bg-white space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            <div>
              <h3 className="text-xs sm:text-sm font-semibold text-slate-900">
                Anti-Detection Humanization & Timing Profile
              </h3>
              <p className="text-[11px] text-slate-500">
                Log-normal skewed reaction delays, cubic S-curve / asymmetric Bézier strokes, thumb hold micro-drift, and randomized inter-action cooldown intervals
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setHumanization((prev) => ({
                  ...prev,
                  enabled: !prev.enabled,
                }))
              }
              className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                humanization.enabled
                  ? "border-emerald-700 bg-emerald-50 text-emerald-900"
                  : "border-slate-300 bg-slate-100 text-slate-700"
              }`}
            >
              {humanization.enabled ? "Humanized: On" : "Robotic (Fixed)"}
            </button>

            {(["casual", "pro", "fast"] as const).map((pid) => (
              <button
                key={pid}
                type="button"
                onClick={() => applyPreset(pid)}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  humanization.enabled && humanization.preset === pid
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                }`}
              >
                {HUMANIZATION_PRESETS[pid].label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setRollSeed((s) => s + 1)}
              className="min-h-[32px] px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
              title="Sample a new randomized delay, curve, and cooldown pattern"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Re-roll</span>
            </button>
          </div>
        </div>

        <div
          className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs tabular-nums ${
            humanization.enabled ? "" : "opacity-50 pointer-events-none"
          }`}
        >
          {/* Reaction Delay Range */}
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Reaction Delay (Log-Normal)
              </span>
              <span className="font-mono font-semibold text-slate-900">
                {humanization.reactionDelayMinMs}–
                {humanization.reactionDelayMaxMs} ms
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Min ms</span>
                <input
                  type="number"
                  min={40}
                  max={480}
                  step={5}
                  value={humanization.reactionDelayMinMs}
                  onChange={(e) =>
                    updateCustomField({
                      reactionDelayMinMs: Math.max(
                        40,
                        Math.min(480, Number(e.target.value) || 40)
                      ),
                    })
                  }
                  className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Max ms</span>
                <input
                  type="number"
                  min={60}
                  max={650}
                  step={5}
                  value={humanization.reactionDelayMaxMs}
                  onChange={(e) =>
                    updateCustomField({
                      reactionDelayMaxMs: Math.max(
                        60,
                        Math.min(650, Number(e.target.value) || 60)
                      ),
                    })
                  }
                  className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                />
              </label>
            </div>
          </div>

          {/* Input Interval Cooldown Window */}
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Input Interval Cooldown
              </span>
              <span className="font-mono font-semibold text-slate-900">
                {humanization.inputIntervalMinMs}–
                {humanization.inputIntervalMaxMs} ms
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Min ms</span>
                <input
                  type="number"
                  min={80}
                  max={1200}
                  step={10}
                  value={humanization.inputIntervalMinMs}
                  onChange={(e) =>
                    updateCustomField({
                      inputIntervalMinMs: Math.max(
                        80,
                        Math.min(1200, Number(e.target.value) || 80)
                      ),
                    })
                  }
                  className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Max ms</span>
                <input
                  type="number"
                  min={120}
                  max={2000}
                  step={10}
                  value={humanization.inputIntervalMaxMs}
                  onChange={(e) =>
                    updateCustomField({
                      inputIntervalMaxMs: Math.max(
                        120,
                        Math.min(2000, Number(e.target.value) || 120)
                      ),
                    })
                  }
                  className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Pause %</span>
                <input
                  type="number"
                  min={0}
                  max={45}
                  step={1}
                  value={humanization.microPauseChancePct}
                  onChange={(e) =>
                    updateCustomField({
                      microPauseChancePct: Math.max(
                        0,
                        Math.min(45, Number(e.target.value) || 0)
                      ),
                    })
                  }
                  className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                />
              </label>
            </div>
          </div>

          {/* Movement Curve Geometry & Intensity */}
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-700">
                Movement Curve
              </span>
              <select
                aria-label="Movement curve geometry"
                value={humanization.curveMode}
                onChange={(e) =>
                  updateCustomField({
                    curveMode: e.target.value as HumanizationCurveMode,
                  })
                }
                className="px-2 py-0.5 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-900"
              >
                <option value="adaptive">Adaptive (Mixed)</option>
                <option value="cubic_s_curve">Cubic S-Curve</option>
                <option value="quadratic">Quadratic Arc</option>
              </select>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                aria-label="Curve arc intensity percentage"
                min={0}
                max={80}
                step={1}
                value={humanization.curveIntensityPct}
                onChange={(e) =>
                  updateCustomField({
                    curveIntensityPct: Number(e.target.value),
                  })
                }
                className="w-full accent-emerald-700 cursor-pointer"
              />
              <span className="font-mono font-semibold text-slate-900 whitespace-nowrap">
                {humanization.curveIntensityPct}%
              </span>
            </div>
            <div className="text-[10px] text-slate-500">
              Fitts’-law ballistic acceleration & settle along Bézier path
            </div>
          </div>

          {/* Tap Landing Jitter */}
          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2 block">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Tap Jitter & Hold Drift
              </span>
              <span className="font-mono font-semibold text-slate-900">
                ±{humanization.tapJitterPx} px
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={26}
              step={1}
              value={humanization.tapJitterPx}
              onChange={(e) =>
                updateCustomField({ tapJitterPx: Number(e.target.value) })
              }
              className="w-full accent-emerald-700 cursor-pointer"
            />
            <div className="text-[10px] text-slate-500">
              Gaussian tap scatter + natural 1–3px thumb tremor on holds
            </div>
          </label>

          {/* Timing Variance */}
          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2 block">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Duration & Stagger Variance
              </span>
              <span className="font-mono font-semibold text-slate-900">
                ±{humanization.durationVariancePct}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={45}
              step={1}
              value={humanization.durationVariancePct}
              onChange={(e) =>
                updateCustomField({
                  durationVariancePct: Number(e.target.value),
                })
              }
              className="w-full accent-emerald-700 cursor-pointer"
            />
            <div className="text-[10px] text-slate-500">
              Randomizes hold duration & dual-thumb overlap timing
            </div>
          </label>

          {/* Sampled Cadence Telemetry Summary */}
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col justify-between space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Sampled Next Cadence
              </span>
              <span className="font-mono font-semibold text-emerald-800">
                {currentPlan.cooldownBeforeNextMs} ms gap
              </span>
            </div>
            <div className="text-[11px] text-slate-600">
              {currentPlan.microPauseAppliedMs > 0
                ? `Cognitive micro-pause active (+${currentPlan.microPauseAppliedMs}ms)`
                : "Normal brisk rhythm (no micro-pause triggered)"}
            </div>
            <div className="text-[10px] text-slate-500">
              Auto-dispatch and Android polling apply jittered wait windows
            </div>
          </div>
        </div>

        {/* Per-Action Trigger Timing Matrix */}
        <div
          className={`pt-3 border-t border-slate-100 space-y-2.5 ${
            humanization.enabled ? "" : "opacity-50 pointer-events-none"
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-900">
                Per-Action Trigger Timing & Hold Parameters
              </h4>
              <p className="text-[11px] text-slate-500">
                Fine-tune reaction delay, joystick aim lead, button charge hold, and anti-double-tap cooldown per action trigger
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {(Object.keys(ACTION_TIMING_LABELS) as ActionTimingTriggerId[]).map(
                (trigId) => (
                  <button
                    key={trigId}
                    type="button"
                    onClick={() => setSelectedTimingTrigger(trigId)}
                    className={`min-h-[28px] px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      selectedTimingTrigger === trigId
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                    }`}
                  >
                    {trigId === "THROUGH_PASS"
                      ? "THROUGH"
                      : trigId === "MENU_NAV"
                        ? "MENU"
                        : trigId}
                  </button>
                )
              )}
            </div>
          </div>

          {(() => {
            const activeTrig = humanization.actionTimings[selectedTimingTrigger];
            return (
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs tabular-nums">
                <label className="space-y-0.5">
                  <span className="text-[10px] text-slate-500 block">
                    Reaction Min (ms)
                  </span>
                  <input
                    type="number"
                    min={40}
                    max={700}
                    step={5}
                    value={activeTrig.reactionDelayMinMs}
                    onChange={(e) =>
                      updateActionTimingField(selectedTimingTrigger, {
                        reactionDelayMinMs: Number(e.target.value) || 40,
                      })
                    }
                    className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-slate-500 block">
                    Reaction Max (ms)
                  </span>
                  <input
                    type="number"
                    min={40}
                    max={950}
                    step={5}
                    value={activeTrig.reactionDelayMaxMs}
                    onChange={(e) =>
                      updateActionTimingField(selectedTimingTrigger, {
                        reactionDelayMaxMs: Number(e.target.value) || 60,
                      })
                    }
                    className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-slate-500 block">
                    Joystick Lead (ms)
                  </span>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    step={5}
                    value={activeTrig.joystickLeadMs}
                    onChange={(e) =>
                      updateActionTimingField(selectedTimingTrigger, {
                        joystickLeadMs: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-slate-500 block">
                    Hold Min (ms)
                  </span>
                  <input
                    type="number"
                    min={45}
                    max={750}
                    step={5}
                    value={activeTrig.buttonHoldMinMs}
                    onChange={(e) =>
                      updateActionTimingField(selectedTimingTrigger, {
                        buttonHoldMinMs: Number(e.target.value) || 45,
                      })
                    }
                    className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-slate-500 block">
                    Hold Max (ms)
                  </span>
                  <input
                    type="number"
                    min={45}
                    max={900}
                    step={5}
                    value={activeTrig.buttonHoldMaxMs}
                    onChange={(e) =>
                      updateActionTimingField(selectedTimingTrigger, {
                        buttonHoldMaxMs: Number(e.target.value) || 60,
                      })
                    }
                    className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                  />
                </label>
                <label className="space-y-0.5">
                  <span className="text-[10px] text-slate-500 block">
                    Cooldown Gate (ms)
                  </span>
                  <input
                    type="number"
                    min={60}
                    max={2000}
                    step={10}
                    value={activeTrig.postActionCooldownMs}
                    onChange={(e) =>
                      updateActionTimingField(selectedTimingTrigger, {
                        postActionCooldownMs: Number(e.target.value) || 60,
                      })
                    }
                    className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                  />
                </label>
              </div>
            );
          })()}
        </div>
      </div>

      {/* On-Screen Joystick Geometry & Vector Mapping Calibration */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 bg-white space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-emerald-700 shrink-0" />
            <div>
              <h3 className="text-xs sm:text-sm font-semibold text-slate-900">
                On-Screen Joystick Position & Pitch Vector Mapping
              </h3>
              <p className="text-[11px] text-slate-500">
                Pixel-circular joystick bounds, deadzone escape, and 3D pitch-homography directional vector mapping
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(["dls_20_9_standard", "dls_16_9_hd"] as const).map((pid) => (
              <button
                key={pid}
                type="button"
                onClick={() => {
                  setHudLayout(
                    normalizeHudLayout({
                      ...HUD_LAYOUT_PRESETS[pid],
                      preset: pid,
                    })
                  );
                  setRollSeed((s) => s + 1);
                }}
                className={`min-h-[32px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  hudLayout.preset === pid
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                }`}
              >
                {HUD_LAYOUT_PRESETS[pid].label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs tabular-nums">
          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">Joystick Center</span>
              <span className="font-mono font-semibold text-slate-900">
                ({hudLayout.joystickCenter.x}%, {hudLayout.joystickCenter.y}%)
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">X %</span>
                <input
                  type="number"
                  min={6}
                  max={36}
                  step={0.5}
                  value={hudLayout.joystickCenter.x}
                  onChange={(e) =>
                    setHudLayout((prev) =>
                      normalizeHudLayout({
                        ...prev,
                        preset: "custom",
                        joystickCenter: {
                          ...prev.joystickCenter,
                          x: Number(e.target.value),
                        },
                      })
                    )
                  }
                  className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                />
              </label>
              <label className="space-y-0.5">
                <span className="text-[10px] text-slate-500">Y %</span>
                <input
                  type="number"
                  min={48}
                  max={90}
                  step={0.5}
                  value={hudLayout.joystickCenter.y}
                  onChange={(e) =>
                    setHudLayout((prev) =>
                      normalizeHudLayout({
                        ...prev,
                        preset: "custom",
                        joystickCenter: {
                          ...prev.joystickCenter,
                          y: Number(e.target.value),
                        },
                      })
                    )
                  }
                  className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-900"
                />
              </label>
            </div>
          </div>

          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2 block">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Active Ring Radius
              </span>
              <span className="font-mono font-semibold text-slate-900">
                {currentPlan.joystickVector.radiiPct.radiusPx} px (
                {hudLayout.joystickRadiusPct}%)
              </span>
            </div>
            <input
              type="range"
              min={3.5}
              max={13.5}
              step={0.2}
              value={hudLayout.joystickRadiusPct}
              onChange={(e) =>
                setHudLayout((prev) =>
                  normalizeHudLayout({
                    ...prev,
                    preset: "custom",
                    joystickRadiusPct: Number(e.target.value),
                  })
                )
              }
              className="w-full accent-emerald-700 cursor-pointer"
            />
            <div className="text-[10px] text-slate-500">
              Aspect-matched ellipse rx {currentPlan.joystickVector.radiiPct.rx}% × ry{" "}
              {currentPlan.joystickVector.radiiPct.ry}%
            </div>
          </label>

          <label className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2 block">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Inner Deadzone
              </span>
              <span className="font-mono font-semibold text-slate-900">
                {hudLayout.deadzonePct}%
              </span>
            </div>
            <input
              type="range"
              min={6}
              max={34}
              step={1}
              value={hudLayout.deadzonePct}
              onChange={(e) =>
                setHudLayout((prev) =>
                  normalizeHudLayout({
                    ...prev,
                    preset: "custom",
                    deadzonePct: Number(e.target.value),
                  })
                )
              }
              className="w-full accent-emerald-700 cursor-pointer"
            />
            <div className="text-[10px] text-slate-500">
              Organic landing inside deadzone before sweeping along Bézier arc
            </div>
          </label>

          <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 flex flex-col justify-between space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-medium text-slate-700">
                Mapped Input Vector
              </span>
              <span className="font-mono font-semibold text-emerald-800">
                Throw {currentPlan.joystickVector.magnitudePct}%
              </span>
            </div>
            <div className="font-mono text-[11px] text-slate-800">
              nx {currentPlan.joystickVector.normalizedX} · ny{" "}
              {currentPlan.joystickVector.normalizedY} · {currentPlan.aimAngleDeg}°
            </div>
            <div className="text-[10px] text-slate-500">
              Pitch {currentPlan.joystickVector.pitchAngleDeg}° vs Screen{" "}
              {currentPlan.joystickVector.screenAngleDeg}° (
              {currentPlan.joystickVector.perspectiveCorrected
                ? "Homography corrected"
                : "Screen fallback"}
              )
            </div>
          </div>
        </div>
      </div>

      {/* Action Buttons (B/C/A/Sprint) & Menu Navigation Coordinates */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 bg-white space-y-4">
        <div className="space-y-2.5">
          <div>
            <h3 className="text-xs sm:text-sm font-semibold text-slate-900">
              In-Match Action Button Safety Zones (Anti-Misclick Guard)
            </h3>
            <p className="text-[11px] text-slate-500">
              Gaussian tap jitter is clamped inside the inner 58% safe zone of each button and separated from neighbors so AI never triggers an adjacent button
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs tabular-nums">
            {(
              [
                { key: "buttonB", title: "Button B (Pass / Press)" },
                { key: "buttonC", title: "Button C (Through / Switch)" },
                { key: "buttonA", title: "Button A (Shoot / Tackle)" },
                { key: "sprintPoint", title: "Sprint Hold (Right Edge)" },
              ] as const
            ).map((item) => {
              const anchor = hudLayout[item.key];
              return (
                <div
                  key={item.key}
                  className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-medium text-slate-800 truncate">
                      {item.title}
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-emerald-800 shrink-0">
                      r {anchor.radiusPct}%
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">X %</span>
                      <input
                        type="number"
                        min={58}
                        max={97}
                        step={0.5}
                        value={anchor.x}
                        onChange={(e) =>
                          updateActionButtonAnchor(item.key, {
                            x: Number(e.target.value),
                          })
                        }
                        className="w-full px-1.5 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">Y %</span>
                      <input
                        type="number"
                        min={40}
                        max={95}
                        step={0.5}
                        value={anchor.y}
                        onChange={(e) =>
                          updateActionButtonAnchor(item.key, {
                            y: Number(e.target.value),
                          })
                        }
                        className="w-full px-1.5 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">Safe R%</span>
                      <input
                        type="number"
                        min={2.2}
                        max={8}
                        step={0.2}
                        value={anchor.radiusPct}
                        onChange={(e) =>
                          updateActionButtonAnchor(item.key, {
                            radiusPct: Number(e.target.value),
                          })
                        }
                        className="w-full px-1.5 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 space-y-2.5">
          <div>
            <h3 className="text-xs sm:text-sm font-semibold text-slate-900">
              Menu Navigation Coordinates & Safe Screen Triggers
            </h3>
            <p className="text-[11px] text-slate-500">
              Precise menu screen coordinates with deliberate read pauses (260–490ms) and anti-double-tap cooldowns (720ms+)
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs tabular-nums">
            {ALL_MENU_NAV_TARGETS.map((target) => {
              const anchor = hudLayout.menuAnchors[target.id];
              const isSelected = activeMenuTarget === target.id;
              return (
                <div
                  key={target.id}
                  className={`p-3 rounded-xl border space-y-2 ${
                    isSelected
                      ? "border-emerald-700 bg-emerald-50/40"
                      : "border-slate-200 bg-slate-50/60"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-slate-900 truncate">
                      {target.shortLabel}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleMenuTargetTrigger(target.id)}
                      className={`min-h-[26px] px-2.5 py-0.5 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        isSelected
                          ? "border-emerald-700 bg-emerald-700 text-white"
                          : "border-slate-200 bg-white hover:bg-slate-100 text-slate-800"
                      }`}
                    >
                      Tap Test
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">X %</span>
                      <input
                        type="number"
                        min={4}
                        max={97}
                        step={0.5}
                        value={anchor.x}
                        onChange={(e) =>
                          updateMenuAnchor(target.id, {
                            x: Number(e.target.value),
                          })
                        }
                        className="w-full px-1.5 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">Y %</span>
                      <input
                        type="number"
                        min={6}
                        max={95}
                        step={0.5}
                        value={anchor.y}
                        onChange={(e) =>
                          updateMenuAnchor(target.id, {
                            y: Number(e.target.value),
                          })
                        }
                        className="w-full px-1.5 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                      />
                    </label>
                    <label className="space-y-0.5">
                      <span className="text-[10px] text-slate-500">Safe R%</span>
                      <input
                        type="number"
                        min={2.2}
                        max={8}
                        step={0.2}
                        value={anchor.radiusPct}
                        onChange={(e) =>
                          updateMenuAnchor(target.id, {
                            radiusPct: Number(e.target.value),
                          })
                        }
                        className="w-full px-1.5 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900"
                      />
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Action Selector & Instant Execution Triggers */}
      <div className="px-4 sm:px-5 py-3.5 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setActiveMenuTarget(null);
              setOverrideAction(null);
              setRollSeed((s) => s + 1);
              executePlan(
                buildGesturePlan(
                  analysis,
                  engineEvaluation,
                  resolutionId,
                  null,
                  humanization,
                  hudLayout
                )
              );
            }}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeMenuTarget === null && overrideAction === null
                ? "border-emerald-700 bg-emerald-700 text-white"
                : "border-slate-200 bg-white hover:bg-slate-50 text-slate-800"
            }`}
          >
            Auto ({autoMappedAction})
          </button>

          {ALL_GESTURE_ACTIONS.map((act) => {
            const isSelected =
              activeMenuTarget === null &&
              (overrideAction ?? autoMappedAction) === act.id &&
              overrideAction !== null;
            return (
              <button
                key={act.id}
                type="button"
                onClick={() => handleActionTrigger(act.id)}
                className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
                }`}
              >
                {act.label}
              </button>
            );
          })}
        </div>

        <div className="text-xs text-slate-600 tabular-nums">
          {isExecuting
            ? reactionWaitState?.active
              ? `Simulating human reaction delay · ${reactionWaitState.remainingMs} / ${reactionWaitState.totalMs} ms`
              : `Executing ${currentPlan.curveStrategySummary} · ${elapsedMs} / ${currentPlan.totalDurationMs} ms`
            : lastExecutionText ||
              `Ready: ${currentPlan.subLabel} · Reaction ${currentPlan.reactionDelayMs}ms · Cooldown ${currentPlan.cooldownBeforeNextMs}ms`}
        </div>
      </div>

      {/* Touch Event Coordinate Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs sm:text-[13px] tabular-nums">
          <thead>
            <tr className="border-b border-slate-200 bg-white text-slate-500 font-medium">
              <th className="py-2.5 pl-4 sm:pl-5 pr-2 whitespace-nowrap">
                Step
              </th>
              <th className="py-2.5 px-2 whitespace-nowrap">Pointer</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Control</th>
              <th className="py-2.5 px-2 whitespace-nowrap">Path / Curve</th>
              <th className="py-2.5 px-2 text-right whitespace-nowrap">
                Screen ({currentPlan.resolution.width}×
                {currentPlan.resolution.height})
              </th>
              <th className="py-2.5 px-2 text-right whitespace-nowrap">
                Timing (+Reaction)
              </th>
              <th className="py-2.5 pl-2 pr-4 sm:pr-5 whitespace-nowrap">
                Android ADB Command
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {currentPlan.steps.map((step) => {
              const isFiring = activeStepIds.includes(step.id);
              const hasMovement =
                step.pixelStart.x !== step.pixelEnd.x ||
                step.pixelStart.y !== step.pixelEnd.y;
              const pxText =
                step.eventKind === "swipe" || hasMovement
                  ? `(${step.pixelStart.x},${step.pixelStart.y}) → (${step.pixelEnd.x},${step.pixelEnd.y})`
                  : `(${step.pixelStart.x}, ${step.pixelStart.y})`;

              let pathDesc = `${step.eventKind} (fixed)`;
              if (
                step.eventKind === "swipe" &&
                step.pixelControl1 &&
                step.pixelControl2
              ) {
                pathDesc = `Cubic C(${step.pixelControl1.x},${step.pixelControl1.y} · ${step.pixelControl2.x},${step.pixelControl2.y})`;
              } else if (step.eventKind === "swipe" && step.pixelControl) {
                pathDesc = `Quad Q(${step.pixelControl.x},${step.pixelControl.y})`;
              } else if (step.curveType === "micro_drift_hold") {
                pathDesc = `Hold drift ${step.jitterOffsetPx.dx >= 0 ? "+" : ""}${step.jitterOffsetPx.dx},${step.jitterOffsetPx.dy >= 0 ? "+" : ""}${step.jitterOffsetPx.dy}px`;
              } else if (
                step.jitterOffsetPx.dx !== 0 ||
                step.jitterOffsetPx.dy !== 0
              ) {
                pathDesc = `Jitter ${step.jitterOffsetPx.dx >= 0 ? "+" : ""}${step.jitterOffsetPx.dx},${step.jitterOffsetPx.dy >= 0 ? "+" : ""}${step.jitterOffsetPx.dy}px`;
              }

              const absStartMs =
                currentPlan.reactionDelayMs + step.startOffsetMs;

              return (
                <tr
                  key={step.id}
                  className={`h-10 transition-colors ${
                    isFiring ? "bg-amber-50 font-medium" : "hover:bg-slate-50/70"
                  }`}
                >
                  <td className="py-2 pl-4 sm:pl-5 pr-2 font-mono text-slate-500">
                    #{step.stepIndex}
                  </td>
                  <td className="py-2 px-2 whitespace-nowrap text-slate-700">
                    Touch {step.pointerId}
                  </td>
                  <td className="py-2 px-2 font-medium text-slate-900 whitespace-nowrap">
                    {step.controlName}
                  </td>
                  <td className="py-2 px-2 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                    {pathDesc}
                  </td>
                  <td className="py-2 px-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                    {pxText}
                  </td>
                  <td className="py-2 px-2 text-right font-mono text-slate-600 whitespace-nowrap">
                    +{absStartMs}ms · {step.durationMs}ms
                  </td>
                  <td className="py-2 pl-2 pr-4 sm:pr-5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                    {step.adbCommand}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Footer Export & Bridge Scope Note */}
      <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-600 max-w-xl">
          Browser execution simulates the log-normal reaction pause, Fitts’-law curved Bézier paths, hold drift, and cooldown spacing. Export Accessibility JSON or Kotlin GestureDescription (`cubicTo` / `quadTo`) for the Android service.
        </p>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              void copyPayload(
                "a11y",
                currentPlan.accessibilityServiceConfigJson
              )
            }
            className="min-h-[34px] px-3 py-1 rounded-xl border border-emerald-700 bg-emerald-50 hover:bg-emerald-100 text-xs font-semibold text-emerald-900 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {copiedKey === "a11y" ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                <span>Copied A11y JSON</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Copy Accessibility JSON</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              void copyPayload(
                "kotlin",
                currentPlan.accessibilityKotlinSnippet
              )
            }
            className="min-h-[34px] px-3 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {copiedKey === "kotlin" ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                <span>Copied Kotlin</span>
              </>
            ) : (
              <>
                <Code2 className="w-3.5 h-3.5" />
                <span>Copy Kotlin Gesture</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void copyPayload("adb", currentPlan.adbScript)}
            className="min-h-[34px] px-3 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {copiedKey === "adb" ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                <span>Copied ADB</span>
              </>
            ) : (
              <>
                <Terminal className="w-3.5 h-3.5" />
                <span>Copy ADB Script</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() =>
              void copyPayload("json", JSON.stringify(currentPlan, null, 2))
            }
            className="min-h-[34px] px-3 py-1 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            {copiedKey === "json" ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-700" />
                <span>Copied Plan</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Touch JSON</span>
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
