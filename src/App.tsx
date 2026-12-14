import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Camera,
  Check,
  Crosshair,
  FileArchive,
  Film,
  Footprints,
  History,
  ImagePlus,
  Lock,
  Map as MapIcon,
  Pencil,
  Plus,
  RefreshCw,
  Shield,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  User,
  Zap,
} from "lucide-react";
import AndroidBridgePanel, {
  type BridgeDeviceState,
  type BridgeOptimizationMetrics,
} from "./components/AndroidBridgePanel";
import DecisionEnginePanel from "./components/DecisionEnginePanel";
import GameStateMatrixPanel from "./components/GameStateMatrixPanel";
import GestureSimulatorPanel from "./components/GestureSimulatorPanel";
import MiniPitchRadar from "./components/MiniPitchRadar";
import ProjectExportModal from "./components/ProjectExportModal";
import RecommendationPanel from "./components/RecommendationPanel";
import TacticalCanvas from "./components/TacticalCanvas";
import { SAMPLE_MATCHES } from "./data/samples";
import type {
  AnalyzeRequestHint,
  DlsAnalysisResult,
  FrameEntry,
  SampleMatch,
  SavedAnalysis,
  SavedFrameSnapshot,
  TacticalAction,
  UserProfile,
} from "./types/dls";
import {
  evaluateGameStateMatrix,
  type TacticalStrategyId,
} from "./utils/decisionEngine";
import type {
  GesturePlan,
  LiveTouchCursor,
  ReactionWaitState,
} from "./utils/gestureSimulator";
import {
  buildBaselineSummaryText,
  compressDataUrlForCloud,
  computeVisualBaseline,
  extractVideoFrames,
  prepareImageFile,
  prepareImageFromUrl,
} from "./utils/imagePrep";
import {
  computeFrameSignature,
  dHashHammingDistance,
  runLocalVisionDetection,
  type CloudVisionProfile,
  type ProcessingMode,
} from "./utils/localVisionDetector";

import {
  DEFAULT_LOCKED_TEAM_KIT,
  DEFAULT_TEAM_KIT_LABEL,
  SAVED_TEAM_KIT_IMAGE_URL,
  TEAM_COLOR_OPTIONS,
  type TeamKitSignature,
} from "./utils/teamKitProfile";

type AppTab = "analyze" | "pitch" | "history";

const HISTORY_STORAGE_KEY = "dls_ai_assistant_history_v2";
const PROFILES_STORAGE_KEY = "dls_ai_assistant_profiles_v1";
const ACTIVE_PROFILE_KEY = "dls_ai_assistant_active_profile_v1";
const ACTIVE_SESSION_PREFIX = "dls_ai_assistant_last_session_";
const LOCKED_KIT_STORAGE_KEY = "dls_ai_locked_team_kit_v1";

const DEFAULT_PROFILE: UserProfile = {
  id: "default-manager",
  name: "My DLS Profile",
  clubName: "Dream FC",
  defaultJerseyColor: DEFAULT_TEAM_KIT_LABEL,
  lockedKitImageUrl: SAVED_TEAM_KIT_IMAGE_URL,
  lockTeamKit: true,
};

const PRIMARY_ACTION_DISPLAY: Record<
  TacticalAction,
  {
    word: string;
    surface: string;
    text: string;
    border: string;
    Icon: typeof ArrowRight;
  }
> = {
  PASS: {
    word: "Pass",
    surface: "bg-emerald-50",
    text: "text-emerald-800",
    border: "border-emerald-200",
    Icon: ArrowRight,
  },
  THROUGH_PASS: {
    word: "Through Pass",
    surface: "bg-sky-50",
    text: "text-sky-800",
    border: "border-sky-200",
    Icon: Zap,
  },
  SHOOT: {
    word: "Shoot",
    surface: "bg-amber-50",
    text: "text-amber-900",
    border: "border-amber-200",
    Icon: Crosshair,
  },
  DRIBBLE: {
    word: "Dribble",
    surface: "bg-violet-50",
    text: "text-violet-900",
    border: "border-violet-200",
    Icon: Footprints,
  },
  DEFEND: {
    word: "Defend",
    surface: "bg-rose-50",
    text: "text-rose-900",
    border: "border-rose-200",
    Icon: Shield,
  },
};

function loadLockedTeamKit(): TeamKitSignature {
  try {
    const raw = localStorage.getItem(LOCKED_KIT_STORAGE_KEY);
    if (!raw) return DEFAULT_LOCKED_TEAM_KIT;
    const parsed = JSON.parse(raw) as Partial<TeamKitSignature>;
    return {
      ...DEFAULT_LOCKED_TEAM_KIT,
      ...parsed,
      locked:
        typeof parsed.locked === "boolean"
          ? parsed.locked
          : DEFAULT_LOCKED_TEAM_KIT.locked,
      label: parsed.label || DEFAULT_LOCKED_TEAM_KIT.label,
      kitImageUrl: parsed.kitImageUrl || DEFAULT_LOCKED_TEAM_KIT.kitImageUrl,
    };
  } catch {
    return DEFAULT_LOCKED_TEAM_KIT;
  }
}

function loadProfiles(): UserProfile[] {
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return [DEFAULT_PROFILE];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [DEFAULT_PROFILE];
    }
    return parsed.map((p: UserProfile) =>
      p.id === DEFAULT_PROFILE.id && p.defaultJerseyColor === "auto"
        ? {
            ...p,
            defaultJerseyColor: DEFAULT_TEAM_KIT_LABEL,
            lockedKitImageUrl: SAVED_TEAM_KIT_IMAGE_URL,
            lockTeamKit: true,
          }
        : p
    );
  } catch {
    return [DEFAULT_PROFILE];
  }
}

function loadActiveProfileId(profiles: UserProfile[]): string {
  try {
    const saved = localStorage.getItem(ACTIVE_PROFILE_KEY);
    if (saved && profiles.some((p) => p.id === saved)) {
      return saved;
    }
  } catch {
    // ignore
  }
  return profiles[0]?.id || DEFAULT_PROFILE.id;
}

function loadHistory(): SavedAnalysis[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistoryToStorage(items: SavedAnalysis[]) {
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, 16)));
  } catch {
    try {
      const stripped = items.slice(0, 8).map((item) => ({
        ...item,
        frames: undefined,
      }));
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(stripped));
    } catch {
      // ignore
    }
  }
}

function loadLastSessionForProfile(profileId: string): SavedAnalysis | null {
  try {
    const raw = localStorage.getItem(`${ACTIVE_SESSION_PREFIX}${profileId}`);
    if (!raw) return null;
    return JSON.parse(raw) as SavedAnalysis;
  } catch {
    return null;
  }
}

function saveLastSessionForProfile(
  profileId: string,
  session: SavedAnalysis | null
) {
  try {
    if (!session) {
      localStorage.removeItem(`${ACTIVE_SESSION_PREFIX}${profileId}`);
    } else {
      localStorage.setItem(
        `${ACTIVE_SESSION_PREFIX}${profileId}`,
        JSON.stringify(session)
      );
    }
  } catch {
    try {
      if (session) {
        localStorage.setItem(
          `${ACTIVE_SESSION_PREFIX}${profileId}`,
          JSON.stringify({ ...session, frames: undefined })
        );
      }
    } catch {
      // ignore
    }
  }
}

