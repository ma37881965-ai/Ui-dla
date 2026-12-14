import crypto from "crypto";
import type { Response } from "express";
import type {
  CloudVisionProfile,
  OptimizationMetrics,
  ProcessingMode,
} from "./cloudOptimizer.ts";
import type { DlsAnalysisResult } from "./src/types/dls.ts";
import type { DecisionEngineResult } from "./src/utils/decisionEngine.ts";
import {
  DEFAULT_HUD_LAYOUT,
  DEFAULT_HUMANIZATION_CONFIG,
  normalizeHudLayout,
  normalizeHumanizationConfig,
  sampleHumanInputIntervalMs,
  type GesturePlan,
  type HudControlLayout,
  type HumanizationConfig,
  type ScreenResolutionId,
} from "./src/utils/gestureSimulator.ts";
import { DEFAULT_TEAM_KIT_LABEL } from "./src/utils/teamKitProfile.ts";

export type BridgeCommandStatus =
  | "pending"
  | "fetched"
  | "executed"
  | "cancelled"
  | "failed";

export interface BridgeGestureCommand {
  commandId: string;
  createdAt: string;
  source: "auto" | "manual";
  status: BridgeCommandStatus;
  plan: GesturePlan;
  fetchedAt?: string;
  ackAt?: string;
  errorMessage?: string;
}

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

export interface BridgeConfigState {
  autoAnalyze: boolean;
  autoDispatch: boolean;
  resolutionId: ScreenResolutionId;
  processingMode: ProcessingMode;
  cloudProfile: CloudVisionProfile;
  ourTeamColorHint: string;
  lockOurTeamKit: boolean;
  humanization: HumanizationConfig;
  hudLayout: HudControlLayout;
}

export interface BridgeCooldownState {
  lastDispatchAt: string | null;
  nextEligibleAt: string | null;
  lastIntervalMs: number;
  cooldownRemainingMs: number;
  skippedAutoCount: number;
}

export interface BridgePublicSnapshot {
  token: string;
  device: BridgeDeviceState;
  config: BridgeConfigState;
  metrics: OptimizationMetrics;
  cooldown: BridgeCooldownState;
  commands: BridgeGestureCommand[];
  hasLatestFrame: boolean;
}

export class AndroidBridgeManager {
  private token: string;
  private sseClients = new Set<Response>();
  private commandQueue: BridgeGestureCommand[] = [];
  private latestFrameDataUrl: string | null = null;
  private latestAnalysis: DlsAnalysisResult | null = null;
  private latestEngine: DecisionEngineResult | null = null;
  private latestPlan: GesturePlan | null = null;
  private metricsProvider: (() => OptimizationMetrics) | null = null;
  private lastDispatchAtMs = 0;
  private nextEligibleAutoDispatchAtMs = 0;
  private lastSampledIntervalMs = 0;
  private skippedAutoCooldownCount = 0;

  private device: BridgeDeviceState = {
    deviceName: "No Android device paired",
    captureSource: "none",
    screenWidth: 2400,
    screenHeight: 1080,
    mediaProjectionActive: false,
    accessibilityServiceConnected: false,
    lastFrameAt: null,
    lastAccessibilityHeartbeatAt: null,
    framesReceived: 0,
    commandsDispatched: 0,
    commandsExecuted: 0,
  };

  private config: BridgeConfigState = {
    autoAnalyze: true,
    autoDispatch: false,
    resolutionId: "2400x1080",
    processingMode: "hybrid_local_cloud",
    cloudProfile: "fast_realtime",
    ourTeamColorHint: DEFAULT_TEAM_KIT_LABEL,
    lockOurTeamKit: true,
    humanization: { ...DEFAULT_HUMANIZATION_CONFIG },
    hudLayout: normalizeHudLayout(DEFAULT_HUD_LAYOUT),
  };

  constructor(metricsProvider?: () => OptimizationMetrics) {
    this.metricsProvider = metricsProvider ?? null;
    const envToken = process.env.BRIDGE_AUTH_TOKEN?.trim();
    this.token =
      envToken && envToken.length >= 16
        ? envToken
        : crypto.randomBytes(24).toString("hex");
  }

  public setMetricsProvider(provider: () => OptimizationMetrics) {
    this.metricsProvider = provider;
  }

  public getMetrics(): OptimizationMetrics {
    if (this.metricsProvider) {
      return this.metricsProvider();
    }
    return {
      cloudCallsMade: 0,
      cloudCacheHits: 0,
      framesSkippedUnchanged: 0,
      framesCoalescedBusy: 0,
      localAnalysesCount: 0,
      avgCloudLatencyMs: 0,
      avgLocalLatencyMs: 0,
      lastInferenceMs: 0,
      lastPayloadKb: 0,
      lastModelUsed: "—",
      lastInferenceSource: null,
    };
  }

