import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { EngineName, PolicyConfig, ThinkingLevel, TierName } from "./types.ts";

export const DEFAULT_POLICY: PolicyConfig = {
  version: "1.1.0",
  engine: "heuristic",
  traceDir: "traces",
  baselineConfigA: {
    provider: "google",
    model: "gemini-4-hydrogen",
    inputPerM: 1.5,
    outputPerM: 7.5,
    cachedReadMultiplier: 0.05,
  },
  floorPolicy: {
    floorTier: "standard",
    criticalFloorTier: "premium",
    floorPaths: ["review", "plan", "architecture", "security", "audit", "migration"],
  },
  budgets: {
    maxTaskReferenceCostUsd: 0.25,
    maxTaskActualCostUsd: 0.1,
    latencyTargetMs: 8000,
    maxTurnLatencyMs: 25000,
  },
  smallLlmRouter: {
    provider: "openrouter",
    model: "nvidia/nemotron-3-ultra-550b-a55b:free",
    timeoutMs: 4000,
    maxTokens: 120,
  },
  cacheEstimator: {
    enabled: true,
    minRemainingTurns: 2,
    safetyMarginUsd: 0.00002,
    defaultCachedShare: 0.7,
  },
  signals: {
    consecutiveFailuresToEscalate: 2,
    cleanReadStreakToStepDown: 2,
    rateLimitCooldownMs: 45000,
    contextPressureRatio: 0.65,
    compactionTier: "standard",
  },
  tiers: {
    economy: {
      provider: "openrouter",
      model: "nvidia/nemotron-3-ultra-550b-a55b:free",
      thinkingLevel: "low",
      inputPerM: 0.25,
      outputPerM: 2.0,
      cachedReadMultiplier: 1.0,
      cacheReadPerM: 0.25,
      cacheWritePerM: 0.25,
      cacheWriteMultiplier: 1.0,
      cacheTtlMs: 300000,
      contextWindow: 1000000,
      freeTier: true,
      fallbacks: ["google/gemini-4-hydrogen"],
    },
    standard: {
      provider: "google",
      model: "gemini-4-hydrogen",
      thinkingLevel: "medium",
      inputPerM: 1.5,
      outputPerM: 7.5,
      cachedReadMultiplier: 0.05,
      cacheReadPerM: 0.075,
      cacheWritePerM: 1.5,
      cacheWriteMultiplier: 1.0,
      cacheTtlMs: 300000,
      contextWindow: 1000000,
      freeTier: true,
      fallbacks: ["openrouter/nvidia/nemotron-3-ultra-550b-a55b:free"],
    },
    premium: {
      provider: "google",
      model: "gemini-4-hydrogen",
      thinkingLevel: "high",
      inputPerM: 1.5,
      outputPerM: 7.5,
      cachedReadMultiplier: 0.05,
      cacheReadPerM: 0.075,
      cacheWritePerM: 1.5,
      cacheWriteMultiplier: 1.0,
      cacheTtlMs: 300000,
      contextWindow: 1000000,
      freeTier: true,
      fallbacks: ["openrouter/nvidia/nemotron-3-ultra-550b-a55b:free"],
    },
  },
};

function stripComment(line: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (ch === "#" && !inSingle && !inDouble) return line.slice(0, i);
  }
  return line;
}

function parseScalar(raw: string): unknown {
  const s = raw.trim();
  if (s === "true") return true;
  if (s === "false") return false;
  if (s === "null" || s === "~") return null;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

/**
 * Lightweight zero-dependency YAML subset parser for routing-policy.yaml.
 * Supports nested mappings and `- item` string/scalar lists.
 */
export function parseSimpleYaml(text: string): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  const stack: Array<{ indent: number; container: Record<string, unknown> | unknown[] }> = [
    { indent: -1, container: root },
  ];

  const lines = text.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const cleaned = stripComment(lines[idx]).replace(/\t/g, "  ");
    if (!cleaned.trim()) continue;
    const indent = cleaned.search(/\S/);
    const trimmed = cleaned.trim();

    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) {
      stack.pop();
    }
    const parent = stack[stack.length - 1].container;

    if (trimmed.startsWith("- ")) {
      if (Array.isArray(parent)) {
        parent.push(parseScalar(trimmed.slice(2)));
      }
      continue;
    }

    const colon = trimmed.indexOf(":");
    if (colon === -1 || Array.isArray(parent)) continue;
    const key = trimmed.slice(0, colon).trim();
    const rest = trimmed.slice(colon + 1).trim();

    if (rest) {
      parent[key] = parseScalar(rest);
      continue;
    }

    let nextIsList = false;
    for (let look = idx + 1; look < lines.length; look += 1) {
      const nextClean = stripComment(lines[look]).trim();
      if (!nextClean) continue;
      nextIsList = nextClean.startsWith("- ");
      break;
    }

    if (nextIsList) {
      const arr: unknown[] = [];
      parent[key] = arr;
      stack.push({ indent, container: arr });
    } else {
      const obj: Record<string, unknown> = {};
      parent[key] = obj;
      stack.push({ indent, container: obj });
    }
  }
  return root;
}

