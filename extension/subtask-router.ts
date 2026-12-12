import { randomUUID } from "node:crypto";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  computeReferenceSpendUsd,
  computeTurnCostUsd,
  tierRank,
} from "./cache-estimator.ts";
import { detectFloorLock, maxTier, type RoutingEngine } from "./engines.ts";
import type { PolicyConfig, ThinkingLevel, TierName, UsageSnapshot } from "./types.ts";

export interface SubtaskSpec {
  taskKind: "inspect" | "summarize" | "verify" | "plan" | "implement";
  goal: string;
  relevantFiles: string[];
  contextSummary: string;
  constraints: string[];
  expectedOutput: string;
}

export interface SubtaskResult {
  subtaskId: string;
  taskKind: SubtaskSpec["taskKind"];
  tier: TierName;
  thinkingLevel: ThinkingLevel;
  model: string;
  policyRulesApplied: string[];
  contextBytes: number;
  estimatedContextTokens: number;
  summary: string;
  usage: UsageSnapshot;
  actualCostUsd: number;
  referenceCostUsd: number;
  configACostUsd: number;
}

export function normalizeSubtaskSpec(raw: Record<string, unknown>): SubtaskSpec {
  const kindRaw = typeof raw.taskKind === "string" ? raw.taskKind.trim() : "inspect";
  const taskKind: SubtaskSpec["taskKind"] =
    kindRaw === "inspect" ||
    kindRaw === "summarize" ||
    kindRaw === "verify" ||
    kindRaw === "plan" ||
    kindRaw === "implement"
      ? kindRaw
      : "inspect";

  const strList = (val: unknown): string[] =>
    Array.isArray(val)
      ? val.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
      : [];

  return {
    taskKind,
    goal: typeof raw.goal === "string" && raw.goal.trim() ? raw.goal.trim() : "Complete sub-task",
    relevantFiles: strList(raw.relevantFiles),
    contextSummary:
      typeof raw.contextSummary === "string" ? raw.contextSummary.trim() : "",
    constraints: strList(raw.constraints),
    expectedOutput:
      typeof raw.expectedOutput === "string" && raw.expectedOutput.trim()
        ? raw.expectedOutput.trim()
        : "Concise structured summary",
  };
}

/**
 * Builds an isolated, minimal single-message prompt containing ONLY the written sub-task spec.
 * Never includes the parent session's full conversation history.
 */
export function buildIsolatedSubtaskPrompt(spec: SubtaskSpec): string {
  const lines = [
    `Sub-task kind: ${spec.taskKind}`,
    `Goal: ${spec.goal}`,
    `Relevant files: ${spec.relevantFiles.length > 0 ? spec.relevantFiles.join(", ") : "none"}`,
    `Context summary: ${spec.contextSummary || "none"}`,
    `Constraints: ${spec.constraints.length > 0 ? spec.constraints.join("; ") : "none"}`,
    `Expected output: ${spec.expectedOutput}`,
    "Return only a compact, factual result matching Expected output.",
  ];
  return lines.join("\n");
}

function parseSubtaskUsage(raw: unknown): UsageSnapshot {
  const u = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cost = (u.cost && typeof u.cost === "object" ? u.cost : {}) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    input: n(u.input),
    output: n(u.output),
    cacheRead: n(u.cacheRead),
    cacheWrite: n(u.cacheWrite),
    reasoning: n(u.reasoning),
    totalTokens: n(u.totalTokens),
    costTotalUsd: n(cost.total),
  };
}