  public verifyBearerToken(authHeader: string | undefined): boolean {
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return false;
    }
    const candidate = authHeader.slice(7).trim();
    if (!candidate) return false;

    const a = Buffer.from(candidate, "utf8");
    const b = Buffer.from(this.token, "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  public rotateToken(): string {
    this.token = crypto.randomBytes(24).toString("hex");
    this.broadcast("session", this.getSnapshot());
    return this.token;
  }

  public getConfig(): BridgeConfigState {
    return this.config;
  }

  public updateConfig(patch: Partial<BridgeConfigState>): BridgeConfigState {
    this.config = {
      autoAnalyze:
        typeof patch.autoAnalyze === "boolean"
          ? patch.autoAnalyze
          : this.config.autoAnalyze,
      autoDispatch:
        typeof patch.autoDispatch === "boolean"
          ? patch.autoDispatch
          : this.config.autoDispatch,
      resolutionId: patch.resolutionId || this.config.resolutionId,
      processingMode: patch.processingMode || this.config.processingMode,
      cloudProfile: patch.cloudProfile || this.config.cloudProfile,
      ourTeamColorHint:
        typeof patch.ourTeamColorHint === "string" && patch.ourTeamColorHint.trim()
          ? patch.ourTeamColorHint.trim()
          : this.config.ourTeamColorHint,
      lockOurTeamKit:
        typeof patch.lockOurTeamKit === "boolean"
          ? patch.lockOurTeamKit
          : this.config.lockOurTeamKit,
      humanization: patch.humanization
        ? normalizeHumanizationConfig({
            ...this.config.humanization,
            ...patch.humanization,
          })
        : this.config.humanization,
      hudLayout: patch.hudLayout
        ? normalizeHudLayout({
            ...this.config.hudLayout,
            ...patch.hudLayout,
          })
        : this.config.hudLayout,
    };
    this.broadcast("config", this.config);
    return this.config;
  }

  public getLatestAnalysis(): DlsAnalysisResult | null {
    return this.latestAnalysis;
  }

  public getLatestEngine(): DecisionEngineResult | null {
    return this.latestEngine;
  }

  public getLatestPlan(): GesturePlan | null {
    return this.latestPlan;
  }

  public recordIncomingFrame(params: {
    dataUrl: string;
    deviceName: string;
    captureSource: "android_mediaprojection" | "desktop_display_capture";
    screenWidth: number;
    screenHeight: number;
  }) {
    const nowIso = new Date().toISOString();
    this.latestFrameDataUrl = params.dataUrl;
    this.device = {
      ...this.device,
      deviceName: params.deviceName || "Android Device",
      captureSource: params.captureSource,
      screenWidth: params.screenWidth,
      screenHeight: params.screenHeight,
      mediaProjectionActive: true,
      lastFrameAt: nowIso,
      framesReceived: this.device.framesReceived + 1,
    };

    this.broadcast("frame", {
      frameId: `bridge-frame-${this.device.framesReceived}-${Date.now()}`,
      capturedAt: nowIso,
      dataUrl: params.dataUrl,
      device: this.device,
    });
  }

  public recordAnalysisOutcome(params: {
    frameId: string;
    dataUrl: string;
    analysis: DlsAnalysisResult;
    engine: DecisionEngineResult | null;
    plan: GesturePlan | null;
  }) {
    this.latestAnalysis = params.analysis;
    this.latestEngine = params.engine;
    this.latestPlan = params.plan;

    this.broadcast("analysis", {
      frameId: params.frameId,
      dataUrl: params.dataUrl,
      analysis: params.analysis,
      engine: params.engine,
      plan: params.plan,
      device: this.device,
      metrics: this.getMetrics(),
    });
  }

  public broadcastMetrics() {
    this.broadcast("metrics", {
      metrics: this.getMetrics(),
    });
  }

  public getCooldownState(nowMs = Date.now()): BridgeCooldownState {
    const cooldownRemainingMs = Math.max(
      0,
      this.nextEligibleAutoDispatchAtMs - nowMs
    );
    return {
      lastDispatchAt:
        this.lastDispatchAtMs > 0
          ? new Date(this.lastDispatchAtMs).toISOString()
          : null,
      nextEligibleAt:
        this.nextEligibleAutoDispatchAtMs > 0
          ? new Date(this.nextEligibleAutoDispatchAtMs).toISOString()
          : null,
      lastIntervalMs: this.lastSampledIntervalMs,
      cooldownRemainingMs,
      skippedAutoCount: this.skippedAutoCooldownCount,
    };
  }