function formatTimeLabel(iso: string): string {
  try {
    const date = new Date(iso);
    return date.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function framesFromSavedSession(session: SavedAnalysis | null): FrameEntry[] {
  if (!session) return [];
  if (session.frames && session.frames.length > 0) {
    return session.frames.map((snap, idx) => ({
      id: snap.id || `restored-${idx}`,
      frameIndex: snap.frameIndex ?? idx,
      timestampLabel: snap.timestampLabel || `F${idx + 1}`,
      title: snap.title || session.title,
      dataUrl: snap.thumbnailDataUrl,
      base64: snap.thumbnailDataUrl.split(",")[1] || "",
      mimeType: "image/jpeg",
      thumbnailDataUrl: snap.thumbnailDataUrl,
      status: "done",
      analysis: snap.result,
    }));
  }
  return [
    {
      id: `restored-0`,
      frameIndex: 0,
      timestampLabel: "Frame 1",
      title: session.title,
      dataUrl: session.thumbnailDataUrl,
      base64: session.thumbnailDataUrl.split(",")[1] || "",
      mimeType: "image/jpeg",
      thumbnailDataUrl: session.thumbnailDataUrl,
      status: "done",
      analysis: session.result,
    },
  ];
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const appendFramesInputRef = useRef<HTMLInputElement | null>(null);
  const samplesSectionRef = useRef<HTMLDivElement | null>(null);
  const canvasSurfaceRef = useRef<HTMLDivElement | null>(null);
  const analysisCacheRef = useRef<Map<string, DlsAnalysisResult>>(new Map());
  const runSequenceIdRef = useRef<number>(0);

  const [profiles, setProfiles] = useState<UserProfile[]>(() => loadProfiles());
  const [activeProfileId, setActiveProfileId] = useState<string>(() =>
    loadActiveProfileId(loadProfiles())
  );
  const activeProfile = useMemo(
    () =>
      profiles.find((p) => p.id === activeProfileId) ||
      profiles[0] ||
      DEFAULT_PROFILE,
    [profiles, activeProfileId]
  );

  const [editingProfile, setEditingProfile] = useState(false);
  const [profileNameDraft, setProfileNameDraft] = useState(activeProfile.name);
  const [clubNameDraft, setClubNameDraft] = useState(activeProfile.clubName);

  const [history, setHistory] = useState<SavedAnalysis[]>(() => loadHistory());
  const profileHistory = useMemo(
    () => history.filter((item) => item.profileId === activeProfile.id),
    [history, activeProfile.id]
  );

  const initialSession = useMemo(
    () => loadLastSessionForProfile(activeProfile.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const [activeTab, setActiveTab] = useState<AppTab>("analyze");
  const [frames, setFrames] = useState<FrameEntry[]>(() =>
    framesFromSavedSession(initialSession)
  );
  const [activeFrameIndex, setActiveFrameIndex] = useState<number>(0);
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [isPlayingSequence, setIsPlayingSequence] = useState(false);

  const [lockedTeamKit, setLockedTeamKit] = useState<TeamKitSignature>(() =>
    loadLockedTeamKit()
  );
  const [currentTitle, setCurrentTitle] = useState<string>(
    initialSession?.title || "Custom Screenshot"
  );
  const [hints, setHints] = useState<AnalyzeRequestHint>(() => {
    const initialKit = loadLockedTeamKit();
    if (initialKit.locked) {
      return {
        ourTeamColorHint: initialKit.label,
        attackDirectionHint:
          initialSession?.hints?.attackDirectionHint || "auto",
      };
    }
    return (
      initialSession?.hints || {
        ourTeamColorHint:
          activeProfile.defaultJerseyColor || DEFAULT_TEAM_KIT_LABEL,
        attackDirectionHint: "auto",
      }
    );
  });
  const [activeSessionId, setActiveSessionId] = useState<string | null>(
    initialSession?.id || null
  );
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analyzingProgressLabel, setAnalyzingProgressLabel] = useState<
    string | null
  >(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showEngineVectorOnCanvas, setShowEngineVectorOnCanvas] =
    useState(false);
  const [showTouchHud, setShowTouchHud] = useState(true);
  const [autoExecuteOnFrame, setAutoExecuteOnFrame] = useState(false);
  const [liveTouchCursors, setLiveTouchCursors] = useState<LiveTouchCursor[]>(
    []
  );
  const [activeGesturePlan, setActiveGesturePlan] =
    useState<GesturePlan | null>(null);
  const [gestureReactionState, setGestureReactionState] =
    useState<ReactionWaitState | null>(null);
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [bridgeToken, setBridgeToken] = useState<string | null>(null);
  const [processingMode, setProcessingMode] = useState<ProcessingMode>(
    "hybrid_local_cloud"
  );
  const [cloudProfile, setCloudProfile] =
    useState<CloudVisionProfile>("fast_realtime");
  const [optimizationStats, setOptimizationStats] = useState<{
    lastSource: string;
    lastLatencyMs: number;
    lastPayloadKb: number;
    localRuns: number;
    cloudRuns: number;
    skippedOrCached: number;
  }>({
    lastSource: "—",
    lastLatencyMs: 0,
    lastPayloadKb: 0,
    localRuns: 0,
    cloudRuns: 0,
    skippedOrCached: 0,
  });

  const [tacticalStrategy, setTacticalStrategy] =
    useState<TacticalStrategyId>("balanced");

  const activeFrame = frames[activeFrameIndex] || frames[0] || null;
  const previousFrame =
    activeFrameIndex > 0 ? frames[activeFrameIndex - 1] || null : null;
  const analysis = activeFrame?.analysis || null;
  const previousAnalysis = previousFrame?.analysis || null;
  const baselineSummary = useMemo(
    () => (frames.length > 0 ? computeVisualBaseline(frames) : null),
    [frames]
  );
  const engineEvaluation = useMemo(
    () =>
      analysis && analysis.isValidGameplay
        ? evaluateGameStateMatrix(
            analysis,
            previousAnalysis,
            undefined,
            tacticalStrategy
          )
        : null,
    [analysis, previousAnalysis, tacticalStrategy]
  );

  useEffect(() => {
    try {
      localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles));
    } catch {
      // ignore
    }
  }, [profiles]);

  useEffect(() => {
    try {
      localStorage.setItem(ACTIVE_PROFILE_KEY, activeProfileId);
    } catch {
      // ignore
    }
  }, [activeProfileId]);

  useEffect(() => {
    saveHistoryToStorage(history);
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(
        LOCKED_KIT_STORAGE_KEY,
        JSON.stringify(lockedTeamKit)
      );
    } catch {
      // ignore
    }
    const effectiveKitColor = lockedTeamKit.locked
      ? lockedTeamKit.label
      : hints.ourTeamColorHint;
    void fetch("/api/bridge/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ourTeamColorHint: effectiveKitColor,
        lockOurTeamKit: lockedTeamKit.locked,
      }),
    }).catch(() => {});
  }, [hints.ourTeamColorHint, lockedTeamKit]);

  // Sequence Playback Effect
  useEffect(() => {
    if (!isPlayingSequence || frames.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveFrameIndex((prev) => (prev + 1) % frames.length);
      setSelectedPlayerId(null);
    }, 1150);
    return () => window.clearInterval(timer);
  }, [isPlayingSequence, frames.length]);

  const applySessionContext = useCallback(
    (entry: SavedAnalysis) => {
      const restored = framesFromSavedSession(entry);
      setFrames(restored);
      setActiveFrameIndex(0);
      setSelectedPlayerId(null);
      setIsPlayingSequence(false);
      setCurrentTitle(entry.title);
      setHints(
        entry.hints || {
          ourTeamColorHint: "auto",
          attackDirectionHint: "auto",
        }
      );
      setActiveSessionId(entry.id);
      saveLastSessionForProfile(activeProfile.id, entry);
    },
    [activeProfile.id]
  );

  const handleSwitchProfile = useCallback(
    (nextProfileId: string) => {
      setActiveProfileId(nextProfileId);
      setEditingProfile(false);
      setErrorMessage(null);
      setIsPlayingSequence(false);
      setSelectedPlayerId(null);
      const nextProf = profiles.find((p) => p.id === nextProfileId);
      if (nextProf) {
        setProfileNameDraft(nextProf.name);
        setClubNameDraft(nextProf.clubName);
      }

      const lastSession =
        loadLastSessionForProfile(nextProfileId) ||
        history.find((item) => item.profileId === nextProfileId) ||
        null;

      if (lastSession) {
        const restored = framesFromSavedSession(lastSession);
        setFrames(restored);
        setActiveFrameIndex(0);
        setCurrentTitle(lastSession.title);
        setHints(
          lastSession.hints || {
            ourTeamColorHint: nextProf?.defaultJerseyColor || "auto",
            attackDirectionHint: "auto",
          }
        );
        setActiveSessionId(lastSession.id);
      } else {
        setFrames([]);
        setActiveFrameIndex(0);
        setCurrentTitle("Custom Screenshot");
        setHints({
          ourTeamColorHint: nextProf?.defaultJerseyColor || "auto",
          attackDirectionHint: "auto",
        });
        setActiveSessionId(null);
      }
    },
    [history, profiles]
  );

  const handleCreateProfile = useCallback(() => {
    const newProfile: UserProfile = {
      id: `profile-${Date.now()}`,
      name: `Coach ${profiles.length + 1}`,
      clubName: "New Club FC",
      defaultJerseyColor: "auto",
    };
    setProfiles((prev) => [...prev, newProfile]);
    handleSwitchProfile(newProfile.id);
    setProfileNameDraft(newProfile.name);
    setClubNameDraft(newProfile.clubName);
    setEditingProfile(true);
  }, [handleSwitchProfile, profiles.length]);

  const handleSaveProfileDetails = useCallback(() => {
    const trimmedName = profileNameDraft.trim() || "My DLS Profile";
    const trimmedClub = clubNameDraft.trim() || "Dream FC";
    setProfiles((prev) =>
      prev.map((p) =>
        p.id === activeProfile.id
          ? { ...p, name: trimmedName, clubName: trimmedClub }
          : p
      )
    );
    setEditingProfile(false);
  }, [activeProfile.id, clubNameDraft, profileNameDraft]);

  const segmentFramesSequence = useCallback(
    async (
      initialFrames: FrameEntry[],
      title: string,
      customHints: AnalyzeRequestHint,
      bypassCache = false,
      startIndex = 0
    ) => {
      if (initialFrames.length === 0) return;

      const seqId = ++runSequenceIdRef.current;
      setIsAnalyzing(true);
      setIsPlayingSequence(false);
      setErrorMessage(null);
      setSelectedPlayerId(null);

      let workingFrames = [...initialFrames];
      let prevAnalysis: DlsAnalysisResult | null =
        startIndex > 0 && workingFrames[startIndex - 1]?.analysis?.isValidGameplay
          ? workingFrames[startIndex - 1].analysis
          : null;
      let prevSummary = prevAnalysis
        ? buildBaselineSummaryText(prevAnalysis)
        : undefined;
      let prevDHashHex: string | null = null;

      for (let i = startIndex; i < workingFrames.length; i++) {
        if (runSequenceIdRef.current !== seqId) return;

        const frame = workingFrames[i];
        const cacheKey = `${processingMode}_${cloudProfile}_${frame.base64.slice(0, 80)}_${frame.base64.length}_${customHints.ourTeamColorHint}_${customHints.attackDirectionHint}`;

        if (!bypassCache) {
          const cached = analysisCacheRef.current.get(cacheKey);
          if (cached) {
            workingFrames = workingFrames.map((f, idx) =>
              idx === i
                ? { ...f, status: "done", analysis: cached, error: undefined }
                : f
            );
            setFrames(workingFrames);
            if (i === startIndex) setActiveFrameIndex(i);
            setOptimizationStats((s) => ({
              ...s,
              lastSource: "Client Cache",
              lastLatencyMs: 1,
              skippedOrCached: s.skippedOrCached + 1,
            }));
            if (cached.isValidGameplay) {
              prevAnalysis = cached;
              prevSummary = buildBaselineSummaryText(cached);
            }
            continue;
          }
        }

        setActiveFrameIndex(i);
        workingFrames = workingFrames.map((f, idx) =>
          idx === i ? { ...f, status: "analyzing", error: undefined } : f
        );
        setFrames(workingFrames);

        try {
          // 1) Pure Local Vision Pipeline (<25ms, 0 Cloud API calls)
          if (processingMode === "local_only") {
            setAnalyzingProgressLabel(
              `Local CV Segmenting Frame ${i + 1} of ${workingFrames.length}...`
            );
            const localOutcome = await runLocalVisionDetection(frame.dataUrl, {
              ourTeamColorHint: customHints.ourTeamColorHint,
              attackDirectionHint: customHints.attackDirectionHint,
              previousAnalysis: prevAnalysis,
            });
            if (runSequenceIdRef.current !== seqId) return;

            analysisCacheRef.current.set(cacheKey, localOutcome.analysis);
            workingFrames = workingFrames.map((f, idx) =>
              idx === i
                ? {
                    ...f,
                    status: "done",
                    analysis: localOutcome.analysis,
                    error: undefined,
                  }
                : f
            );
            setFrames(workingFrames);
            setOptimizationStats((s) => ({
              ...s,
              lastSource: "Local CV",
              lastLatencyMs: localOutcome.inferenceMs,
              lastPayloadKb: 0,
              localRuns: s.localRuns + 1,
            }));

            // Record genuine local telemetry in background without touching Gemini
            void fetch("/api/bridge/local-outcome", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                analysis: localOutcome.analysis,
                inferenceMs: localOutcome.inferenceMs,
                payloadKb: 0,
                autoDispatch: false,
              }),
            }).catch(() => {});

            if (localOutcome.analysis.isValidGameplay) {
              prevAnalysis = localOutcome.analysis;
              prevSummary = buildBaselineSummaryText(localOutcome.analysis);
            }
            prevDHashHex = localOutcome.signature.dHashHex;
            continue;
          }

          // 2) Hybrid Local + Cloud Keyframe Pipeline OR Cloud Optimized Pipeline
          const frameSig = await computeFrameSignature(frame.dataUrl);
          const hamming = prevDHashHex
            ? dHashHammingDistance(prevDHashHex, frameSig.dHashHex)
            : 64;

          if (processingMode === "hybrid_local_cloud") {
            // Instantaneous local CV baseline (<25ms) before cloud verification
            const localOutcome = await runLocalVisionDetection(frame.dataUrl, {
              ourTeamColorHint: customHints.ourTeamColorHint,
              attackDirectionHint: customHints.attackDirectionHint,
              previousAnalysis: prevAnalysis,
            });
            if (runSequenceIdRef.current !== seqId) return;

            workingFrames = workingFrames.map((f, idx) =>
              idx === i
                ? {
                    ...f,
                    status: i === startIndex || hamming >= 5 ? "analyzing" : "done",
                    analysis: localOutcome.analysis,
                    error: undefined,
                  }
                : f
            );
            setFrames(workingFrames);
            setOptimizationStats((s) => ({
              ...s,
              lastSource: "Local CV (Instant)",
              lastLatencyMs: localOutcome.inferenceMs,
              localRuns: s.localRuns + 1,
            }));

            // Skip redundant cloud API calls on near-identical frames after first keyframe
            if (!bypassCache && i > startIndex && hamming <= 4) {
              analysisCacheRef.current.set(cacheKey, localOutcome.analysis);
              setOptimizationStats((s) => ({
                ...s,
                lastSource: "Hybrid Skip (Unchanged)",
                skippedOrCached: s.skippedOrCached + 1,
              }));
              prevDHashHex = frameSig.dHashHex;
              if (localOutcome.analysis.isValidGameplay) {
                prevAnalysis = localOutcome.analysis;
                prevSummary = buildBaselineSummaryText(localOutcome.analysis);
              }
              continue;
            }
          } else if (
            !bypassCache &&
            i > startIndex &&
            hamming <= 3 &&
            prevAnalysis?.isValidGameplay
          ) {
            // Cloud Optimized mode: skip virtually unchanged consecutive frames
            analysisCacheRef.current.set(cacheKey, prevAnalysis);
            workingFrames = workingFrames.map((f, idx) =>
              idx === i
                ? { ...f, status: "done", analysis: prevAnalysis, error: undefined }
                : f
            );
            setFrames(workingFrames);
            setOptimizationStats((s) => ({
              ...s,
              lastSource: "Frame Dedupe Skip",
              lastLatencyMs: 2,
              skippedOrCached: s.skippedOrCached + 1,
            }));
            prevDHashHex = frameSig.dHashHex;
            continue;
          }

          prevDHashHex = frameSig.dHashHex;
          setAnalyzingProgressLabel(
            workingFrames.length > 1
              ? `Cloud Vision Frame ${i + 1} of ${workingFrames.length} (${cloudProfile === "fast_realtime" ? "Flash-Lite Fast" : "Deep"})...`
              : `Segmenting via ${cloudProfile === "fast_realtime" ? "Flash-Lite Fast Profile" : "Deep Coaching Profile"}...`
          );

          // Shrink uploaded image payload to 768px JPEG 0.68 for low-latency profiles
          const uploadPayload =
            cloudProfile === "fast_realtime"
              ? await compressDataUrlForCloud(frame.dataUrl, 768, 0.68)
              : {
                  base64: frame.base64,
                  payloadKb: Number(((frame.base64.length * 0.75) / 1024).toFixed(1)),
                };

          const clientStart = performance.now();
          const res = await fetch("/api/analyze-screenshot", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              imageBase64: uploadPayload.base64,
              mimeType: frame.mimeType,
              ourTeamColorHint: customHints.ourTeamColorHint,
              attackDirectionHint: customHints.attackDirectionHint,
              frameIndex: i,
              totalFrames: workingFrames.length,
              timestampLabel: frame.timestampLabel,
              previousBaselineSummary: prevSummary,
              visionProfile: cloudProfile,
              bypassCache,
            }),
          });

          const payload = (await res.json()) as {
            analysis?: DlsAnalysisResult;
            modelUsed?: string;
            cacheHit?: boolean;
            latencyMs?: number;
            payloadKb?: number;
            error?: string;
          };

          if (runSequenceIdRef.current !== seqId) return;

          if (!res.ok || !payload.analysis) {
            throw new Error(
              payload.error || "Unable to segment this frame right now."
            );
          }

          const roundTripMs = Math.max(
            1,
            Math.round(performance.now() - clientStart)
          );
          analysisCacheRef.current.set(cacheKey, payload.analysis);
          workingFrames = workingFrames.map((f, idx) =>
            idx === i
              ? {
                  ...f,
                  status: "done",
                  analysis: payload.analysis!,
                  error: undefined,
                }
              : f
          );
          setFrames(workingFrames);
          setOptimizationStats((s) => ({
            ...s,
            lastSource: payload.cacheHit
              ? "Server Cache"
              : payload.modelUsed === "gemini-3.1-flash-lite"
                ? "Cloud Flash-Lite"
                : "Cloud Gemini 4",
            lastLatencyMs: payload.latencyMs ?? roundTripMs,
            lastPayloadKb: payload.payloadKb ?? uploadPayload.payloadKb,
            cloudRuns: payload.cacheHit ? s.cloudRuns : s.cloudRuns + 1,
            skippedOrCached: payload.cacheHit
              ? s.skippedOrCached + 1
              : s.skippedOrCached,
          }));

          if (payload.analysis.isValidGameplay) {
            prevAnalysis = payload.analysis;
            prevSummary = buildBaselineSummaryText(payload.analysis);
          }
        } catch (err: unknown) {
          if (runSequenceIdRef.current !== seqId) return;
          const msg =
            err instanceof Error
              ? err.message
              : "Something went wrong while segmenting the frame.";
          workingFrames = workingFrames.map((f, idx) =>
            idx === i ? { ...f, status: "error", error: msg } : f
          );
          setFrames(workingFrames);
          setErrorMessage(msg);
          break;
        }
      }

      if (runSequenceIdRef.current !== seqId) return;

      setIsAnalyzing(false);
      setAnalyzingProgressLabel(null);

      // Save session if at least one valid gameplay frame was segmented
      const validSnaps: SavedFrameSnapshot[] = workingFrames
        .filter((f) => f.status === "done" && f.analysis?.isValidGameplay)
        .map((f) => ({
          id: f.id,
          frameIndex: f.frameIndex,
          timestampLabel: f.timestampLabel,
          title: f.title,
          thumbnailDataUrl: f.thumbnailDataUrl,
          result: f.analysis!,
        }));

      if (validSnaps.length > 0) {
        const primarySnap = validSnaps[0];
        const entry: SavedAnalysis = {
          id: `${Date.now()}`,
          profileId: activeProfile.id,
          createdAt: new Date().toISOString(),
          title:
            validSnaps.length > 1
              ? `${title} (${validSnaps.length} frames)`
              : title,
          thumbnailDataUrl: primarySnap.thumbnailDataUrl,
          hints: customHints,
          result: primarySnap.result,
          frames: validSnaps,
        };
        setActiveSessionId(entry.id);
        saveLastSessionForProfile(activeProfile.id, entry);
        setHistory((prev) => [entry, ...prev].slice(0, 16));
      }
    },
    [activeProfile.id, cloudProfile, processingMode]
  );

  const handleFilesSelected = useCallback(
    async (fileList: FileList | File[], appendMode = false) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;

      setErrorMessage(null);
      setActiveTab("analyze");

      try {
        let newEntries: FrameEntry[] = [];
        let titleLabel = "Match Sequence";

        const videoFile = files.find((f) => f.type.startsWith("video/"));
        if (videoFile) {
          setIsAnalyzing(true);
          setAnalyzingProgressLabel("Extracting gameplay frames from video...");
          const extracted = await extractVideoFrames(videoFile, 6);
          titleLabel =
            videoFile.name.replace(/\.[^/.]+$/, "") || "Gameplay Clip";
          newEntries = extracted.map((ef, idx) => ({
            id: `frame-${Date.now()}-${idx}`,
            frameIndex: appendMode ? frames.length + idx : idx,
            timestampLabel: ef.timestampLabel,
            title: titleLabel,
            dataUrl: ef.dataUrl,
            base64: ef.base64,
            mimeType: ef.mimeType,
            thumbnailDataUrl: ef.thumbnailDataUrl,
            status: "pending",
            analysis: null,
          }));
        } else {
          const imageFiles = files.filter((f) => f.type.startsWith("image/"));
          if (imageFiles.length === 0) {
            throw new Error(
              "Please choose screenshot images (PNG/JPG/WebP) or a gameplay video (MP4/WebM)."
            );
          }

          const preparedList = await Promise.all(
            imageFiles.slice(0, 8).map((f) => prepareImageFile(f))
          );
          titleLabel =
            imageFiles.length === 1
              ? imageFiles[0].name.replace(/\.[^/.]+$/, "") || "Match Screenshot"
              : `${imageFiles[0].name.replace(/\.[^/.]+$/, "")} +${imageFiles.length - 1}`;

          newEntries = preparedList.map((prep, idx) => ({
            id: `frame-${Date.now()}-${idx}`,
            frameIndex: appendMode ? frames.length + idx : idx,
            timestampLabel: `Frame ${(appendMode ? frames.length : 0) + idx + 1}`,
            title:
              imageFiles[idx]?.name.replace(/\.[^/.]+$/, "") ||
              `Frame ${idx + 1}`,
            dataUrl: prep.dataUrl,
            base64: prep.base64,
            mimeType: prep.mimeType,
            thumbnailDataUrl: prep.thumbnailDataUrl,
            status: "pending",
            analysis: null,
          }));
        }

        const combined = appendMode ? [...frames, ...newEntries] : newEntries;
        const startIdx = appendMode ? frames.length : 0;

        setFrames(combined);
        setActiveFrameIndex(startIdx);
        if (!appendMode) {
          setCurrentTitle(titleLabel);
        }

        const effectiveHints: AnalyzeRequestHint = lockedTeamKit.locked
          ? { ...hints, ourTeamColorHint: lockedTeamKit.label }
          : hints;
        if (lockedTeamKit.locked && hints.ourTeamColorHint !== lockedTeamKit.label) {
          setHints(effectiveHints);
        }

        await segmentFramesSequence(
          combined,
          appendMode ? currentTitle : titleLabel,
          effectiveHints,
          false,
          startIdx
        );
      } catch (err: unknown) {
        setIsAnalyzing(false);
        setAnalyzingProgressLabel(null);
        setErrorMessage(
          err instanceof Error
            ? err.message
            : "Failed to process the selected media."
        );
      }
    },
    [currentTitle, frames, hints, lockedTeamKit.label, lockedTeamKit.locked, segmentFramesSequence]
  );

  const handleSampleClick = useCallback(
    async (sample: SampleMatch) => {
      setErrorMessage(null);
      setActiveTab("analyze");
      try {
        const prepared = await prepareImageFromUrl(sample.imageUrl);
        const sampleHints: AnalyzeRequestHint = {
          ourTeamColorHint: sample.ourTeamColorHint,
          attackDirectionHint: sample.attackDirectionHint,
        };
        const entry: FrameEntry = {
          id: `sample-${sample.id}-${Date.now()}`,
          frameIndex: 0,
          timestampLabel: "Sample 1",
          title: sample.title,
          dataUrl: prepared.dataUrl,
          base64: prepared.base64,
          mimeType: prepared.mimeType,
          thumbnailDataUrl: prepared.thumbnailDataUrl,
          status: "pending",
          analysis: null,
        };
        setFrames([entry]);
        setActiveFrameIndex(0);
        setCurrentTitle(sample.title);
        setHints(sampleHints);
        await segmentFramesSequence([entry], sample.title, sampleHints);
      } catch (err: unknown) {
        setErrorMessage(
          err instanceof Error ? err.message : "Failed to load sample screenshot."
        );
      }
    },
    [segmentFramesSequence]
  );

  const handleRunSampleBaselineSequence = useCallback(async () => {
    setErrorMessage(null);
    setActiveTab("analyze");
    try {
      const preparedAll = await Promise.all(
        SAMPLE_MATCHES.map((s) => prepareImageFromUrl(s.imageUrl))
      );
      const seqFrames: FrameEntry[] = SAMPLE_MATCHES.map((sample, idx) => ({
        id: `sample-seq-${sample.id}-${Date.now()}`,
        frameIndex: idx,
        timestampLabel: `00:0${idx * 2}.0`,
        title: sample.title,
        dataUrl: preparedAll[idx].dataUrl,
        base64: preparedAll[idx].base64,
        mimeType: preparedAll[idx].mimeType,
        thumbnailDataUrl: preparedAll[idx].thumbnailDataUrl,
        status: "pending",
        analysis: null,
      }));
      const seqHints: AnalyzeRequestHint = {
        ourTeamColorHint: "Red & White",
        attackDirectionHint: "auto",
      };
      setFrames(seqFrames);
      setActiveFrameIndex(0);
      setCurrentTitle("DLS 3-Frame Visual Baseline");
      setHints(seqHints);
      await segmentFramesSequence(
        seqFrames,
        "DLS 3-Frame Visual Baseline",
        seqHints
      );
    } catch (err: unknown) {
      setErrorMessage(
        err instanceof Error ? err.message : "Failed to load sample sequence."
      );
    }
  }, [segmentFramesSequence]);

  const handleReanalyze = useCallback(async () => {
    if (frames.length === 0) return;
    const effectiveHints: AnalyzeRequestHint = lockedTeamKit.locked
      ? { ...hints, ourTeamColorHint: lockedTeamKit.label }
      : hints;
    await segmentFramesSequence(frames, currentTitle, effectiveHints, true, 0);
  }, [frames, currentTitle, hints, lockedTeamKit.label, lockedTeamKit.locked, segmentFramesSequence]);

  const handleSelectSaved = useCallback(
    (item: SavedAnalysis) => {
      applySessionContext(item);
      setErrorMessage(null);
      setActiveTab("analyze");
    },
    [applySessionContext]
  );

  const handleDeleteSaved = useCallback(
    (id: string) => {
      setHistory((prev) => prev.filter((item) => item.id !== id));
      if (activeSessionId === id) {
        saveLastSessionForProfile(activeProfile.id, null);
        setActiveSessionId(null);
      }
    },
    [activeProfile.id, activeSessionId]
  );

  const handleClearProfileHistory = useCallback(() => {
    setHistory((prev) =>
      prev.filter((item) => item.profileId !== activeProfile.id)
    );
    saveLastSessionForProfile(activeProfile.id, null);
    setActiveSessionId(null);
  }, [activeProfile.id]);

  const triggerUpload = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const triggerAppendFrames = useCallback(() => {
    appendFramesInputRef.current?.click();
  }, []);

  const scrollToSamples = useCallback(() => {
    setActiveTab("analyze");
    setTimeout(() => {
      samplesSectionRef.current?.scrollIntoView({ behavior: "smooth" });
    }, 50);
  }, []);

  const handleIncomingBridgeFrame = useCallback(
    (payload: {
      dataUrl: string;
      capturedAt: string;
      device: BridgeDeviceState;
    }) => {
      const base64 = payload.dataUrl.split(",")[1] || "";
      const timeLabel = payload.capturedAt.slice(11, 19) || "Live";
      const entry: FrameEntry = {
        id: `bridge-${Date.now()}`,
        frameIndex: 0,
        timestampLabel: timeLabel,
        title: payload.device.deviceName || "MediaProjection Stream",
        dataUrl: payload.dataUrl,
        base64,
        mimeType: "image/jpeg",
        thumbnailDataUrl: payload.dataUrl,
        status: "analyzing",
        analysis: null,
      };
      setIsPlayingSequence(false);
      setCurrentTitle(payload.device.deviceName || "MediaProjection Stream");
      setFrames((prev) => {
        const next = [...prev.slice(-7), entry].map((f, idx) => ({
          ...f,
          frameIndex: idx,
        }));
        setActiveFrameIndex(next.length - 1);
        return next;
      });
    },
    []
  );

  const handleIncomingBridgeAnalysis = useCallback(
    (payload: {
      dataUrl: string;
      analysis: DlsAnalysisResult;
      plan: GesturePlan | null;
      device: BridgeDeviceState;
    }) => {
      const base64 = payload.dataUrl.split(",")[1] || "";
      setFrames((prev) => {
        if (prev.length === 0) {
          const entry: FrameEntry = {
            id: `bridge-${Date.now()}`,
            frameIndex: 0,
            timestampLabel: new Date().toISOString().slice(11, 19),
            title: payload.device.deviceName || "MediaProjection Stream",
            dataUrl: payload.dataUrl,
            base64,
            mimeType: "image/jpeg",
            thumbnailDataUrl: payload.dataUrl,
            status: "done",
            analysis: payload.analysis,
          };
          setActiveFrameIndex(0);
          return [entry];
        }
        const next = [...prev];
        const lastIdx = next.length - 1;
        next[lastIdx] = {
          ...next[lastIdx],
          dataUrl: payload.dataUrl,
          base64,
          thumbnailDataUrl: payload.dataUrl,
          status: "done",
          analysis: payload.analysis,
        };
        setActiveFrameIndex(lastIdx);
        return next;
      });
      if (payload.plan) {
        setActiveGesturePlan(payload.plan);
      }
    },
    []
  );

  const handleDispatchToAndroid = useCallback(
    async (plan: GesturePlan) => {
      if (!bridgeToken) {
        throw new Error("Bridge pairing token unavailable.");
      }
      const res = await fetch("/api/bridge/command", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${bridgeToken}`,
        },
        body: JSON.stringify({ plan }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || "Failed to enqueue gesture command.");
      }
    },
    [bridgeToken]
  );

  const primaryActionMeta =
    analysis && analysis.isValidGameplay
      ? PRIMARY_ACTION_DISPLAY[analysis.recommendation.action] ||
        PRIMARY_ACTION_DISPLAY.PASS
      : null;

  return (
    <div
      className="min-h-screen flex flex-col bg-[#F5F7F6] text-slate-900 pb-20 lg:pb-10"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          void handleFilesSelected(e.dataTransfer.files, false);
        }
      }}
    >
      {/* Hidden File Inputs (Multi-frame Screenshots & Gameplay Video) */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleFilesSelected(e.target.files, false);
          }
          e.target.value = "";
        }}
      />
      <input
        ref={appendFramesInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleFilesSelected(e.target.files, true);
          }
          e.target.value = "";
        }}
      />

      {/* Sticky Top Bar (3-zone contract) */}
      <header className="sticky top-0 z-30 h-13 lg:h-16 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab("analyze");
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            DLS AI Assistant
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <button
              type="button"
              onClick={() => setActiveTab("analyze")}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === "analyze"
                  ? "border-emerald-700 text-slate-900"
                  : "border-transparent hover:text-slate-900"
              }`}
            >
              Analyze Match
            </button>
            <button
              type="button"
              onClick={scrollToSamples}
              className="py-1 border-b-2 border-transparent hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sample Matches
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("history")}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === "history"
                  ? "border-emerald-700 text-slate-900"
                  : "border-transparent hover:text-slate-900"
              }`}
            >
              {activeProfile.name} ({profileHistory.length})
            </button>
            <button
              type="button"
              onClick={() => setIsExportModalOpen(true)}
              className="py-1 border-b-2 border-transparent hover:text-emerald-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
            >
              <FileArchive className="w-3.5 h-3.5" />
              <span>Export ZIP</span>
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={triggerUpload}
              className="min-h-[40px] lg:min-h-[44px] px-3.5 sm:px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 active:scale-[0.98] text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>Upload Frames / Video</span>
            </button>
          </div>
        </div>
      </header>

      {/* Drag & Drop Backdrop */}
      {isDragging && (
        <div className="fixed inset-0 z-50 bg-emerald-950/75 backdrop-blur-xs flex items-center justify-center p-6 pointer-events-none">
          <div className="bg-white rounded-3xl p-8 max-w-sm w-full text-center space-y-2 shadow-xl">
            <ImagePlus className="w-10 h-10 text-emerald-700 mx-auto" />
            <p className="text-lg font-bold text-slate-900">
              Drop DLS Frames or Video Here
            </p>
            <p className="text-sm text-slate-600 font-bengali">
              ছেড়ে দিন — প্রতিটি ফ্রেমে পিচ, বল ও খেলোয়াড়ের বক্স সেগমেন্ট শুরু হবে
            </p>
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <main
        id="top"
        className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-5 lg:py-8"
      >
        {errorMessage && (
          <div
            role="alert"
            className="mb-5 bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="space-y-0.5 max-w-2xl">
              <p className="text-sm font-semibold text-rose-900">
                Analysis Unavailable
              </p>
              <p className="text-sm text-rose-800">{errorMessage}</p>
            </div>
            {frames.length > 0 && (
              <button
                type="button"
                onClick={handleReanalyze}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-rose-900 text-white text-xs font-semibold hover:bg-rose-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Retry Analysis
              </button>
            )}
          </div>
        )}

        {/* History & Profile Session View */}
        {activeTab === "history" ? (
          <section className="space-y-6">
            {/* Profile Management Card */}
            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700 shrink-0">
                    <User className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h1 className="text-xl sm:text-2xl font-bold text-slate-900 truncate">
                      {activeProfile.name}
                    </h1>
                    <p className="text-xs sm:text-sm text-slate-500 truncate tabular-nums">
                      {activeProfile.clubName} · {profileHistory.length} saved{" "}
                      {profileHistory.length === 1 ? "analysis" : "analyses"}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Switch active profile"
                    value={activeProfile.id}
                    onChange={(e) => handleSwitchProfile(e.target.value)}
                    className="min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    {profiles.map((prof) => (
                      <option key={prof.id} value={prof.id}>
                        {prof.name} ({prof.clubName})
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    onClick={() => {
                      setProfileNameDraft(activeProfile.name);
                      setClubNameDraft(activeProfile.clubName);
                      setEditingProfile((v) => !v);
                    }}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit Profile</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCreateProfile}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Profile</span>
                  </button>
                </div>
              </div>

              {editingProfile && (
                <div className="pt-4 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600">
                      Profile Name
                    </span>
                    <input
                      type="text"
                      value={profileNameDraft}
                      onChange={(e) => setProfileNameDraft(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600">
                      DLS Club Name
                    </span>
                    <input
                      type="text"
                      value={clubNameDraft}
                      onChange={(e) => setClubNameDraft(e.target.value)}
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={handleSaveProfileDetails}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Check className="w-4 h-4" />
                    <span>Save Profile</span>
                  </button>
                </div>
              )}
            </div>

            {/* Session History Header */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Saved Session History
                </h2>
                <p className="text-sm text-slate-600 font-bengali mt-0.5">
                  আপনার প্রোফাইলের সংরক্ষিত বিশ্লেষণ — যেকোনো কার্ডে ট্যাপ করলে পুরো ম্যাচ কনটেক্সটসহ আবার খুলবে
                </p>
              </div>
              {profileHistory.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearProfileHistory}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Clear Profile History
                </button>
              )}
            </div>

            {profileHistory.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
                <History className="w-8 h-8 text-slate-400 mx-auto" />
                <div className="space-y-1">
                  <p className="text-base font-semibold text-slate-900">
                    No saved analyses for {activeProfile.name}
                  </p>
                  <p className="text-sm text-slate-600 font-bengali">
                    যেকোনো DLS স্ক্রিনশট বা ভিডিও আপলোড করলে আপনার প্রোফাইলে ফুল কনটেক্সটসহ সংরক্ষিত থাকবে।
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab("analyze")}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 transition-colors whitespace-nowrap cursor-pointer"
                >
                  Analyze a Screenshot
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {profileHistory.map((item) => {
                  const isCurrent = item.id === activeSessionId;
                  const frameCount = item.frames?.length ?? 1;
                  return (
                    <div
                      key={item.id}
                      className={`bg-white border rounded-2xl overflow-hidden flex flex-col ${
                        isCurrent ? "border-emerald-600" : "border-slate-200"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectSaved(item)}
                        className="text-left flex-1 cursor-pointer hover:bg-slate-50/60 transition-colors"
                      >
                        <div className="aspect-video bg-slate-900 overflow-hidden">
                          <img
                            src={item.thumbnailDataUrl}
                            alt={item.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="p-4 space-y-1.5">
                          <div className="text-xs text-slate-500 tabular-nums">
                            {item.result.recommendation.action.replace("_", " ")} ·{" "}
                            {frameCount} {frameCount === 1 ? "frame" : "frames"} ·{" "}
                            {formatTimeLabel(item.createdAt)}
                          </div>
                          <h3 className="text-base font-semibold text-slate-900 font-bengali">
                            {item.result.recommendation.actionLabelBn}
                          </h3>
                          <p className="text-xs text-slate-600 line-clamp-2 font-bengali">
                            {item.result.recommendation.explanationBn}
                          </p>
                        </div>
                      </button>
                      <div className="px-4 py-2.5 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                        <span className="truncate">
                          {item.title}
                          {isCurrent ? " · Active" : ""}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteSaved(item.id)}
                          aria-label={`Delete ${item.title}`}
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center text-slate-400 hover:text-rose-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          <>
            {/* Analyze & Pitch Map Views */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
            {/* Left Column: Vision Canvas + Prominent Primary Decision + Controls + Samples */}
            <div
              className={`lg:col-span-7 space-y-5 ${
                activeTab === "pitch" ? "hidden lg:block" : "block"
              }`}
            >
              {/* Intro Header + Active Profile Context */}
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div className="space-y-1">
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 text-balance">
                    Dream League Soccer Tactical AI
                  </h1>
                  <p className="text-sm sm:text-base text-slate-600 font-bengali leading-relaxed">
                    DLS স্ক্রিনশট বা গেমপ্লে ভিডিও আপলোড করুন — প্রতিটি ফ্রেমে পিচ, বল ও খেলোয়াড়ের বাউন্ডিং বক্স সেগমেন্ট করে সঠিক সিদ্ধান্ত বাংলায় দেবে।
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setIsExportModalOpen(true)}
                    className="lg:hidden text-xs font-medium text-emerald-700 hover:text-emerald-800 inline-flex items-center gap-1 py-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <FileArchive className="w-3.5 h-3.5" />
                    <span>Export ZIP</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("history")}
                    className="text-xs font-medium text-slate-600 hover:text-emerald-700 inline-flex items-center gap-1.5 py-1 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <User className="w-3.5 h-3.5" />
                    <span>
                      {activeProfile.name} · {profileHistory.length} saved
                    </span>
                  </button>
                </div>
              </div>

              {/* Screenshot Vision & Segmentation Canvas */}
              <TacticalCanvas
                imageSrc={activeFrame?.dataUrl || null}
                analysis={analysis}
                previousAnalysis={previousAnalysis}
                isAnalyzing={isAnalyzing}
                onTriggerUpload={triggerUpload}
                onAddFrames={triggerAppendFrames}
                frames={frames}
                activeFrameIndex={activeFrameIndex}
                onSelectFrame={(idx) => {
                  setIsPlayingSequence(false);
                  setActiveFrameIndex(idx);
                  setSelectedPlayerId(null);
                }}
                isPlayingSequence={isPlayingSequence}
                onTogglePlaySequence={() => setIsPlayingSequence((v) => !v)}
                baselineSummary={baselineSummary}
                selectedPlayerId={selectedPlayerId}
                onSelectPlayer={setSelectedPlayerId}
                analyzingProgressLabel={analyzingProgressLabel}
                engineVector={
                  showEngineVectorOnCanvas && engineEvaluation
                    ? {
                        action: engineEvaluation.primaryAction,
                        ...engineEvaluation.targetCoordinates,
                      }
                    : null
                }
                surfaceRef={canvasSurfaceRef}
                showTouchHud={showTouchHud}
                gesturePlan={activeGesturePlan}
                liveTouchCursors={liveTouchCursors}
                gestureReactionState={gestureReactionState}
              />

              {/* Prominent Primary Tactical Recommendation directly below Canvas & Baseline */}
              {analysis && analysis.isValidGameplay && primaryActionMeta && (
                <section
                  aria-label="Primary tactical recommendation"
                  className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="text-xs font-medium text-slate-500 tabular-nums">
                      Primary Tactical Recommendation ·{" "}
                      {analysis.recommendation.confidence}% confidence ·{" "}
                      {analysis.ball.pitchZone}
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <span
                        className={`font-display text-4xl sm:text-5xl font-bold tracking-tight leading-none ${primaryActionMeta.text}`}
                      >
                        {primaryActionMeta.word}
                      </span>
                      <span className="text-xl sm:text-2xl font-bold text-slate-900 font-bengali">
                        {analysis.recommendation.actionLabelBn}
                      </span>
                    </div>
                    <p className="text-sm text-slate-600 pt-0.5">
                      DLS Control: {analysis.recommendation.dlsButtonHint}
                    </p>
                  </div>

                  <div
                    className={`w-14 h-14 sm:w-16 sm:h-16 rounded-2xl border flex items-center justify-center shrink-0 ${primaryActionMeta.surface} ${primaryActionMeta.text} ${primaryActionMeta.border}`}
                  >
                    <primaryActionMeta.Icon className="w-7 h-7 sm:w-8 sm:h-8" />
                  </div>
                </section>
              )}

              {/* Action & Team Context Toolbar */}
              <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-4">
                {/* Saved Permanent Team Kit Lock Strip */}
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={lockedTeamKit.kitImageUrl}
                      alt="Saved Team Jersey — Sky Cyan Camo & White Shorts"
                      className="w-11 h-14 rounded-xl object-cover object-top border border-slate-200 bg-slate-100 shrink-0"
                    />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                          Saved My Team Kit · {lockedTeamKit.label}
                        </span>
                      </div>
                      <p className="text-[11px] sm:text-xs text-slate-600 font-bengali">
                        {lockedTeamKit.locked
                          ? "লক সক্রিয় — লাইট স্কাই সায়ান ক্যামো জার্সি ও সাদা শর্টস সবসময় আপনার টিম হিসেবে শনাক্ত হবে (কখনো অন্য টিমকে আপনার টিম ধরবে না)"
                          : "কিট লক বন্ধ আছে — ম্যানুয়ালি যেকোনো জার্সির রঙ নির্বাচন করা যাবে"}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      setLockedTeamKit((prev) => {
                        const nextLocked = !prev.locked;
                        if (nextLocked) {
                          setHints((h) => ({
                            ...h,
                            ourTeamColorHint: prev.label,
                          }));
                        }
                        return { ...prev, locked: nextLocked };
                      })
                    }
                    className={`min-h-[38px] px-3.5 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      lockedTeamKit.locked
                        ? "border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800"
                        : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                    }`}
                  >
                    {lockedTeamKit.locked ? (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        <span>Locked to My Team</span>
                      </>
                    ) : (
                      <>
                        <Unlock className="w-3.5 h-3.5" />
                        <span>Lock My Kit</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600">
                      Vision Engine Mode
                    </span>
                    <select
                      aria-label="Vision Engine Mode"
                      value={processingMode}
                      onChange={(e) =>
                        setProcessingMode(e.target.value as ProcessingMode)
                      }
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      <option value="hybrid_local_cloud">
                        Hybrid (Local CV + Cloud)
                      </option>
                      <option value="local_only">
                        Local CV Only (&lt;25ms)
                      </option>
                      <option value="cloud_optimized">
                        Cloud Optimized (Cache)
                      </option>
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600">
                      Cloud Latency Profile
                    </span>
                    <select
                      aria-label="Cloud Latency Profile"
                      value={cloudProfile}
                      disabled={processingMode === "local_only"}
                      onChange={(e) =>
                        setCloudProfile(e.target.value as CloudVisionProfile)
                      }
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm text-slate-900 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      <option value="fast_realtime">
                        Fast Realtime (768px · Lite)
                      </option>
                      <option value="deep_coaching">
                        Deep Coaching (1280px · Full)
                      </option>
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600">
                      Our Jersey Color {lockedTeamKit.locked ? "(Locked)" : ""}
                    </span>
                    <select
                      value={
                        lockedTeamKit.locked
                          ? lockedTeamKit.label
                          : hints.ourTeamColorHint
                      }
                      disabled={lockedTeamKit.locked}
                      onChange={(e) =>
                        setHints((prev) => ({
                          ...prev,
                          ourTeamColorHint: e.target.value,
                        }))
                      }
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm text-slate-900 disabled:opacity-75 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      {TEAM_COLOR_OPTIONS.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt === "auto" ? "Auto-Detect Jersey" : opt}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-600">
                      Attacking Direction
                    </span>
                    <select
                      value={hints.attackDirectionHint}
                      onChange={(e) =>
                        setHints((prev) => ({
                          ...prev,
                          attackDirectionHint: e.target.value as
                            | "auto"
                            | "left_to_right"
                            | "right_to_left",
                        }))
                      }
                      className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs sm:text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      <option value="auto">Auto-Detect Direction</option>
                      <option value="left_to_right">
                        Left to Right →
                      </option>
                      <option value="right_to_left">
                        ← Right to Left
                      </option>
                    </select>
                  </label>
                </div>

                {optimizationStats.lastSource !== "—" && (
                  <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                    <div>
                      Engine:{" "}
                      <span className="font-semibold text-slate-900">
                        {optimizationStats.lastSource}
                      </span>{" "}
                      · Latency:{" "}
                      <span className="font-semibold text-emerald-700">
                        {optimizationStats.lastLatencyMs}ms
                      </span>
                      {optimizationStats.lastPayloadKb > 0
                        ? ` · Upload: ${optimizationStats.lastPayloadKb} KB`
                        : " · Upload: 0 KB (on-device)"}
                    </div>
                    <div>
                      Local runs:{" "}
                      <span className="font-semibold text-slate-900">
                        {optimizationStats.localRuns}
                      </span>{" "}
                      · Cloud calls:{" "}
                      <span className="font-semibold text-slate-900">
                        {optimizationStats.cloudRuns}
                      </span>{" "}
                      · Cache/Skip saved:{" "}
                      <span className="font-semibold text-emerald-700">
                        {optimizationStats.skippedOrCached}
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={triggerUpload}
                    className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap cursor-pointer"
                  >
                    <Camera className="w-4 h-4 shrink-0" />
                    <span>
                      {frames.length > 0
                        ? "Upload New Frames / Video"
                        : "Choose Screenshots or Video"}
                    </span>
                  </button>

                  {frames.length > 0 && (
                    <button
                      type="button"
                      disabled={isAnalyzing}
                      onClick={handleReanalyze}
                      className="min-h-[48px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-slate-900 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-4 h-4 shrink-0 ${
                          isAnalyzing ? "animate-spin" : ""
                        }`}
                      />
                      <span>
                        {frames.length > 1 ? "Re-segment All" : "Re-analyze"}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Sample Gameplay Scenarios */}
              <div ref={samplesSectionRef} className="space-y-3 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">
                      Try Sample DLS Scenarios
                    </h2>
                    <span className="text-xs text-slate-500 font-bengali">
                      একটি ফ্রেম বা পুরো ৩-ফ্রেম সিকোয়েন্স সেগমেন্ট করে দেখুন
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => void handleRunSampleBaselineSequence()}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Film className="w-3.5 h-3.5" />
                    <span>Segment All 3 Frames (Baseline)</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {SAMPLE_MATCHES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      disabled={isAnalyzing}
                      onClick={() => void handleSampleClick(sample)}
                      className="group bg-white border border-slate-200 hover:border-emerald-600 rounded-2xl overflow-hidden text-left transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      <div className="aspect-video bg-slate-900 overflow-hidden">
                        <img
                          src={sample.imageUrl}
                          alt={sample.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                        />
                      </div>
                      <div className="p-3 space-y-0.5">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {sample.title}
                        </p>
                        <p className="text-xs text-emerald-800 font-bengali truncate">
                          {sample.titleBn}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Right Column: Bengali Coaching Brief & 2D Pitch Map */}
            <div className="lg:col-span-5 space-y-5">
              {analysis ? (
                <>
                  <div
                    className={
                      activeTab === "pitch" ? "hidden lg:block" : "block"
                    }
                  >
                    <RecommendationPanel analysis={analysis} />
                  </div>
                  {analysis.isValidGameplay && (
                    <div
                      className={
                        activeTab === "pitch" ? "block" : "hidden lg:block"
                      }
                    >
                      <MiniPitchRadar
                        analysis={analysis}
                        previousAnalysis={previousAnalysis}
                        frames={frames}
                        activeFrameIndex={activeFrameIndex}
                        selectedPlayerId={selectedPlayerId}
                        onSelectPlayer={setSelectedPlayerId}
                      />
                    </div>
                  )}
                  {analysis.isValidGameplay && activeTab === "analyze" && (
                    <button
                      type="button"
                      onClick={() => setActiveTab("pitch")}
                      className="lg:hidden w-full min-h-[48px] px-4 py-3 rounded-2xl border border-slate-200 bg-white text-slate-900 text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <MapIcon className="w-4 h-4 text-emerald-700" />
                      <span>View 2D Pitch Map & Player Boxes</span>
                    </button>
                  )}
                </>
              ) : (
                <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                    <Sparkles className="w-5 h-5" />
                  </div>

                  <div className="space-y-2">
                    <h2 className="text-lg font-bold text-slate-900">
                      How DLS Visual Baseline Works
                    </h2>
                    <p className="text-sm text-slate-600 leading-relaxed">
                      Upload a screenshot, multiple frames, or a gameplay video clip. Every frame is segmented for pitch boundaries, football coordinates, and full-body player bounding boxes.
                    </p>
                  </div>

                  <ol className="space-y-3 text-sm text-slate-700 font-bengali leading-relaxed border-t border-slate-100 pt-4">
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-800 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                        ১
                      </span>
                      <span>
                        Dream League Soccer ম্যাচের স্ক্রিনশট, একাধিক ফ্রেম বা ভিডিও ক্লিপ আপলোড করুন অথবা নিচের স্যাম্পল বাছাই করুন।
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-800 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                        ২
                      </span>
                      <span>
                        AI Vision প্রতিটি ফ্রেমে খেলার পিচ, বলের বাউন্ডিং বক্স এবং সব খেলোয়াড়ের অবস্থান চিহ্নিত করে ভিজ্যুয়াল বেসলাইন তৈরি করবে।
                      </span>
                    </li>
                    <li className="flex items-start gap-2.5">
                      <span className="w-5 h-5 rounded-md bg-slate-100 text-slate-800 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 tabular-nums">
                        ৩
                      </span>
                      <span>
                        প্রতিটি ফ্রেম ও তার সেগমেন্টেশন ফলাফল আপনার প্রোফাইলে স্বয়ংক্রিয়ভাবে সংরক্ষিত থাকবে।
                      </span>
                    </li>
                  </ol>
                </div>
              )}
            </div>
          </div>

          {analysis && analysis.isValidGameplay && (
            <div className="mt-6 space-y-6">
              <DecisionEnginePanel
                analysis={analysis}
                previousAnalysis={previousAnalysis}
                frames={frames}
                activeFrameIndex={activeFrameIndex}
                onSelectFrame={(idx) => {
                  setIsPlayingSequence(false);
                  setActiveFrameIndex(idx);
                  setSelectedPlayerId(null);
                }}
                strategy={tacticalStrategy}
                onChangeStrategy={setTacticalStrategy}
                showEngineVectorOnCanvas={showEngineVectorOnCanvas}
                onToggleEngineVector={() =>
                  setShowEngineVectorOnCanvas((v) => !v)
                }
                onSelectPlayer={setSelectedPlayerId}
              />
              {engineEvaluation && (
                <GestureSimulatorPanel
                  analysis={analysis}
                  engineEvaluation={engineEvaluation}
                  surfaceRef={canvasSurfaceRef}
                  showTouchHud={showTouchHud}
                  onToggleTouchHud={() => setShowTouchHud((v) => !v)}
                  autoExecuteOnFrame={autoExecuteOnFrame}
                  onToggleAutoExecute={() => setAutoExecuteOnFrame((v) => !v)}
                  frameExecutionKey={`${activeFrame?.id || "none"}-${activeFrameIndex}`}
                  onLiveCursorsChange={setLiveTouchCursors}
                  onActivePlanChange={setActiveGesturePlan}
                  onReactionWaitChange={setGestureReactionState}
                  bridgeToken={bridgeToken}
                  onDispatchToAndroid={handleDispatchToAndroid}
                />
              )}
              <GameStateMatrixPanel
                analysis={analysis}
                previousAnalysis={previousAnalysis}
                frames={frames}
                activeFrameIndex={activeFrameIndex}
                onSelectFrame={(idx) => {
                  setIsPlayingSequence(false);
                  setActiveFrameIndex(idx);
                  setSelectedPlayerId(null);
                }}
                selectedPlayerId={selectedPlayerId}
                onSelectPlayer={setSelectedPlayerId}
              />
            </div>
          )}

          <div className="mt-6">
            <AndroidBridgePanel
              activeFrameBase64={activeFrame?.base64 || null}
              activeFrameMimeType={activeFrame?.mimeType || null}
              processingMode={processingMode}
              cloudProfile={cloudProfile}
              ourTeamColorHint={
                lockedTeamKit.locked
                  ? lockedTeamKit.label
                  : hints.ourTeamColorHint
              }
              lockOurTeamKit={lockedTeamKit.locked}
              onChangeProcessingMode={setProcessingMode}
              onChangeCloudProfile={setCloudProfile}
              onMetricsUpdate={(m: BridgeOptimizationMetrics) => {
                setOptimizationStats((prev) => ({
                  ...prev,
                  lastSource:
                    m.lastInferenceSource === "local_cv"
                      ? "Local CV"
                      : m.lastInferenceSource === "cache"
                        ? "Server Cache"
                        : m.lastInferenceSource === "cloud_fast"
                          ? "Cloud Flash-Lite"
                          : m.lastInferenceSource === "cloud_deep"
                            ? "Cloud Gemini 4"
                            : prev.lastSource,
                  lastLatencyMs: m.lastInferenceMs || prev.lastLatencyMs,
                  lastPayloadKb: m.lastPayloadKb || prev.lastPayloadKb,
                  localRuns: m.localAnalysesCount,
                  cloudRuns: m.cloudCallsMade,
                  skippedOrCached:
                    m.cloudCacheHits +
                    m.framesSkippedUnchanged +
                    m.framesCoalescedBusy,
                }));
              }}
              onTokenChange={setBridgeToken}
              onIncomingBridgeFrame={handleIncomingBridgeFrame}
              onIncomingBridgeAnalysis={handleIncomingBridgeAnalysis}
              onOpenAndroidSource={() => setIsExportModalOpen(true)}
            />
          </div>
          </>
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (hidden on lg+) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 h-14 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-3 items-center"
      >
        <button
          type="button"
          onClick={() => setActiveTab("analyze")}
          className={`h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
            activeTab === "analyze"
              ? "text-emerald-700 font-semibold"
              : "text-slate-500"
          }`}
        >
          <Sparkles className="w-5 h-5" />
          <span>Analyze</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("pitch")}
          disabled={!analysis || !analysis.isValidGameplay}
          className={`h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors disabled:opacity-40 cursor-pointer ${
            activeTab === "pitch"
              ? "text-emerald-700 font-semibold"
              : "text-slate-500"
          }`}
        >
          <MapIcon className="w-5 h-5" />
          <span>Pitch Map</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("history")}
          className={`h-full flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors cursor-pointer ${
            activeTab === "history"
              ? "text-emerald-700 font-semibold"
              : "text-slate-500"
          }`}
        >
          <History className="w-5 h-5" />
          <span>History ({profileHistory.length})</span>
        </button>
      </nav>

      <ProjectExportModal
        isOpen={isExportModalOpen}
        onClose={() => setIsExportModalOpen(false)}
      />
    </div>
  );
}
