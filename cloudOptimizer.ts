import crypto from "crypto";
import type { DlsAnalysisResult } from "./src/types/dls.ts";

export type CloudVisionProfile = "fast_realtime" | "deep_coaching";
export type ProcessingMode =
  | "hybrid_local_cloud"
  | "local_only"
  | "cloud_optimized";

export type InferenceSource =
  | "local_cv"
  | "cloud_fast"
  | "cloud_deep"
  | "cache"
  | "skipped_unchanged"
  | "coalesced_busy";

export interface OptimizationMetrics {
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
  lastInferenceSource: InferenceSource | null;
}

interface CacheEntry {
  analysis: DlsAnalysisResult;
  modelUsed: string;
  createdAt: number;
}

export class CloudVisionOptimizer {
  private cache = new Map<string, CacheEntry>();
  private readonly maxCacheEntries = 64;
  private readonly cacheTtlMs = 10 * 60 * 1000;

  private lastBridgeContentHash: string | null = null;
  private lastBridgeDHash: string | null = null;
  private bridgeCloudBusy = false;

  private cloudLatencies: number[] = [];
  private localLatencies: number[] = [];

  private metrics: OptimizationMetrics = {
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

  public static computeImageHash(base64: string): string {
    return crypto.createHash("sha256").update(base64).digest("hex");
  }

  public static buildCacheKey(params: {
    imageHash: string;
    ourTeamColorHint?: string;
    attackDirectionHint?: string;
    visionProfile: CloudVisionProfile;
  }): string {
    return `${params.imageHash}:${params.visionProfile}:${params.ourTeamColorHint || "auto"}:${params.attackDirectionHint || "auto"}`;
  }

  public static dHashDistance(hexA: string | null, hexB: string | null): number {
    if (!hexA || !hexB || hexA.length !== hexB.length) return 64;
    let dist = 0;
    for (let i = 0; i < hexA.length; i++) {
      const xor = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
      dist +=
        (xor & 1) + ((xor >> 1) & 1) + ((xor >> 2) & 1) + ((xor >> 3) & 1);
    }
    return dist;
  }

  public getCached(key: string): CacheEntry | null {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.createdAt > this.cacheTtlMs) {
      this.cache.delete(key);
      return null;
    }
    // Refresh LRU order
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry;
  }

  public setCached(
    key: string,
    analysis: DlsAnalysisResult,
    modelUsed: string
  ) {
    if (this.cache.size >= this.maxCacheEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(key, {
      analysis,
      modelUsed,
      createdAt: Date.now(),
    });
  }

  public shouldSkipBridgeFrame(params: {
    imageHash: string;
    frameDHash?: string;
    hasPreviousAnalysis: boolean;
  }): { skip: boolean; reason?: "unchanged" | "coalesced" } {
    if (!params.hasPreviousAnalysis) {
      return { skip: false };
    }
    if (this.lastBridgeContentHash === params.imageHash) {
      return { skip: true, reason: "unchanged" };
    }
    if (params.frameDHash && this.lastBridgeDHash) {
      const hamming = CloudVisionOptimizer.dHashDistance(
        this.lastBridgeDHash,
        params.frameDHash
      );
      if (hamming <= 3) {
        return { skip: true, reason: "unchanged" };
      }
    }
    if (this.bridgeCloudBusy) {
      return { skip: true, reason: "coalesced" };
    }
    return { skip: false };
  }

  public acquireBridgeSlot(imageHash: string, frameDHash?: string) {
    this.bridgeCloudBusy = true;
    this.lastBridgeContentHash = imageHash;
    if (frameDHash) {
      this.lastBridgeDHash = frameDHash;
    }
  }

  public releaseBridgeSlot() {
    this.bridgeCloudBusy = false;
  }

  public recordCloudCall(params: {
    latencyMs: number;
    payloadKb: number;
    modelUsed: string;
    profile: CloudVisionProfile;
  }) {
    this.metrics.cloudCallsMade += 1;
    this.cloudLatencies = [...this.cloudLatencies.slice(-19), params.latencyMs];
    const avg = Math.round(
      this.cloudLatencies.reduce((a, b) => a + b, 0) / this.cloudLatencies.length
    );
    this.metrics.avgCloudLatencyMs = avg;
    this.metrics.lastInferenceMs = params.latencyMs;
    this.metrics.lastPayloadKb = params.payloadKb;
    this.metrics.lastModelUsed = params.modelUsed;
    this.metrics.lastInferenceSource =
      params.profile === "fast_realtime" ? "cloud_fast" : "cloud_deep";
  }

  public recordCacheHit(latencyMs: number, payloadKb: number, modelUsed: string) {
    this.metrics.cloudCacheHits += 1;
    this.metrics.lastInferenceMs = latencyMs;
    this.metrics.lastPayloadKb = payloadKb;
    this.metrics.lastModelUsed = `${modelUsed} (cached)`;
    this.metrics.lastInferenceSource = "cache";
  }

  public recordSkipped(reason: "unchanged" | "coalesced", payloadKb: number) {
    if (reason === "unchanged") {
      this.metrics.framesSkippedUnchanged += 1;
      this.metrics.lastInferenceSource = "skipped_unchanged";
    } else {
      this.metrics.framesCoalescedBusy += 1;
      this.metrics.lastInferenceSource = "coalesced_busy";
    }
    this.metrics.lastInferenceMs = 0;
    this.metrics.lastPayloadKb = payloadKb;
  }

  public recordLocalInference(latencyMs: number, payloadKb = 0) {
    this.metrics.localAnalysesCount += 1;
    this.localLatencies = [...this.localLatencies.slice(-29), latencyMs];
    const avg = Math.round(
      this.localLatencies.reduce((a, b) => a + b, 0) / this.localLatencies.length
    );
    this.metrics.avgLocalLatencyMs = avg;
    this.metrics.lastInferenceMs = latencyMs;
    if (payloadKb > 0) this.metrics.lastPayloadKb = payloadKb;
    this.metrics.lastModelUsed = "Local CV (HSV + Blob + Matrix)";
    this.metrics.lastInferenceSource = "local_cv";
  }

  public getMetrics(): OptimizationMetrics {
    return { ...this.metrics };
  }
}
