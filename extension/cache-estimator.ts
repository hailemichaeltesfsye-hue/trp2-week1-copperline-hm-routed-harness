import type {
  CacheEstimate,
  CacheEstimateOptions,
  PolicyConfig,
  TierConfig,
  TierName,
  UsageSnapshot,
} from "./types.ts";

const TIER_RANK: Record<TierName, number> = {
  economy: 1,
  standard: 2,
  premium: 3,
};

export function tierRank(tier: TierName): number {
  return TIER_RANK[tier];
}

export function resolveCacheReadPerM(cfg: {
  inputPerM: number;
  cachedReadMultiplier: number;
  cacheReadPerM?: number;
}): number {
  if (typeof cfg.cacheReadPerM === "number" && Number.isFinite(cfg.cacheReadPerM)) {
    return cfg.cacheReadPerM;
  }
  return cfg.inputPerM * cfg.cachedReadMultiplier;
}

export function resolveCacheWritePerM(cfg: {
  inputPerM: number;
  cacheWritePerM?: number;
  cacheWriteMultiplier?: number;
}): number {
  if (typeof cfg.cacheWritePerM === "number" && Number.isFinite(cfg.cacheWritePerM)) {
    return cfg.cacheWritePerM;
  }
  return cfg.inputPerM * (cfg.cacheWriteMultiplier ?? 1.0);
}

export function computeTurnCostUsd(
  pricing: {
    inputPerM: number;
    outputPerM: number;
    cachedReadMultiplier: number;
    cacheReadPerM?: number;
    cacheWritePerM?: number;
    cacheWriteMultiplier?: number;
  },
  usage: UsageSnapshot,
): number {
  const uncachedCost = (usage.input / 1_000_000) * pricing.inputPerM;
  const cachedReadCost =
    (usage.cacheRead / 1_000_000) * resolveCacheReadPerM(pricing);
  const cacheWriteCost =
    (usage.cacheWrite / 1_000_000) * resolveCacheWritePerM(pricing);
  const outputCost = (usage.output / 1_000_000) * pricing.outputPerM;
  return uncachedCost + cachedReadCost + cacheWriteCost + outputCost;
}

export function computeReferenceSpendUsd(
  pricing: { inputPerM: number; outputPerM: number },
  usage: UsageSnapshot,
): number {
  const inputTokens = usage.input + usage.cacheRead + usage.cacheWrite;
  return (
    (inputTokens / 1_000_000) * pricing.inputPerM +
    (usage.output / 1_000_000) * pricing.outputPerM
  );
}

function extractPrefixTokens(
  policy: PolicyConfig,
  lastUsage: UsageSnapshot | null,
  contextTokensEstimate: number,
): { cachedPrefixTokens: number; uncachedTokens: number; avgOutputTokens: number } {
  let cachedPrefixTokens = 0;
  let uncachedTokens = 1000;
  let avgOutputTokens = 250;

  if (lastUsage && lastUsage.input + lastUsage.cacheRead > 0) {
    const totalInput = lastUsage.input + lastUsage.cacheRead;
    cachedPrefixTokens =
      lastUsage.cacheRead > 0
        ? lastUsage.cacheRead
        : Math.round(totalInput * policy.cacheEstimator.defaultCachedShare);
    uncachedTokens = Math.max(200, totalInput - cachedPrefixTokens);
    avgOutputTokens = Math.max(80, lastUsage.output || 250);
  } else if (contextTokensEstimate > 0) {
    cachedPrefixTokens = Math.round(
      contextTokensEstimate * policy.cacheEstimator.defaultCachedShare,
    );
    uncachedTokens = Math.max(200, contextTokensEstimate - cachedPrefixTokens);
  }

  return { cachedPrefixTokens, uncachedTokens, avgOutputTokens };
}

function resolveTierRates(cfg: TierConfig) {
  return {
    inputPerM: cfg.inputPerM,
    outputPerM: cfg.outputPerM,
    cacheReadPerM: resolveCacheReadPerM(cfg),
    cacheWritePerM: resolveCacheWritePerM(cfg),
    cacheTtlMs: cfg.cacheTtlMs ?? 300_000,
  };
}