export async function executeSubtask(params: {
  rawSpec: Record<string, unknown>;
  policy: PolicyConfig;
  engine: RoutingEngine;
  parentFloorLock: TierName | null;
  cumulativeReferenceCostUsd: number;
  cumulativeActualCostUsd: number;
  ctx: ExtensionContext;
  resolveModel: (
    tier: TierName,
    ctx: ExtensionContext,
    minTier: TierName | null,
  ) => { model: Model<Api>; resolvedTier: TierName } | null;
  writeTrace: (cwd: string, hook: string, payload: Record<string, unknown>) => void;
}): Promise<SubtaskResult> {
  const {
    rawSpec,
    policy,
    engine,
    parentFloorLock,
    cumulativeReferenceCostUsd,
    cumulativeActualCostUsd,
    ctx,
    resolveModel,
    writeTrace,
  } = params;

  const spec = normalizeSubtaskSpec(rawSpec);
  const isolatedPrompt = buildIsolatedSubtaskPrompt(spec);
  const contextBytes = Buffer.byteLength(isolatedPrompt, "utf8");
  const estimatedContextTokens = Math.max(1, Math.round(contextBytes / 4));

  const specFloor = detectFloorLock(`${spec.taskKind} ${spec.goal} ${spec.contextSummary}`, policy);
  const effectiveFloor =
    parentFloorLock && specFloor
      ? maxTier(parentFloorLock, specFloor)
      : parentFloorLock || specFloor;

  const proposal = await engine.decide(
    {
      phase: "subtask",
      turnIndex: 0,
      promptText: `${spec.taskKind}: ${spec.goal}`,
      currentTier: "standard",
      floorLock: effectiveFloor,
      lastToolNames: [],
      lastToolErrors: 0,
      consecutiveErrors: 0,
      cleanReadStreak: 0,
      lastUsage: null,
      contextTokensEstimate: estimatedContextTokens,
      signals: [],
      cooldowns: {},
      cumulativeReferenceCostUsd,
      cumulativeActualCostUsd,
    },
    policy,
    ctx,
  );

  const policyRulesApplied: string[] = [];
  let chosenTier: TierName = effectiveFloor ? maxTier(proposal.tier, effectiveFloor) : proposal.tier;
  if (effectiveFloor && tierRank(chosenTier) > tierRank(proposal.tier)) {
    policyRulesApplied.push(`floor_lock:${effectiveFloor}`);
  }

  let chosenThinking: ThinkingLevel = proposal.thinkingLevel || policy.tiers[chosenTier].thinkingLevel;

  // Enforce task-level cost ceiling on sub-tasks without violating floorLock.
  const budgetExceeded =
    cumulativeReferenceCostUsd >= policy.budgets.maxTaskReferenceCostUsd ||
    (policy.budgets.maxTaskActualCostUsd > 0 &&
      cumulativeActualCostUsd >= policy.budgets.maxTaskActualCostUsd);

  if (budgetExceeded) {
    if (!effectiveFloor || tierRank("economy") >= tierRank(effectiveFloor)) {
      chosenTier = "economy";
      chosenThinking = policy.tiers.economy.thinkingLevel;
      policyRulesApplied.push("budget_step_down:economy");
    } else {
      policyRulesApplied.push(`budget_blocked_by_floor:${effectiveFloor}`);
    }
  }

  const resolved = resolveModel(chosenTier, ctx, effectiveFloor);
  if (!resolved) {
    throw new Error(`No available model for sub-task tier "${chosenTier}" (floor=${effectiveFloor ?? "none"})`);
  }

  const subtaskId = randomUUID();
  const modelId = `${resolved.model.provider}/${resolved.model.id}`;
  const finalThinking: ThinkingLevel = resolved.model.reasoning ? chosenThinking : "off";

  writeTrace(ctx.cwd, "subtask_dispatch", {
    subtaskId,
    taskKind: spec.taskKind,
    tier: resolved.resolvedTier,
    thinkingLevel: finalThinking,
    model: modelId,
    floorLock: effectiveFloor,
    policyRulesApplied,
    contextBytes,
    estimatedContextTokens,
    parentHistoryIncluded: false,
    reason: proposal.reason,
  });

  const response = await ctx.modelRegistry.complete(
    resolved.model,
    {
      messages: [
        {
          role: "user" as const,
          content: [{ type: "text" as const, text: isolatedPrompt }],
          timestamp: Date.now(),
        },
      ],
    },
    {
      maxTokens: 1024,
      cacheRetention: "none",
      sessionId: subtaskId,
      thinkingLevel: finalThinking,
    },
  );

  const summary = response.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text)
    .join("\n")
    .trim();

  const usage = parseSubtaskUsage(response.usage);
  const tierCfg = policy.tiers[resolved.resolvedTier];
  const actualCostUsd =
    usage.costTotalUsd > 0
      ? usage.costTotalUsd
      : tierCfg.freeTier
        ? 0
        : computeTurnCostUsd(tierCfg, usage);
  const referenceCostUsd = computeReferenceSpendUsd(tierCfg, usage);
  const configACostUsd = computeTurnCostUsd(policy.baselineConfigA, usage);

  const result: SubtaskResult = {
    subtaskId,
    taskKind: spec.taskKind,
    tier: resolved.resolvedTier,
    thinkingLevel: finalThinking,
    model: modelId,
    policyRulesApplied,
    contextBytes,
    estimatedContextTokens,
    summary,
    usage,
    actualCostUsd,
    referenceCostUsd,
    configACostUsd,
  };

  writeTrace(ctx.cwd, "subtask_result", {
    subtaskId,
    taskKind: spec.taskKind,
    tier: result.tier,
    thinkingLevel: result.thinkingLevel,
    model: result.model,
    contextBytes,
    estimatedContextTokens,
    outputChars: summary.length,
    usage,
    actualCostUsd,
    referenceCostUsd,
    configACostUsd,
  });

  return result;
}
