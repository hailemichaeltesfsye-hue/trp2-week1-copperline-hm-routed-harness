export type TierName = "economy" | "standard" | "premium";
export type EngineName = "heuristic" | "small-llm";
export type ThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

export interface TierConfig {
  provider: string;
  model: string;
  thinkingLevel: ThinkingLevel;
  inputPerM: number;
  outputPerM: number;
  cachedReadMultiplier: number;
  contextWindow: number;
  freeTier: boolean;
  fallbacks: string[];
}

export interface BaselineConfigA {
  provider: string;
  model: string;
  inputPerM: number;
  outputPerM: number;
  cachedReadMultiplier: number;
}

export interface PolicyConfig {
  version: string;
  engine: EngineName;
  traceDir: string;
  baselineConfigA: BaselineConfigA;
  floorPolicy: {
    floorTier: TierName;
    criticalFloorTier: TierName;
    floorPaths: string[];
  };
  smallLlmRouter: {
    provider: string;
    model: string;
    timeoutMs: number;
    maxTokens: number;
  };
  cacheEstimator: {
    enabled: boolean;
    minRemainingTurns: number;
    safetyMarginUsd: number;
    defaultCachedShare: number;
  };
  signals: {
    consecutiveFailuresToEscalate: number;
    cleanReadStreakToStepDown: number;
    rateLimitCooldownMs: number;
    contextPressureRatio: number;
    compactionTier: TierName;
  };
  tiers: Record<TierName, TierConfig>;
}

export interface UsageSnapshot {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
  totalTokens: number;
  costTotalUsd: number;
}

export interface CacheEstimate {
  currentTier: TierName;
  targetTier: TierName;
  crossProvider: boolean;
  horizonTurns: number;
  uncachedTokens: number;
  cachedPrefixTokens: number;
  avgOutputTokens: number;
  stayCostUsd: number;
  switchCostUsd: number;
  deltaUsd: number;
  approved: boolean;
  reason: string;
}

export interface SignalEvent {
  name: string;
  kind: "escalate" | "step_down" | "failover" | "pressure";
  detail: string;
}

export interface RoutingInput {
  phase: "level1_intake" | "level2_turn";
  turnIndex: number;
  promptText: string;
  currentTier: TierName;
  floorLock: TierName | null;
  lastToolNames: string[];
  lastToolErrors: number;
  consecutiveErrors: number;
  cleanReadStreak: number;
  lastUsage: UsageSnapshot | null;
  contextTokensEstimate: number;
  signals: SignalEvent[];
  cooldowns: Record<string, number>;
}

export interface RoutingProposal {
  tier: TierName;
  reason: string;
  engine: EngineName;
  confidence: number;
  bypassCacheVeto?: boolean;
}

export interface TurnCostRecord {
  callIndex: number;
  turnIndex: number;
  tier: TierName;
  provider: string;
  model: string;
  usage: UsageSnapshot;
  actualCostUsd: number;
  referenceCostUsd: number;
  configACostUsd: number;
  savingsUsd: number;
}

export interface CostReceipt {
  sessionId: string;
  engine: EngineName;
  turns: number;
  actualCostUsd: number;
  referenceCostUsd: number;
  configACostUsd: number;
  savingsUsd: number;
  savingsPct: number;
  switchesExecuted: number;
  downgradesVetoedByCache: number;
  signalsTriggered: number;
  compactionsHandled: number;
  floorLock: TierName | null;
  pinnedTarget: string | null;
  disabled: boolean;
  byTier: Record<
    TierName,
    { turns: number; actualCostUsd: number; referenceCostUsd: number; configACostUsd: number }
  >;
}