/**
 * Pre-switch cache-cost break-even estimator.
 * Accounts for:
 *  1) Prefix size (cachedPrefixTokens, uncachedTokens, contextTokensEstimate)
 *  2) Cache warmth & TTL (idle time vs provider cacheTtlMs, plus compaction cache resets)
 *  3) Provider pricing (inputPerM, cacheReadPerM, cacheWritePerM, outputPerM, minRemainingTurns)
 */
export function estimateSwitchCost(
  policy: PolicyConfig,
  currentTier: TierName,
  targetTier: TierName,
  lastUsage: UsageSnapshot | null,
  contextTokensEstimate: number,
  optionsOrBypass: boolean | CacheEstimateOptions = false,
): CacheEstimate {
  const opts: CacheEstimateOptions =
    typeof optionsOrBypass === "boolean"
      ? { bypassCacheVeto: optionsOrBypass }
      : optionsOrBypass;

  const bypassCacheVeto = Boolean(opts.bypassCacheVeto);
  const timeSinceLastCallMs =
    typeof opts.timeSinceLastCallMs === "number" && Number.isFinite(opts.timeSinceLastCallMs)
      ? Math.max(0, opts.timeSinceLastCallMs)
      : null;
  const cacheCompactionReset = Boolean(opts.cacheResetAfterCompaction);

  const cur = policy.tiers[currentTier];
  const tgt = policy.tiers[targetTier];
  const curRates = resolveTierRates(cur);
  const tgtRates = resolveTierRates(tgt);
  const crossProvider = cur.provider !== tgt.provider || cur.model !== tgt.model;
  const horizon = Math.max(1, policy.cacheEstimator.minRemainingTurns);

  const rawPrefix = extractPrefixTokens(policy, lastUsage, contextTokensEstimate);
  const expiredByTtl =
    timeSinceLastCallMs !== null &&
    curRates.cacheTtlMs > 0 &&
    timeSinceLastCallMs > curRates.cacheTtlMs;
  const cacheWarm =
    !cacheCompactionReset &&
    !expiredByTtl &&
    rawPrefix.cachedPrefixTokens > 0;

  const totalInputTokens = rawPrefix.cachedPrefixTokens + rawPrefix.uncachedTokens;
  const cachedPrefixTokens = cacheWarm ? rawPrefix.cachedPrefixTokens : 0;
  const uncachedTokens = cacheWarm ? rawPrefix.uncachedTokens : totalInputTokens;
  const avgOutputTokens = rawPrefix.avgOutputTokens;

  // Staying on currentTier:
  // - If cacheWarm is true, prefix hits curRates.cacheReadPerM on all horizon turns.
  // - If cold (expired TTL or post-compaction), turn 1 pays curRates.cacheWritePerM on prefix
  //   (or inputPerM if no separate write rate) and subsequent turns read warm at cacheReadPerM.
  const stayTurnWarmCost =
    (uncachedTokens / 1_000_000) * curRates.inputPerM +
    (cachedPrefixTokens / 1_000_000) * curRates.cacheReadPerM +
    (avgOutputTokens / 1_000_000) * curRates.outputPerM;

  let stayCostUsd: number;
  if (cacheWarm) {
    stayCostUsd = stayTurnWarmCost * horizon;
  } else {
    const potentialWarmPrefix = rawPrefix.cachedPrefixTokens;
    const stayColdFirstTurn =
      (rawPrefix.uncachedTokens / 1_000_000) * curRates.inputPerM +
      (potentialWarmPrefix / 1_000_000) * curRates.cacheWritePerM +
      (avgOutputTokens / 1_000_000) * curRates.outputPerM;
    const stayWarmLaterTurn =
      (rawPrefix.uncachedTokens / 1_000_000) * curRates.inputPerM +
      (potentialWarmPrefix / 1_000_000) * curRates.cacheReadPerM +
      (avgOutputTokens / 1_000_000) * curRates.outputPerM;
    stayCostUsd = stayColdFirstTurn + Math.max(0, horizon - 1) * stayWarmLaterTurn;
  }

  // Switching to targetTier:
  // On turn 1 after a switch (or cold start), target provider prefix cache is cold and pays
  // tgtRates.cacheWritePerM across the prefix + tgtRates.inputPerM on uncached tokens.
  const targetPrefixToWarm = rawPrefix.cachedPrefixTokens;
  const switchColdTurnCost =
    (rawPrefix.uncachedTokens / 1_000_000) * tgtRates.inputPerM +
    (targetPrefixToWarm / 1_000_000) * tgtRates.cacheWritePerM +
    (avgOutputTokens / 1_000_000) * tgtRates.outputPerM;
  const switchWarmTurnCost =
    (rawPrefix.uncachedTokens / 1_000_000) * tgtRates.inputPerM +
    (targetPrefixToWarm / 1_000_000) * tgtRates.cacheReadPerM +
    (avgOutputTokens / 1_000_000) * tgtRates.outputPerM;

  const switchCostUsd = crossProvider
    ? switchColdTurnCost + Math.max(0, horizon - 1) * switchWarmTurnCost
    : stayCostUsd;

  const deltaUsd = switchCostUsd - stayCostUsd;

  if (currentTier === targetTier) {
    return {
      currentTier,
      targetTier,
      crossProvider: false,
      horizonTurns: horizon,
      cacheWarm,
      timeSinceLastCallMs,
      cacheTtlMs: curRates.cacheTtlMs,
      cacheCompactionReset,
      uncachedTokens,
      cachedPrefixTokens,
      avgOutputTokens,
      stayCacheReadPerM: curRates.cacheReadPerM,
      switchCacheWritePerM: tgtRates.cacheWritePerM,
      stayCostUsd,
      switchCostUsd: stayCostUsd,
      deltaUsd: 0,
      approved: true,
      reason: "same-tier",
    };
  }

  // Never veto safety escalations or forced failovers.
  if (bypassCacheVeto || tierRank(targetTier) > tierRank(currentTier)) {
    return {
      currentTier,
      targetTier,
      crossProvider,
      horizonTurns: horizon,
      cacheWarm,
      timeSinceLastCallMs,
      cacheTtlMs: curRates.cacheTtlMs,
      cacheCompactionReset,
      uncachedTokens,
      cachedPrefixTokens,
      avgOutputTokens,
      stayCacheReadPerM: curRates.cacheReadPerM,
      switchCacheWritePerM: tgtRates.cacheWritePerM,
      stayCostUsd,
      switchCostUsd,
      deltaUsd,
      approved: true,
      reason: bypassCacheVeto ? "forced-signal-override" : "escalation-allowed",
    };
  }

  if (!policy.cacheEstimator.enabled) {
    return {
      currentTier,
      targetTier,
      crossProvider,
      horizonTurns: horizon,
      cacheWarm,
      timeSinceLastCallMs,
      cacheTtlMs: curRates.cacheTtlMs,
      cacheCompactionReset,
      uncachedTokens,
      cachedPrefixTokens,
      avgOutputTokens,
      stayCacheReadPerM: curRates.cacheReadPerM,
      switchCacheWritePerM: tgtRates.cacheWritePerM,
      stayCostUsd,
      switchCostUsd,
      deltaUsd,
      approved: true,
      reason: "estimator-disabled",
    };
  }

  // If the current cache is already cold (TTL expired or reset after compaction), there is no warm
  // prefix penalty to preserve on currentTier.
  const approved = switchCostUsd + policy.cacheEstimator.safetyMarginUsd < stayCostUsd;
  const coldTag = cacheCompactionReset
    ? "post-compaction-cold"
    : expiredByTtl
      ? "ttl-expired-cold"
      : "cold-prefix";

  return {
    currentTier,
    targetTier,
    crossProvider,
    horizonTurns: horizon,
    cacheWarm,
    timeSinceLastCallMs,
    cacheTtlMs: curRates.cacheTtlMs,
    cacheCompactionReset,
    uncachedTokens,
    cachedPrefixTokens,
    avgOutputTokens,
    stayCacheReadPerM: curRates.cacheReadPerM,
    switchCacheWritePerM: tgtRates.cacheWritePerM,
    stayCostUsd,
    switchCostUsd,
    deltaUsd,
    approved,
    reason: approved
      ? `net-savings=$${(-deltaUsd).toFixed(6)} over ${horizon} turns (${cacheWarm ? "warm" : coldTag})`
      : `vetoed-cold-cache-penalty=$${deltaUsd.toFixed(6)} over ${horizon} turns`,
  };
}
