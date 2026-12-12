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
  cacheReadPerM?: number;
  cacheWritePerM?: number;
  cacheWriteMultiplier?: number;
  cacheTtlMs: number;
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

export interface BudgetPolicy {
  maxTaskReferenceCostUsd: number;
  maxTaskActualCostUsd: number;
  latencyTargetMs: number;
  maxTurnLatencyMs: number;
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
  budgets: BudgetPolicy;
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

export interface CacheEstimateOptions {
  bypassCacheVeto?: boolean;
  timeSinceLastCallMs?: number | null;
  cacheResetAfterCompaction?: boolean;
}

export interface CacheEstimate {
  currentTier: TierName;
  targetTier: TierName;
  crossProvider: boolean;
  horizonTurns: number;
  cacheWarm: boolean;
  timeSinceLastCallMs: number | null;
  cacheTtlMs: number;
  cacheCompactionReset: boolean;
  uncachedTokens: number;
  cachedPrefixTokens: number;
  avgOutputTokens: number;
  stayCacheReadPerM: number;
  switchCacheWritePerM: number;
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
  [key: string]: unknown;
}

export interface RoutingInput {
  phase: "level1_intake" | "level2_turn" | "subtask";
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
  cumulativeReferenceCostUsd?: number;
  cumulativeActualCostUsd?: number;
  lastTurnLatencyMs?: number | null;
}

export interface RoutingProposal {
  tier: TierName;
  thinkingLevel: ThinkingLevel;
  reason: string;
  engine: EngineName;
  confidence: number;
  bypassCacheVeto?: boolean;
}

export interface DecisionExplanation {
  ts: string;
  phase: string;
  turnIndex: number;
  engine: EngineName;
  proposedTier: TierName;
  boundedTier: TierName;
  thinkingLevel: ThinkingLevel;
  policyRulesApplied: string[];
  approved: boolean;
  switched: boolean;
  rationale: string;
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
  latencyMs?: number | null;
}

export interface CostReceipt {
  sessionId: string;
  engine: EngineName;
  turns: number;
  actualCostUsd: number;
  referenceCostUsd: number;
  configACostUsd: number;
  configACostIsEstimate: true;
  savingsUsd: number;
  savingsPct: number;
  estimatedSavingsVsConfigAUsd: number;
  estimatedSavingsVsConfigAPct: number;
  switchesExecuted: number;
  downgradesVetoedByCache: number;
  signalsTriggered: number;
  compactionsHandled: number;
  subtasksExecuted: number;
  floorLockBlockedCount: number;
  budgetCapsTriggered: number;
  latencyCapsTriggered: number;
  floorLock: TierName | null;
  pinnedTarget: string | null;
  disabled: boolean;
  byTier: Record<
    TierName,
    { turns: number; actualCostUsd: number; referenceCostUsd: number; configACostUsd: number }
  >;
}
