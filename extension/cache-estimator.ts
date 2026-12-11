import type { CacheEstimate, PolicyConfig, TierName, UsageSnapshot } from "./types.ts";

const TIER_RANK: Record<TierName, number> = {
  economy: 1,
  standard: 2,
  premium: 3,
};

export function tierRank(tier: TierName): number {
  return TIER_RANK[tier];
}

export function computeTurnCostUsd(
  pricing: { inputPerM: number; outputPerM: number; cachedReadMultiplier: number },
  usage: UsageSnapshot,
): number {
  const uncachedCost = (usage.input / 1_000_000) * pricing.inputPerM;
  const cachedReadCost =
    (usage.cacheRead / 1_000_000) * pricing.inputPerM * pricing.cachedReadMultiplier;
  const cacheWriteCost = (usage.cacheWrite / 1_000_000) * pricing.inputPerM;
  const outputCost = (usage.output / 1_000_000) * pricing.outputPerM;
  return uncachedCost + cachedReadCost + cacheWriteCost + outputCost;
}

export function computeReferenceSpendUsd(
  pricing: { inputPerM: number; outputPerM: number },
  usage: UsageSnapshot,
): number {
  const inputTokens = usage.input + usage.cacheRead + usage.cacheWrite;
  return (inputTokens / 1_000_000) * pricing.inputPerM +
    (usage.output / 1_000_000) * pricing.outputPerM;
}

/**
 * Pre-switch cache-cost break-even estimator.
 * Evaluates whether switching from `currentTier` to `targetTier` saves money over
 * `minRemainingTurns` after accounting for cold-prefix cache invalidation.
 */
export function estimateSwitchCost(
  policy: PolicyConfig,
  currentTier: TierName,
  targetTier: TierName,
  lastUsage: UsageSnapshot | null,
  contextTokensEstimate: number,
  bypassCacheVeto = false,
): CacheEstimate {
  const cur = policy.tiers[currentTier];
  const tgt = policy.tiers[targetTier];
  const crossProvider = cur.provider !== tgt.provider || cur.model !== tgt.model;
  const horizon = Math.max(1, policy.cacheEstimator.minRemainingTurns);

  let cachedPrefixTokens = 0;
  let uncachedTokens = 1000;
  let avgOutputTokens = 250;

  if (lastUsage && lastUsage.input + lastUsage.cacheRead > 0) {
    cachedPrefixTokens =
      lastUsage.cacheRead > 0
        ? lastUsage.cacheRead
        : Math.round(
            (lastUsage.input + lastUsage.cacheRead) * policy.cacheEstimator.defaultCachedShare,
          );
    uncachedTokens = Math.max(
      200,
      lastUsage.input + lastUsage.cacheRead - cachedPrefixTokens,
    );
    avgOutputTokens = Math.max(80, lastUsage.output || 250);
  } else if (contextTokensEstimate > 0) {
    cachedPrefixTokens = Math.round(
      contextTokensEstimate * policy.cacheEstimator.defaultCachedShare,
    );
    uncachedTokens = Math.max(200, contextTokensEstimate - cachedPrefixTokens);
  }

  const stayTurnCost =
    (uncachedTokens / 1_000_000) * cur.inputPerM +
    (cachedPrefixTokens / 1_000_000) * cur.inputPerM * cur.cachedReadMultiplier +
    (avgOutputTokens / 1_000_000) * cur.outputPerM;
  const stayCostUsd = stayTurnCost * horizon;

  // On a switch turn, provider-side prefix cache is cold (1.0x input cost on all prefix tokens).
  const switchColdTurnCost =
    ((uncachedTokens + cachedPrefixTokens) / 1_000_000) * tgt.inputPerM +
    (avgOutputTokens / 1_000_000) * tgt.outputPerM;
  const switchWarmTurnCost =
    (uncachedTokens / 1_000_000) * tgt.inputPerM +
    (cachedPrefixTokens / 1_000_000) * tgt.inputPerM * tgt.cachedReadMultiplier +
    (avgOutputTokens / 1_000_000) * tgt.outputPerM;

  const switchCostUsd =
    switchColdTurnCost + Math.max(0, horizon - 1) * switchWarmTurnCost;
  const deltaUsd = switchCostUsd - stayCostUsd;

  if (currentTier === targetTier) {
    return {
      currentTier,
      targetTier,
      crossProvider: false,
      horizonTurns: horizon,
      uncachedTokens,
      cachedPrefixTokens,
      avgOutputTokens,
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
      uncachedTokens,
      cachedPrefixTokens,
      avgOutputTokens,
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
      uncachedTokens,
      cachedPrefixTokens,
      avgOutputTokens,
      stayCostUsd,
      switchCostUsd,
      deltaUsd,
      approved: true,
      reason: "estimator-disabled",
    };
  }

  const approved = switchCostUsd + policy.cacheEstimator.safetyMarginUsd < stayCostUsd;
  return {
    currentTier,
    targetTier,
    crossProvider,
    horizonTurns: horizon,
    uncachedTokens,
    cachedPrefixTokens,
    avgOutputTokens,
    stayCostUsd,
    switchCostUsd,
    deltaUsd,
    approved,
    reason: approved
      ? `net-savings=$${(-deltaUsd).toFixed(6)} over ${horizon} turns`
      : `vetoed-cold-cache-penalty=$${deltaUsd.toFixed(6)} over ${horizon} turns`,
  };
}
