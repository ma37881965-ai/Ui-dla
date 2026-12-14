import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Code2,
  Copy,
  Monitor,
  RefreshCw,
  Send,
  Smartphone,
  Square,
  Wifi,
} from "lucide-react";
import type { DlsAnalysisResult } from "../types/dls";
import type { DecisionEngineResult } from "../utils/decisionEngine";
import type { GesturePlan } from "../utils/gestureSimulator";
import {
  computeFrameSignature,
  dHashHammingDistance,
  runLocalVisionDetection,
  type CloudVisionProfile,
  type ProcessingMode,
} from "../utils/localVisionDetector";

export interface BridgeDeviceState {
  deviceName: string;
  captureSource: "android_mediaprojection" | "desktop_display_capture" | "none";
  screenWidth: number;
  screenHeight: number;
  mediaProjectionActive: boolean;
  accessibilityServiceConnected: boolean;
  lastFrameAt: string | null;
  lastAccessibilityHeartbeatAt: string | null;
  framesReceived: number;
  commandsDispatched: number;
  commandsExecuted: number;
}

export interface BridgeOptimizationMetrics {
  cloudCallsMade: number;
  cloudCacheHits: number;
  framesSkippedUnchanged: number;
  framesCoalescedBusy: number;
  localAnalysesCount: number;
  avgCloudLatencyMs: number;
  avgLocalLatencyMs: number;
  lastInferenceMs: number;
  lastPayloadKb: number;
  lastModelUsed: string;
  lastInferenceSource: string | null;
}

export interface BridgeConfigState {
  autoAnalyze: boolean;
  autoDispatch: boolean;
  resolutionId: "2400x1080" | "1920x1080" | "1280x720";
  processingMode: ProcessingMode;
  cloudProfile: CloudVisionProfile;
}

export interface BridgeGestureCommand {
  commandId: string;
  createdAt: string;
  source: "auto" | "manual";
  status: "pending" | "fetched" | "executed" | "cancelled" | "failed";
  plan: GesturePlan;
  fetchedAt?: string;
  ackAt?: string;
  errorMessage?: string;
}

interface BridgeSessionSnapshot {
  token: string;
  device: BridgeDeviceState;
  config: BridgeConfigState;
  metrics?: BridgeOptimizationMetrics;
  commands: BridgeGestureCommand[];
  hasLatestFrame: boolean;
}

interface AndroidBridgePanelProps {
  activeFrameBase64?: string | null;
  activeFrameMimeType?: string | null;
  processingMode: ProcessingMode;
  cloudProfile: CloudVisionProfile;
  ourTeamColorHint?: string;
  lockOurTeamKit?: boolean;
  onChangeProcessingMode: (mode: ProcessingMode) => void;
  onChangeCloudProfile: (profile: CloudVisionProfile) => void;
  onMetricsUpdate?: (metrics: BridgeOptimizationMetrics) => void;
  onTokenChange: (token: string | null) => void;
  onIncomingBridgeFrame: (payload: {
    dataUrl: string;
    capturedAt: string;
    device: BridgeDeviceState;
  }) => void;
  onIncomingBridgeAnalysis: (payload: {
    dataUrl: string;
    analysis: DlsAnalysisResult;
    engine: DecisionEngineResult | null;
    plan: GesturePlan | null;
    device: BridgeDeviceState;
  }) => void;
  onOpenAndroidSource: () => void;
}

function formatClockTime(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "—";
  }
}

