import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { EngineName, PolicyConfig, ThinkingLevel, TierName } from "./types.ts";

export const DEFAULT_POLICY: PolicyConfig = {
  version: "1.0.0",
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

    // Look ahead to decide whether the nested block is a list or mapping.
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

function str(val: unknown, fallback: string): string {
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : fallback;
}

function strList(val: unknown, fallback: string[]): string[] {
  if (!Array.isArray(val)) return fallback;
  const out = val.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
  return out.length > 0 ? out : fallback;
}

export function loadPolicy(cwd: string, explicitPath?: string): { policy: PolicyConfig; sourcePath: string } {
  const candidate =
    explicitPath ||
    process.env.ROUTED_PI_POLICY_PATH ||
    join(cwd, "routing-policy.yaml");

  const policy: PolicyConfig = structuredClone(DEFAULT_POLICY);
  if (!existsSync(candidate)) {
    return { policy, sourcePath: "builtin-defaults" };
  }

  let parsed: Record<string, unknown> = {};
  try {
    const raw = readFileSync(candidate, "utf8");
    parsed = candidate.endsWith(".json") ? JSON.parse(raw) : parseSimpleYaml(raw);
  } catch {
    return { policy, sourcePath: `${candidate} (parse-fallback)` };
  }

  policy.version = str(parsed.version, policy.version);
  policy.engine = asEngine(process.env.ROUTED_PI_ENGINE || parsed.engine, policy.engine);
  policy.traceDir = str(process.env.ROUTED_PI_TRACE_DIR || parsed.traceDir, policy.traceDir);

  const b = (parsed.baselineConfigA ?? {}) as Record<string, unknown>;
  policy.baselineConfigA = {
    provider: str(b.provider, policy.baselineConfigA.provider),
    model: str(b.model, policy.baselineConfigA.model),
    inputPerM: num(b.inputPerM, policy.baselineConfigA.inputPerM),
    outputPerM: num(b.outputPerM, policy.baselineConfigA.outputPerM),
    cachedReadMultiplier: num(b.cachedReadMultiplier, policy.baselineConfigA.cachedReadMultiplier),
  };

  const fp = (parsed.floorPolicy ?? {}) as Record<string, unknown>;
  policy.floorPolicy = {
    floorTier: asTier(fp.floorTier, policy.floorPolicy.floorTier),
    criticalFloorTier: asTier(fp.criticalFloorTier, policy.floorPolicy.criticalFloorTier),
    floorPaths: strList(fp.floorPaths, policy.floorPolicy.floorPaths),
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
    safetyMarginUsd: num(ce.safetyMarginUsd, policy.cacheEstimator.safetyMarginUsd),
    defaultCachedShare: num(ce.defaultCachedShare, policy.cacheEstimator.defaultCachedShare),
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
    policy.tiers[t] = {
      provider: str(rawTier.provider, policy.tiers[t].provider),
      model: str(rawTier.model, policy.tiers[t].model),
      thinkingLevel: asThinking(rawTier.thinkingLevel, policy.tiers[t].thinkingLevel),
      inputPerM: num(rawTier.inputPerM, policy.tiers[t].inputPerM),
      outputPerM: num(rawTier.outputPerM, policy.tiers[t].outputPerM),
      cachedReadMultiplier: num(rawTier.cachedReadMultiplier, policy.tiers[t].cachedReadMultiplier),
      contextWindow: num(rawTier.contextWindow, policy.tiers[t].contextWindow),
      freeTier: typeof rawTier.freeTier === "boolean" ? rawTier.freeTier : policy.tiers[t].freeTier,
      fallbacks: strList(rawTier.fallbacks, policy.tiers[t].fallbacks),
    };
  }

  return { policy, sourcePath: candidate };
}