function asTier(val: unknown, fallback: TierName): TierName {
  return val === "economy" || val === "standard" || val === "premium" ? val : fallback;
}

function asEngine(val: unknown, fallback: EngineName): EngineName {
  return val === "heuristic" || val === "small-llm" ? val : fallback;
}

function asThinking(val: unknown, fallback: ThinkingLevel): ThinkingLevel {
  const valid: ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
  return typeof val === "string" && valid.includes(val as ThinkingLevel)
    ? (val as ThinkingLevel)
    : fallback;
}

function num(val: unknown, fallback: number): number {
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

function posNum(val: unknown, fallback: number): number {
  return typeof val === "number" && Number.isFinite(val) && val >= 0 ? val : fallback;
}

function str(val: unknown, fallback: string): string {
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : fallback;
}

function strList(val: unknown, fallback: string[]): string[] {
  if (!Array.isArray(val)) return fallback;
  const out = val.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  return out.length > 0 ? out : fallback;
}

export function validatePolicyConfig(policy: PolicyConfig): string[] {
  const errors: string[] = [];
  if (policy.budgets.maxTaskReferenceCostUsd <= 0) {
    errors.push("budgets.maxTaskReferenceCostUsd must be > 0");
  }
  if (policy.budgets.maxTaskActualCostUsd < 0) {
    errors.push("budgets.maxTaskActualCostUsd must be >= 0");
  }
  if (policy.budgets.latencyTargetMs <= 0) {
    errors.push("budgets.latencyTargetMs must be > 0");
  }
  if (policy.budgets.maxTurnLatencyMs < policy.budgets.latencyTargetMs) {
    errors.push("budgets.maxTurnLatencyMs must be >= latencyTargetMs");
  }
  if (policy.cacheEstimator.minRemainingTurns < 1) {
    errors.push("cacheEstimator.minRemainingTurns must be >= 1");
  }
  if (policy.cacheEstimator.defaultCachedShare < 0 || policy.cacheEstimator.defaultCachedShare > 1) {
    errors.push("cacheEstimator.defaultCachedShare must be between 0 and 1");
  }
  for (const tierName of ["economy", "standard", "premium"] as TierName[]) {
    const t = policy.tiers[tierName];
    if (t.inputPerM < 0 || t.outputPerM < 0) {
      errors.push(`tiers.${tierName} prices must be >= 0`);
    }
    if (t.cacheTtlMs < 0) {
      errors.push(`tiers.${tierName}.cacheTtlMs must be >= 0`);
    }
  }
  return errors;
}

export function parsePolicyText(
  raw: string,
  envEngine?: string,
  envTraceDir?: string,
): { policy: PolicyConfig; validationErrors: string[] } {
  const policy: PolicyConfig = structuredClone(DEFAULT_POLICY);
  const parsed = raw.trim().startsWith("{")
    ? (JSON.parse(raw) as Record<string, unknown>)
    : parseSimpleYaml(raw);

  policy.version = str(parsed.version, policy.version);
  policy.engine = asEngine(envEngine || parsed.engine, policy.engine);
  policy.traceDir = str(envTraceDir || parsed.traceDir, policy.traceDir);

  const b = (parsed.baselineConfigA ?? {}) as Record<string, unknown>;
  policy.baselineConfigA = {
    provider: str(b.provider, policy.baselineConfigA.provider),
    model: str(b.model, policy.baselineConfigA.model),
    inputPerM: posNum(b.inputPerM, policy.baselineConfigA.inputPerM),
    outputPerM: posNum(b.outputPerM, policy.baselineConfigA.outputPerM),
    cachedReadMultiplier: posNum(b.cachedReadMultiplier, policy.baselineConfigA.cachedReadMultiplier),
  };

  const fp = (parsed.floorPolicy ?? {}) as Record<string, unknown>;
  policy.floorPolicy = {
    floorTier: asTier(fp.floorTier, policy.floorPolicy.floorTier),
    criticalFloorTier: asTier(fp.criticalFloorTier, policy.floorPolicy.criticalFloorTier),
    floorPaths: strList(fp.floorPaths, policy.floorPolicy.floorPaths),
  };

  const bg = (parsed.budgets ?? {}) as Record<string, unknown>;
  policy.budgets = {
    maxTaskReferenceCostUsd: posNum(
      bg.maxTaskReferenceCostUsd,
      policy.budgets.maxTaskReferenceCostUsd,
    ),
    maxTaskActualCostUsd: posNum(
      bg.maxTaskActualCostUsd,
      policy.budgets.maxTaskActualCostUsd,
    ),
    latencyTargetMs: posNum(bg.latencyTargetMs, policy.budgets.latencyTargetMs),
    maxTurnLatencyMs: posNum(bg.maxTurnLatencyMs, policy.budgets.maxTurnLatencyMs),
  };

  const sl = (parsed.smallLlmRouter ?? {}) as Record<string, unknown>;
  policy.smallLlmRouter = {
    provider: str(sl.provider, policy.smallLlmRouter.provider),
    model: str(sl.model, policy.smallLlmRouter.model),
    timeoutMs: num(sl.timeoutMs, policy.smallLlmRouter.timeoutMs),
    maxTokens: num(sl.maxTokens, policy.smallLlmRouter.maxTokens),
  };

  const ce = (parsed.cacheEstimator ?? {}) as Record<string, unknown>;
  policy.cacheEstimator = {
    enabled: typeof ce.enabled === "boolean" ? ce.enabled : policy.cacheEstimator.enabled,
    minRemainingTurns: num(ce.minRemainingTurns, policy.cacheEstimator.minRemainingTurns),
    safetyMarginUsd: posNum(ce.safetyMarginUsd, policy.cacheEstimator.safetyMarginUsd),
    defaultCachedShare: posNum(ce.defaultCachedShare, policy.cacheEstimator.defaultCachedShare),
  };

  const sig = (parsed.signals ?? {}) as Record<string, unknown>;
  policy.signals = {
    consecutiveFailuresToEscalate: num(
      sig.consecutiveFailuresToEscalate,
      policy.signals.consecutiveFailuresToEscalate,
    ),
    cleanReadStreakToStepDown: num(
      sig.cleanReadStreakToStepDown,
      policy.signals.cleanReadStreakToStepDown,
    ),
    rateLimitCooldownMs: num(sig.rateLimitCooldownMs, policy.signals.rateLimitCooldownMs),
    contextPressureRatio: num(sig.contextPressureRatio, policy.signals.contextPressureRatio),
    compactionTier: asTier(sig.compactionTier, policy.signals.compactionTier),
  };

  const tiers = (parsed.tiers ?? {}) as Record<string, Record<string, unknown>>;
  for (const t of ["economy", "standard", "premium"] as TierName[]) {
    const rawTier = tiers[t];
    if (!rawTier) continue;
    const inputPerM = posNum(rawTier.inputPerM, policy.tiers[t].inputPerM);
    const cachedReadMultiplier = posNum(
      rawTier.cachedReadMultiplier,
      policy.tiers[t].cachedReadMultiplier,
    );
    const cacheWriteMultiplier = posNum(
      rawTier.cacheWriteMultiplier,
      policy.tiers[t].cacheWriteMultiplier ?? 1.0,
    );
    policy.tiers[t] = {
      provider: str(rawTier.provider, policy.tiers[t].provider),
      model: str(rawTier.model, policy.tiers[t].model),
      thinkingLevel: asThinking(rawTier.thinkingLevel, policy.tiers[t].thinkingLevel),
      inputPerM,
      outputPerM: posNum(rawTier.outputPerM, policy.tiers[t].outputPerM),
      cachedReadMultiplier,
      cacheReadPerM:
        typeof rawTier.cacheReadPerM === "number"
          ? posNum(rawTier.cacheReadPerM, inputPerM * cachedReadMultiplier)
          : inputPerM * cachedReadMultiplier,
      cacheWritePerM:
        typeof rawTier.cacheWritePerM === "number"
          ? posNum(rawTier.cacheWritePerM, inputPerM * cacheWriteMultiplier)
          : inputPerM * cacheWriteMultiplier,
      cacheWriteMultiplier,
      cacheTtlMs: posNum(rawTier.cacheTtlMs, policy.tiers[t].cacheTtlMs),
      contextWindow: num(rawTier.contextWindow, policy.tiers[t].contextWindow),
      freeTier: typeof rawTier.freeTier === "boolean" ? rawTier.freeTier : policy.tiers[t].freeTier,
      fallbacks: strList(rawTier.fallbacks, policy.tiers[t].fallbacks),
    };
  }

  return { policy, validationErrors: validatePolicyConfig(policy) };
}

export function loadPolicy(
  cwd: string,
  explicitPath?: string,
): { policy: PolicyConfig; sourcePath: string; validationErrors?: string[] } {
  const candidate =
    explicitPath ||
    process.env.ROUTED_PI_POLICY_PATH ||
    join(cwd, "routing-policy.yaml");

  if (!existsSync(candidate)) {
    return { policy: structuredClone(DEFAULT_POLICY), sourcePath: "builtin-defaults" };
  }

  try {
    const raw = readFileSync(candidate, "utf8");
    const { policy, validationErrors } = parsePolicyText(
      raw,
      process.env.ROUTED_PI_ENGINE,
      process.env.ROUTED_PI_TRACE_DIR,
    );
    return { policy, sourcePath: candidate, validationErrors };
  } catch {
    return {
      policy: structuredClone(DEFAULT_POLICY),
      sourcePath: `${candidate} (parse-fallback)`,
    };
  }
}