export default function AndroidBridgePanel({
  activeFrameBase64,
  activeFrameMimeType,
  processingMode,
  cloudProfile,
  ourTeamColorHint = "Sky Cyan Camo & White Shorts",
  lockOurTeamKit = true,
  onChangeProcessingMode,
  onChangeCloudProfile,
  onMetricsUpdate,
  onTokenChange,
  onIncomingBridgeFrame,
  onIncomingBridgeAnalysis,
  onOpenAndroidSource,
}: AndroidBridgePanelProps) {
  const [snapshot, setSnapshot] = useState<BridgeSessionSnapshot | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [copiedField, setCopiedField] = useState<"url" | "token" | null>(null);
  const [isRotating, setIsRotating] = useState(false);
  const [isStreamingDisplay, setIsStreamingDisplay] = useState(false);
  const [captureIntervalMs, setCaptureIntervalMs] = useState(1500);
  const [bridgeNote, setBridgeNote] = useState<string | null>(null);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [isSendingTestFrame, setIsSendingTestFrame] = useState(false);

  const displayStreamRef = useRef<MediaStream | null>(null);
  const displayVideoRef = useRef<HTMLVideoElement | null>(null);
  const captureTimerRef = useRef<number | null>(null);
  const tokenRef = useRef<string | null>(null);
  const lastDHashRef = useRef<string | null>(null);
  const lastLocalAnalysisRef = useRef<DlsAnalysisResult | null>(null);
  const streamTickRef = useRef<number>(0);
  const processingModeRef = useRef<ProcessingMode>(processingMode);
  const cloudProfileRef = useRef<CloudVisionProfile>(cloudProfile);
  const ourTeamColorHintRef = useRef<string>(ourTeamColorHint);
  const onFrameRef = useRef(onIncomingBridgeFrame);
  const onAnalysisRef = useRef(onIncomingBridgeAnalysis);
  const onMetricsRef = useRef(onMetricsUpdate);

  processingModeRef.current = processingMode;
  cloudProfileRef.current = cloudProfile;
  ourTeamColorHintRef.current = ourTeamColorHint;
  onFrameRef.current = onIncomingBridgeFrame;
  onAnalysisRef.current = onIncomingBridgeAnalysis;
  onMetricsRef.current = onMetricsUpdate;

  const syncToken = useCallback(
    (nextToken: string | null) => {
      tokenRef.current = nextToken;
      onTokenChange(nextToken);
    },
    [onTokenChange]
  );

  // Load bridge session & pairing token into memory
  useEffect(() => {
    let cancelled = false;
    const loadSession = async () => {
      try {
        const res = await fetch("/api/bridge/session");
        if (!res.ok) throw new Error("Unable to initialize bridge session.");
        const data = (await res.json()) as BridgeSessionSnapshot;
        if (!cancelled) {
          setSnapshot(data);
          syncToken(data.token);
          if (data.metrics) onMetricsRef.current?.(data.metrics);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setBridgeError(
            err instanceof Error ? err.message : "Bridge session unavailable."
          );
        }
      }
    };
    void loadSession();
    return () => {
      cancelled = true;
    };
  }, [syncToken]);

  // Subscribe to SSE stream for live MediaProjection frames & AccessibilityService acks
  useEffect(() => {
    const es = new EventSource("/api/bridge/stream");

    es.addEventListener("init", (e) => {
      try {
        const parsed = JSON.parse((e as MessageEvent).data) as {
          snapshot: BridgeSessionSnapshot;
        };
        setSnapshot(parsed.snapshot);
        syncToken(parsed.snapshot.token);
        if (parsed.snapshot.metrics) {
          onMetricsRef.current?.(parsed.snapshot.metrics);
        }
        setSseConnected(true);
      } catch {
        // ignore
      }
    });

    es.addEventListener("session", (e) => {
      try {
        const nextSnap = JSON.parse(
          (e as MessageEvent).data
        ) as BridgeSessionSnapshot;
        setSnapshot(nextSnap);
        syncToken(nextSnap.token);
      } catch {
        // ignore
      }
    });

    es.addEventListener("config", (e) => {
      try {
        const nextCfg = JSON.parse(
          (e as MessageEvent).data
        ) as BridgeConfigState;
        setSnapshot((prev) => (prev ? { ...prev, config: nextCfg } : prev));
      } catch {
        // ignore
      }
    });

    es.addEventListener("metrics", (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          metrics: BridgeOptimizationMetrics;
        };
        setSnapshot((prev) =>
          prev ? { ...prev, metrics: payload.metrics } : prev
        );
        onMetricsRef.current?.(payload.metrics);
      } catch {
        // ignore
      }
    });

    es.addEventListener("frame", (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          dataUrl: string;
          capturedAt: string;
          device: BridgeDeviceState;
        };
        setSnapshot((prev) =>
          prev ? { ...prev, device: payload.device, hasLatestFrame: true } : prev
        );
        onFrameRef.current(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener("analysis", (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          dataUrl: string;
          analysis: DlsAnalysisResult;
          engine: DecisionEngineResult | null;
          plan: GesturePlan | null;
          device: BridgeDeviceState;
          metrics?: BridgeOptimizationMetrics;
        };
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                device: payload.device,
                metrics: payload.metrics || prev.metrics,
              }
            : prev
        );
        if (payload.metrics) onMetricsRef.current?.(payload.metrics);
        onAnalysisRef.current(payload);
      } catch {
        // ignore
      }
    });

    es.addEventListener("command_queued", (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          command: BridgeGestureCommand;
          device: BridgeDeviceState;
        };
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                device: payload.device,
                commands: [payload.command, ...prev.commands].slice(0, 30),
              }
            : prev
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener("commands_fetched", (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          commandIds: string[];
          device: BridgeDeviceState;
        };
        const fetchedSet = new Set(payload.commandIds);
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                device: payload.device,
                commands: prev.commands.map((c) =>
                  fetchedSet.has(c.commandId) ? { ...c, status: "fetched" } : c
                ),
              }
            : prev
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener("command_ack", (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          command: BridgeGestureCommand;
          device: BridgeDeviceState;
        };
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                device: payload.device,
                commands: prev.commands.map((c) =>
                  c.commandId === payload.command.commandId
                    ? payload.command
                    : c
                ),
              }
            : prev
        );
      } catch {
        // ignore
      }
    });

    es.addEventListener("heartbeat", (e) => {
      try {
        const payload = JSON.parse((e as MessageEvent).data) as {
          device: BridgeDeviceState;
        };
        setSnapshot((prev) =>
          prev ? { ...prev, device: payload.device } : prev
        );
      } catch {
        // ignore
      }
    });

    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);

    return () => {
      es.close();
    };
  }, [syncToken]);

  const stopDisplayCapture = useCallback(() => {
    if (captureTimerRef.current !== null) {
      window.clearInterval(captureTimerRef.current);
      captureTimerRef.current = null;
    }
    if (displayStreamRef.current) {
      displayStreamRef.current.getTracks().forEach((t) => t.stop());
      displayStreamRef.current = null;
    }
    if (displayVideoRef.current) {
      displayVideoRef.current.srcObject = null;
      displayVideoRef.current = null;
    }
    setIsStreamingDisplay(false);
  }, []);

  useEffect(() => {
    return () => {
      stopDisplayCapture();
    };
  }, [stopDisplayCapture]);

  const pushFrameToBridge = useCallback(
    async (
      imageBase64: string,
      width: number,
      height: number,
      source: "android_mediaprojection" | "desktop_display_capture",
      extra?: { frameDHash?: string; bypassDedupe?: boolean }
    ) => {
      const token = tokenRef.current;
      if (!token) return;
      const res = await fetch("/api/bridge/frame", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          imageBase64,
          mimeType: "image/jpeg",
          width,
          height,
          deviceName:
            source === "desktop_display_capture"
              ? "Desktop Emulator / Screen Capture"
              : "Android Companion (Test Push)",
          captureSource: source,
          ourTeamColorHint: ourTeamColorHintRef.current,
          frameDHash: extra?.frameDHash,
          bypassDedupe: extra?.bypassDedupe,
          visionProfile: cloudProfileRef.current,
        }),
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(errBody.error || "Failed to send frame to bridge.");
      }
      const body = (await res.json().catch(() => ({}))) as {
        metrics?: BridgeOptimizationMetrics;
      };
      if (body.metrics) {
        onMetricsRef.current?.(body.metrics);
      }
    },
    []
  );

  const startDisplayCapture = async () => {
    setBridgeError(null);
    setBridgeNote(null);

    if (!navigator.mediaDevices?.getDisplayMedia) {
      setBridgeError(
        "Browser screen capture is restricted in this preview context. Use the native Android MediaProjection companion app with the pairing URL and token."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 15 },
        audio: false,
      });

      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();

      displayStreamRef.current = stream;
      displayVideoRef.current = video;
      lastDHashRef.current = null;
      streamTickRef.current = 0;
      setIsStreamingDisplay(true);
      setBridgeNote(
        `Streaming compact 768px frames (${processingModeRef.current.replace(/_/g, " ")}) every ${(
          captureIntervalMs / 1000
        ).toFixed(1)}s.`
      );

      const track = stream.getVideoTracks()[0];
      track?.addEventListener("ended", () => {
        stopDisplayCapture();
        setBridgeNote("Screen capture stopped.");
      });

      const captureAndSend = async () => {
        const v = displayVideoRef.current;
        if (!v || v.readyState < 2) return;
        const rawW = v.videoWidth || 1280;
        const rawH = v.videoHeight || 720;
        // Downscale stream frames to 768px max width (JPEG 0.68) to cut bandwidth & cloud latency ~65%
        const scale = rawW > 768 ? 768 / rawW : 1;
        const w = Math.max(320, Math.round(rawW * scale));
        const h = Math.max(180, Math.round(rawH * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        ctx.drawImage(v, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.68);
        const base64 = dataUrl.split(",")[1] || "";
        const payloadKb = Number(((base64.length * 0.75) / 1024).toFixed(1));

        try {
          streamTickRef.current += 1;
          const sig = await computeFrameSignature(dataUrl);
          const hamming = lastDHashRef.current
            ? dHashHammingDistance(lastDHashRef.current, sig.dHashHex)
            : 64;
          const mode = processingModeRef.current;

          if (mode === "local_only") {
            const localOut = await runLocalVisionDetection(dataUrl, {
              ourTeamColorHint: ourTeamColorHintRef.current,
              previousAnalysis: lastLocalAnalysisRef.current,
            });
            lastLocalAnalysisRef.current = localOut.analysis;
            lastDHashRef.current = sig.dHashHex;
            await fetch("/api/bridge/local-outcome", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                dataUrl,
                analysis: localOut.analysis,
                inferenceMs: localOut.inferenceMs,
                payloadKb,
                deviceName: "Local CV Display Stream",
                captureSource: "desktop_display_capture",
              }),
            });
            return;
          }

          if (mode === "hybrid_local_cloud") {
            // Instant sub-25ms local prediction first
            const localOut = await runLocalVisionDetection(dataUrl, {
              ourTeamColorHint: ourTeamColorHintRef.current,
              previousAnalysis: lastLocalAnalysisRef.current,
            });
            lastLocalAnalysisRef.current = localOut.analysis;

            const isSceneShift = hamming >= 6 || streamTickRef.current % 4 === 1;
            if (!isSceneShift) {
              await fetch("/api/bridge/local-outcome", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  dataUrl,
                  analysis: localOut.analysis,
                  inferenceMs: localOut.inferenceMs,
                  payloadKb,
                  deviceName: "Hybrid Stream (Local CV Fast Frame)",
                  captureSource: "desktop_display_capture",
                }),
              });
              return;
            }
          }

          lastDHashRef.current = sig.dHashHex;
          await pushFrameToBridge(
            base64,
            rawW,
            rawH,
            "desktop_display_capture",
            { frameDHash: sig.dHashHex }
          );
        } catch (err: unknown) {
          setBridgeError(
            err instanceof Error ? err.message : "Frame stream failed."
          );
        }
      };

      void captureAndSend();
      captureTimerRef.current = window.setInterval(
        () => void captureAndSend(),
        captureIntervalMs
      );
    } catch (err: unknown) {
      stopDisplayCapture();
      setBridgeError(
        err instanceof Error
          ? err.message
          : "Display capture permission was declined or blocked by the embed frame."
      );
    }
  };

  const handleUpdateConfig = async (patch: Partial<BridgeConfigState>) => {
    setBridgeError(null);
    try {
      const res = await fetch("/api/bridge/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error("Failed to update bridge settings.");
      const data = (await res.json()) as { config: BridgeConfigState };
      setSnapshot((prev) => (prev ? { ...prev, config: data.config } : prev));
    } catch (err: unknown) {
      setBridgeError(
        err instanceof Error ? err.message : "Unable to save bridge config."
      );
    }
  };

  const handleRotateToken = async () => {
    setIsRotating(true);
    setBridgeError(null);
    try {
      const res = await fetch("/api/bridge/session/rotate", { method: "POST" });
      if (!res.ok) throw new Error("Unable to rotate pairing token.");
      const data = (await res.json()) as { token: string };
      setSnapshot((prev) => (prev ? { ...prev, token: data.token } : prev));
      syncToken(data.token);
      setBridgeNote("Rotated pairing token. Update the token in your Android companion app.");
    } catch (err: unknown) {
      setBridgeError(
        err instanceof Error ? err.message : "Token rotation failed."
      );
    } finally {
      setIsRotating(false);
    }
  };

  const handlePushCurrentFrame = async () => {
    if (!activeFrameBase64) return;
    setIsSendingTestFrame(true);
    setBridgeError(null);
    try {
      await pushFrameToBridge(
        activeFrameBase64,
        2400,
        1080,
        "android_mediaprojection"
      );
      setBridgeNote(
        `Sent active ${activeFrameMimeType || "image"} frame through MediaProjection bridge pipeline.`
      );
    } catch (err: unknown) {
      setBridgeError(
        err instanceof Error ? err.message : "Failed to push test frame."
      );
    } finally {
      setIsSendingTestFrame(false);
    }
  };

  const copyValue = async (field: "url" | "token", value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // ignore
    }
  };

  const bridgeBaseUrl =
    typeof window !== "undefined" ? window.location.origin : "";
  const device = snapshot?.device;
  const config = snapshot?.config;
  const metrics = snapshot?.metrics;
  const commands = snapshot?.commands || [];

  const totalCloudSaved =
    (metrics?.cloudCacheHits ?? 0) +
    (metrics?.framesSkippedUnchanged ?? 0) +
    (metrics?.framesCoalescedBusy ?? 0) +
    (metrics?.localAnalysesCount ?? 0);

  return (
    <section
      aria-label="Android MediaProjection and AccessibilityService live bridge"
      className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-emerald-700 shrink-0" />
            <h2 className="text-base font-semibold text-slate-900">
              Android MediaProjection & Accessibility Bridge
            </h2>
          </div>
          <p className="text-xs text-slate-500 tabular-nums">
            Stream live frames via MediaProjection & AccessibilityService ·{" "}
            {sseConnected ? "Bridge stream open" : "Connecting stream..."} ·{" "}
            {lockOurTeamKit ? `Kit Locked: ${ourTeamColorHint}` : `Kit: ${ourTeamColorHint}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              void handleUpdateConfig({
                autoAnalyze: !(config?.autoAnalyze ?? true),
              })
            }
            className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              config?.autoAnalyze
                ? "border-emerald-700 bg-emerald-50 text-emerald-900"
                : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            }`}
          >
            Auto-Analyze Stream: {config?.autoAnalyze ? "On" : "Off"}
          </button>

          <button
            type="button"
            onClick={() =>
              void handleUpdateConfig({
                autoDispatch: !(config?.autoDispatch ?? false),
              })
            }
            className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              config?.autoDispatch
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-200 bg-white hover:bg-slate-50 text-slate-700"
            }`}
          >
            Auto-Inject Accessibility: {config?.autoDispatch ? "On" : "Off"}
          </button>

          <button
            type="button"
            onClick={onOpenAndroidSource}
            className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Code2 className="w-3.5 h-3.5 text-emerald-700" />
            <span>Android Kotlin App</span>
          </button>
        </div>
      </div>

      {/* Latency & API Optimization Bar */}
      <div className="px-4 sm:px-5 py-3.5 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-xs font-medium text-slate-600">
            Inference Pipeline:
          </label>
          <select
            aria-label="Vision inference processing mode"
            value={processingMode}
            onChange={(e) => {
              const nextMode = e.target.value as ProcessingMode;
              onChangeProcessingMode(nextMode);
              void handleUpdateConfig({ processingMode: nextMode });
            }}
            className="min-h-[34px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-900"
          >
            <option value="hybrid_local_cloud">
              Hybrid: Local CV (&lt;25ms) + Cloud Keyframes
            </option>
            <option value="local_only">
              Local CV Detector Only (0 API Calls)
            </option>
            <option value="cloud_optimized">
              Cloud Optimized (Dedupe + LRU Cache)
            </option>
          </select>

          <select
            aria-label="Cloud Gemini inference profile"
            value={cloudProfile}
            disabled={processingMode === "local_only"}
            onChange={(e) => {
              const nextProfile = e.target.value as CloudVisionProfile;
              onChangeCloudProfile(nextProfile);
              void handleUpdateConfig({ cloudProfile: nextProfile });
            }}
            className="min-h-[34px] px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 disabled:opacity-50"
          >
            <option value="fast_realtime">
              Fast Realtime (Flash-Lite · Minimal Thinking)
            </option>
            <option value="deep_coaching">
              Deep Coaching (Full Bengali + Low Thinking)
            </option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs tabular-nums">
          <div>
            <span className="text-slate-500">Last: </span>
            <span className="font-semibold text-slate-900">
              {metrics?.lastInferenceMs ? `${metrics.lastInferenceMs}ms` : "—"}
            </span>
          </div>
          <div>
            <span className="text-slate-500">Avg Local / Cloud: </span>
            <span className="font-semibold text-emerald-700">
              {metrics?.avgLocalLatencyMs ? `${metrics.avgLocalLatencyMs}ms` : "—"}
            </span>
            <span className="text-slate-400"> / </span>
            <span className="font-semibold text-slate-900">
              {metrics?.avgCloudLatencyMs ? `${metrics.avgCloudLatencyMs}ms` : "—"}
            </span>
          </div>
          <div>
            <span className="text-slate-500">API Calls Saved: </span>
            <span className="font-semibold text-emerald-700">
              {totalCloudSaved}
            </span>
            <span className="text-slate-400">
              {" "}
              ({metrics?.cloudCacheHits ?? 0} cache · {metrics?.framesSkippedUnchanged ?? 0} skip · {metrics?.localAnalysesCount ?? 0} local)
            </span>
          </div>
          <div>
            <span className="text-slate-500">Payload: </span>
            <span className="font-semibold text-slate-900">
              {metrics?.lastPayloadKb ? `${metrics.lastPayloadKb} KB` : "—"}
            </span>
          </div>
        </div>
      </div>

      {/* Device Telemetry + Pairing Credentials Grid */}
      <div className="px-4 sm:px-5 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 border-b border-slate-100">
        {/* Pairing Details */}
        <div className="lg:col-span-6 space-y-3">
          <div className="space-y-1">
            <span className="text-xs font-medium text-slate-600">
              Companion Bridge Base URL
            </span>
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 truncate px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs text-slate-800">
                {bridgeBaseUrl}
              </code>
              <button
                type="button"
                onClick={() => void copyValue("url", bridgeBaseUrl)}
                className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedField === "url" ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy URL</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-xs font-medium text-slate-600">
              Session Bearer Token
            </span>
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 truncate px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono text-xs text-slate-800">
                {snapshot?.token || "Generating token..."}
              </code>
              <button
                type="button"
                disabled={!snapshot?.token}
                onClick={() =>
                  snapshot?.token && void copyValue("token", snapshot.token)
                }
                className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copiedField === "token" ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Token</span>
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={isRotating}
                onClick={() => void handleRotateToken()}
                className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 text-xs font-medium text-slate-700 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                title="Generate a fresh pairing token"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${isRotating ? "animate-spin" : ""}`}
                />
                <span>Rotate</span>
              </button>
            </div>
          </div>
        </div>

        {/* Live Telemetry & Stream Controls */}
        <div className="lg:col-span-6 flex flex-col justify-between gap-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
            <div>
              <div className="text-slate-500">MediaProjection</div>
              <div className="font-semibold text-slate-900 mt-0.5 truncate">
                {device?.mediaProjectionActive ? "Active" : "Waiting"} ·{" "}
                {device?.framesReceived ?? 0} frames
              </div>
            </div>
            <div>
              <div className="text-slate-500">AccessibilityService</div>
              <div className="font-semibold text-slate-900 mt-0.5 truncate">
                {device?.accessibilityServiceConnected
                  ? "Connected"
                  : "Standby"}{" "}
                · {device?.commandsExecuted ?? 0} acks
              </div>
            </div>
            <div>
              <div className="text-slate-500">Device Resolution</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {device ? `${device.screenWidth}×${device.screenHeight}` : "—"}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Last Frame</div>
              <div className="font-semibold text-slate-900 mt-0.5">
                {formatClockTime(device?.lastFrameAt ?? null)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <select
              aria-label="Desktop display capture interval"
              value={captureIntervalMs}
              onChange={(e) => setCaptureIntervalMs(Number(e.target.value))}
              disabled={isStreamingDisplay}
              className="min-h-[36px] px-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium text-slate-800 disabled:opacity-50"
            >
              <option value={800}>Capture every 0.8s</option>
              <option value={1500}>Capture every 1.5s</option>
              <option value={2500}>Capture every 2.5s</option>
              <option value={4000}>Capture every 4.0s</option>
            </select>

            {isStreamingDisplay ? (
              <button
                type="button"
                onClick={stopDisplayCapture}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Stop Screen Capture</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void startDisplayCapture()}
                className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Stream Emulator / Window</span>
              </button>
            )}

            {activeFrameBase64 && (
              <button
                type="button"
                disabled={isSendingTestFrame}
                onClick={() => void handlePushCurrentFrame()}
                className="min-h-[36px] px-3 py-1.5 rounded-xl border border-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 text-emerald-900 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {isSendingTestFrame ? "Sending..." : "Test Bridge Pipeline"}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {(bridgeNote || bridgeError) && (
        <div
          className={`px-4 sm:px-5 py-2.5 text-xs border-b border-slate-100 ${
            bridgeError
              ? "bg-rose-50 text-rose-800"
              : "bg-emerald-50/70 text-emerald-900"
          }`}
        >
          {bridgeError || bridgeNote}
        </div>
      )}

      {/* AccessibilityService Gesture Command Queue Table */}
      <div className="overflow-x-auto">
        {commands.length === 0 ? (
          <div className="px-4 sm:px-5 py-4 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Wifi className="w-3.5 h-3.5 text-slate-400" />
              No gesture commands dispatched to Android AccessibilityService yet. Pair the Android companion app or enable Auto-Inject and send a frame.
            </span>
            <span className="text-slate-500 font-mono text-[11px]">
              POST /api/bridge/frame → GET /api/bridge/commands → POST /api/bridge/ack
            </span>
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-xs tabular-nums">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-slate-500 font-medium">
                <th className="py-2 pl-4 sm:pl-5 pr-2 whitespace-nowrap">
                  Command ID
                </th>
                <th className="py-2 px-2 whitespace-nowrap">Action</th>
                <th className="py-2 px-2 whitespace-nowrap">Trigger</th>
                <th className="py-2 px-2 text-right whitespace-nowrap">
                  Reaction + Touch
                </th>
                <th className="py-2 px-2 text-right whitespace-nowrap">
                  Target Screen
                </th>
                <th className="py-2 pl-2 pr-4 sm:pr-5 text-right whitespace-nowrap">
                  Accessibility Status
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {commands.slice(0, 8).map((cmd) => (
                <tr key={cmd.commandId} className="h-9 hover:bg-slate-50/70">
                  <td className="py-1.5 pl-4 sm:pl-5 pr-2 font-mono text-slate-600 whitespace-nowrap">
                    {cmd.commandId.slice(0, 18)}
                  </td>
                  <td className="py-1.5 px-2 font-semibold text-slate-900 whitespace-nowrap">
                    {cmd.plan.actionType} · {cmd.plan.subLabel}
                  </td>
                  <td className="py-1.5 px-2 capitalize text-slate-600 whitespace-nowrap">
                    {cmd.source}
                  </td>
                  <td className="py-1.5 px-2 text-right font-mono text-slate-700 whitespace-nowrap">
                    {cmd.plan.reactionDelayMs}ms + {cmd.plan.activeTouchDurationMs}ms
                  </td>
                  <td className="py-1.5 px-2 text-right font-mono text-slate-600 whitespace-nowrap">
                    {cmd.plan.resolution.width}×{cmd.plan.resolution.height}
                  </td>
                  <td
                    className={`py-1.5 pl-2 pr-4 sm:pr-5 text-right font-semibold capitalize whitespace-nowrap ${
                      cmd.status === "executed"
                        ? "text-emerald-700"
                        : cmd.status === "failed" || cmd.status === "cancelled"
                          ? "text-rose-700"
                          : cmd.status === "fetched"
                            ? "text-sky-700"
                            : "text-amber-700"
                    }`}
                  >
                    {cmd.status}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