  public tryEnqueueAutoGestureCommand(
    plan: GesturePlan,
    nowMs = Date.now()
  ): {
    queued: boolean;
    command: BridgeGestureCommand | null;
    cooldownRemainingMs: number;
  } {
    if (
      this.config.humanization.enabled &&
      nowMs < this.nextEligibleAutoDispatchAtMs
    ) {
      this.skippedAutoCooldownCount += 1;
      const cooldownRemainingMs = this.nextEligibleAutoDispatchAtMs - nowMs;
      return {
        queued: false,
        command: null,
        cooldownRemainingMs,
      };
    }

    const command = this.enqueueGestureCommand(plan, "auto");
    return {
      queued: true,
      command,
      cooldownRemainingMs: 0,
    };
  }

  public enqueueGestureCommand(
    plan: GesturePlan,
    source: "auto" | "manual"
  ): BridgeGestureCommand {
    const nowMs = Date.now();
    const intervalSample = this.config.humanization.enabled
      ? plan.cooldownBeforeNextMs > 0
        ? plan.cooldownBeforeNextMs
        : sampleHumanInputIntervalMs(this.config.humanization).intervalMs
      : 0;
    const activeWindow =
      (plan.reactionDelayMs || 0) + (plan.activeTouchDurationMs || 0);
    this.lastDispatchAtMs = nowMs;
    this.lastSampledIntervalMs = intervalSample;
    this.nextEligibleAutoDispatchAtMs =
      nowMs + (this.config.humanization.enabled ? activeWindow + intervalSample : 0);

    const cmd: BridgeGestureCommand = {
      commandId: `cmd-${nowMs}-${crypto.randomBytes(3).toString("hex")}`,
      createdAt: new Date(nowMs).toISOString(),
      source,
      status: "pending",
      plan,
    };
    this.commandQueue = [cmd, ...this.commandQueue].slice(0, 30);
    this.device.commandsDispatched += 1;
    this.broadcast("command_queued", {
      command: cmd,
      device: this.device,
      cooldown: this.getCooldownState(nowMs),
    });
    return cmd;
  }

  public pullPendingCommands(deviceName?: string): BridgeGestureCommand[] {
    const nowIso = new Date().toISOString();
    this.device.accessibilityServiceConnected = true;
    this.device.lastAccessibilityHeartbeatAt = nowIso;
    if (deviceName) {
      this.device.deviceName = deviceName;
    }

    const pending = this.commandQueue.filter((c) => c.status === "pending");
    if (pending.length > 0) {
      const pendingIds = new Set(pending.map((c) => c.commandId));
      this.commandQueue = this.commandQueue.map((c) =>
        pendingIds.has(c.commandId)
          ? { ...c, status: "fetched", fetchedAt: nowIso }
          : c
      );
      this.broadcast("commands_fetched", {
        commandIds: Array.from(pendingIds),
        device: this.device,
      });
    } else {
      this.broadcast("heartbeat", { device: this.device });
    }

    // Return oldest-first so Android executes in FIFO order
    return [...pending].reverse();
  }

  public acknowledgeCommand(params: {
    commandId: string;
    status: "executed" | "cancelled" | "failed";
    errorMessage?: string;
  }): BridgeGestureCommand | null {
    const nowIso = new Date().toISOString();
    this.device.accessibilityServiceConnected = true;
    this.device.lastAccessibilityHeartbeatAt = nowIso;

    let updated: BridgeGestureCommand | null = null;
    this.commandQueue = this.commandQueue.map((c) => {
      if (c.commandId === params.commandId) {
        updated = {
          ...c,
          status: params.status,
          ackAt: nowIso,
          errorMessage: params.errorMessage,
        };
        return updated;
      }
      return c;
    });

    if (updated && params.status === "executed") {
      this.device.commandsExecuted += 1;
    }

    if (updated) {
      this.broadcast("command_ack", {
        command: updated,
        device: this.device,
      });
    }

    return updated;
  }

  public getSnapshot(): BridgePublicSnapshot {
    return {
      token: this.token,
      device: this.device,
      config: this.config,
      metrics: this.getMetrics(),
      cooldown: this.getCooldownState(),
      commands: this.commandQueue,
      hasLatestFrame: Boolean(this.latestFrameDataUrl),
    };
  }

  public getLatestStateForStream() {
    return {
      snapshot: this.getSnapshot(),
      latestFrameDataUrl: this.latestFrameDataUrl,
      latestAnalysis: this.latestAnalysis,
      latestEngine: this.latestEngine,
      latestPlan: this.latestPlan,
    };
  }

  public addSseClient(res: Response) {
    this.sseClients.add(res);
  }

  public removeSseClient(res: Response) {
    this.sseClients.delete(res);
  }

  public broadcast(eventName: string, data: unknown) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(payload);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }
}
