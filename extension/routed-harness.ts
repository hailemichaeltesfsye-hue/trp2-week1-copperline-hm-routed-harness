import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  computeReferenceSpendUsd,
  computeTurnCostUsd,
  estimateSwitchCost,
  tierRank,
} from "./cache-estimator.ts";
import {
  createRoutingEngine,
  detectFloorLock,
  maxTier,
  stepDownThinking,
  stepDownTier,
  type RoutingEngine,
} from "./engines.ts";
import { loadPolicy } from "./policy-loader.ts";
import { executeSubtask } from "./subtask-router.ts";
import type {
  CacheEstimate,
  CostReceipt,
  DecisionExplanation,
  EngineName,
  PolicyConfig,
  SignalEvent,
  ThinkingLevel,
  TierName,
  TurnCostRecord,
  UsageSnapshot,
} from "./types.ts";

const READ_ONLY_TOOLS = new Set(["read", "grep", "find", "ls"]);
const FAILURE_OUTPUT_RE =
  /\b(FAILED|AssertionError|Traceback \(most recent call last\)|SyntaxError|ReferenceError|TypeError|ENOENT|exit code [1-9]\d*)\b/;
const RATE_LIMIT_RE = /\b(413|429|rate[ _-]?limit|too many requests|quota|overloaded|503|529)\b/i;
const MODEL_404_RE = /\b(404|model_not_found|does not exist|not found|retired)\b/i;

function resolveTraceDir(cwd: string, policy: PolicyConfig): string {
  const raw = process.env.ROUTED_PI_TRACE_DIR || policy.traceDir || "traces";
  return isAbsolute(raw) ? raw : join(cwd, raw);
}

function modelKey(provider: string, modelId: string): string {
  return `${provider}/${modelId}`;
}

function providerKeyLabel(provider: string): string {
  if (provider === "google") return "GEMINI_API_KEY";
  if (provider === "openrouter") return "OPENROUTER_API_KEY";
  return "unmapped-provider-key";
}

function retryAfterMs(headers: unknown): number | null {
  if (!headers || typeof headers !== "object") return null;
  const record = headers as Record<string, unknown>;
  const value = Object.entries(record).find(([name]) => name.toLowerCase() === "retry-after")?.[1];
  if (typeof value !== "string" && typeof value !== "number") return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.min(30000, Math.max(0, seconds * 1000));
  const date = Date.parse(String(value));
  return Number.isFinite(date) ? Math.min(30000, Math.max(0, date - Date.now())) : null;
}

function parseUsage(raw: unknown): UsageSnapshot {
  const u = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const cost = (u.cost && typeof u.cost === "object" ? u.cost : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  return {
    input: num(u.input),
    output: num(u.output),
    cacheRead: num(u.cacheRead),
    cacheWrite: num(u.cacheWrite),
    reasoning: num(u.reasoning),
    totalTokens: num(u.totalTokens),
    costTotalUsd: num(cost.total),
  };
}

function inferTierForModel(
  policy: PolicyConfig,
  provider?: string,
  id?: string,
  preferredTier?: TierName,
): TierName {
  if (!provider || !id) return "standard";
  if (preferredTier) {
    const pref = policy.tiers[preferredTier];
    if (pref.provider === provider && pref.model === id) return preferredTier;
  }
  for (const tier of ["economy", "standard", "premium"] as TierName[]) {
    const cfg = policy.tiers[tier];
    if (cfg.provider === provider && cfg.model === id) return tier;
  }
  if (/gpt-oss|mini|nano|8b|7b|haiku|:free/i.test(id)) return "economy";
  if (/pro|opus|sonnet|flash(?!-lite)/i.test(id)) return "premium";
  return "standard";
}

function highestTierForModel(policy: PolicyConfig, provider: string, id: string): TierName {
  let highest: TierName | null = null;
  for (const tier of ["economy", "standard", "premium"] as TierName[]) {
    const cfg = policy.tiers[tier];
    if (cfg.provider === provider && cfg.model === id) {
      highest = tier;
    }
  }
  return highest ?? inferTierForModel(policy, provider, id);
}

function clampThinking(model: Model<Api>, level: ThinkingLevel): ThinkingLevel {
  return model.reasoning ? level : "off";
}

export default function routedHarnessExtension(pi: ExtensionAPI) {
  pi.registerFlag("route-engine", {
    description: "Routing engine to use (heuristic | small-llm)",
    type: "string",
  });
  pi.registerFlag("route-policy", {
    description: "Path to routing-policy.yaml",
    type: "string",
  });

  let policy: PolicyConfig = loadPolicy(process.cwd()).policy;
  let policySource = "builtin-defaults";
  let engine: RoutingEngine = createRoutingEngine(policy.engine);
  let sessionId: string = randomUUID();
  let traceFile = "";

  let currentTier: TierName = "standard";
  let floorLock: TierName | null = null;
  let pinnedTarget: string | null = null;
  let disabled = false;

  let consecutiveErrors = 0;
  let cleanReadStreak = 0;
  let lastToolNames: string[] = [];
  let lastToolErrors = 0;
  let pendingSignals: SignalEvent[] = [];
  let lastUsage: UsageSnapshot | null = null;
  let lastCacheEstimate: CacheEstimate | null = null;
  let contextTokensEstimate = 0;
  let cacheResetSinceLastTurn = false;
  let lastTurnLatencyMs: number | null = null;

  let switchesExecuted = 0;
  let downgradesVetoedByCache = 0;
  let signalsTriggered = 0;
  let compactionsHandled = 0;
  let subtasksExecuted = 0;
  let floorLockBlockedCount = 0;
  let budgetCapsTriggered = 0;
  let latencyCapsTriggered = 0;
  let receiptEmittedForRun = false;

  const cooldowns: Record<string, number> = {};
  const transientFailures: Record<string, number> = {};
  const lastCallTimestampMs: Record<string, number> = {};
  const turnCosts: TurnCostRecord[] = [];
  const subtaskCosts: Array<{
    actualCostUsd: number;
    referenceCostUsd: number;
    configACostUsd: number;
  }> = [];
  const decisionHistory: DecisionExplanation[] = [];

  let providerCallIndex = 0;
  let activeCallIndex = 0;
  const providerCallStartedAt: Record<number, number> = {};
  const providerResponseAttempts: Record<number, number> = {};

  function writeTrace(cwd: string, hook: string, payload: Record<string, unknown>) {
    try {
      const dir = resolveTraceDir(cwd, policy);
      mkdirSync(dir, { recursive: true });
      if (!traceFile) {
        traceFile = join(dir, `${sessionId}.jsonl`);
      }
      const line = JSON.stringify({
        ts: new Date().toISOString(),
        sessionId,
        hook,
        ...payload,
      });
      appendFileSync(traceFile, `${line}\n`, "utf8");
    } catch {
      // Never abort an agent turn on trace I/O issues.
    }
  }

  function refreshPolicy(cwd: string) {
    const flagPolicy = pi.getFlag("route-policy");
    const explicit = typeof flagPolicy === "string" && flagPolicy ? flagPolicy : undefined;
    const loaded = loadPolicy(cwd, explicit);
    policy = loaded.policy;
    policySource = loaded.sourcePath;
    const flagEngine = pi.getFlag("route-engine");
    const requestedEngine =
      flagEngine === "heuristic" || flagEngine === "small-llm" ? flagEngine : policy.engine;
    engine = createRoutingEngine(requestedEngine);
    traceFile = join(resolveTraceDir(cwd, policy), `${sessionId}.jsonl`);
  }

  function isInCooldown(key: string): boolean {
    const until = cooldowns[key];
    if (!until) return false;
    if (Date.now() >= until) {
      delete cooldowns[key];
      return false;
    }
    return true;
  }

  function getCumulativeCosts(): {
    actualCostUsd: number;
    referenceCostUsd: number;
    configACostUsd: number;
  } {
    let actualCostUsd = 0;
    let referenceCostUsd = 0;
    let configACostUsd = 0;
    for (const r of turnCosts) {
      actualCostUsd += r.actualCostUsd;
      referenceCostUsd += r.referenceCostUsd;
      configACostUsd += r.configACostUsd;
    }
    for (const s of subtaskCosts) {
      actualCostUsd += s.actualCostUsd;
      referenceCostUsd += s.referenceCostUsd;
      configACostUsd += s.configACostUsd;
    }
    return { actualCostUsd, referenceCostUsd, configACostUsd };
  }

  function findAvailableModel(
    tier: TierName,
    ctx: ExtensionContext,
    minTier: TierName | null = floorLock,
  ): {
    model: Model<Api>;
    resolvedTier: TierName;
    candidateKey: string;
    blockedBelowFloorCandidates: string[];
  } | null {
    const cfg = policy.tiers[tier];
    const candidates = [modelKey(cfg.provider, cfg.model), ...cfg.fallbacks];
    const blockedBelowFloorCandidates: string[] = [];

    for (const candidate of candidates) {
      const slash = candidate.indexOf("/");
      if (slash <= 0) continue;
      const prov = candidate.slice(0, slash);
      const mid = candidate.slice(slash + 1);
      const maxCandTier = highestTierForModel(policy, prov, mid);
      if (minTier && tierRank(maxCandTier) < tierRank(minTier)) {
        blockedBelowFloorCandidates.push(candidate);
        continue;
      }
      if (isInCooldown(candidate)) continue;
      const found = ctx.modelRegistry.find(prov, mid);
      if (found) {
        return {
          model: found,
          resolvedTier: inferTierForModel(policy, found.provider, found.id, tier),
          candidateKey: candidate,
          blockedBelowFloorCandidates,
        };
      }
    }

    // Last-resort: try primary only if primary itself satisfies minTier (never downgrade below floorLock).
    const primaryMaxTier = highestTierForModel(policy, cfg.provider, cfg.model);
    if (!minTier || tierRank(primaryMaxTier) >= tierRank(minTier)) {
      const primary = ctx.modelRegistry.find(cfg.provider, cfg.model);
      if (primary) {
        return {
          model: primary,
          resolvedTier: inferTierForModel(policy, primary.provider, primary.id, tier),
          candidateKey: modelKey(primary.provider, primary.id),
          blockedBelowFloorCandidates,
        };
      }
    }

    return null;
  }

  async function applyTierSwitch(
    targetTier: TierName,
    reason: string,
    ctx: ExtensionContext,
    desiredThinkingOverride?: ThinkingLevel,
    isFailover = false,
  ): Promise<boolean> {
    const minTier = floorLock;
    const effectiveTarget = minTier ? maxTier(targetTier, minTier) : targetTier;
    const resolved = findAvailableModel(effectiveTarget, ctx, minTier);

    if (!resolved) {
      if (minTier) {
        floorLockBlockedCount += 1;
        writeTrace(ctx.cwd, "floor_lock_blocked", {
          policy_rule: isFailover ? "failover_blocked_by_floor" : "switch_blocked_by_floor",
          targetTier,
          effectiveTarget,
          floorLock: minTier,
          reason,
        });
      } else {
        writeTrace(ctx.cwd, "model_switch_skipped", {
          reason: "no_model_available",
          targetTier,
          why: reason,
        });
      }
      return false;
    }

    if (isFailover && resolved.blockedBelowFloorCandidates.length > 0) {
      floorLockBlockedCount += 1;
      writeTrace(ctx.cwd, "floor_lock_blocked", {
        policy_rule: "failover_blocked_by_floor",
        blockedCandidates: resolved.blockedBelowFloorCandidates,
        floorLock: minTier,
        retainedCandidate: resolved.candidateKey,
        reason,
      });
    }

    const activeKey = ctx.model ? modelKey(ctx.model.provider, ctx.model.id) : null;
    const nextKey = modelKey(resolved.model.provider, resolved.model.id);
    const desiredThinking = clampThinking(
      resolved.model,
      desiredThinkingOverride ?? policy.tiers[resolved.resolvedTier].thinkingLevel,
    );

    if (activeKey === nextKey) {
      currentTier = resolved.resolvedTier;
      if (pi.getThinkingLevel() !== desiredThinking) {
        pi.setThinkingLevel(desiredThinking);
      }
      return false;
    }

    const ok = await pi.setModel(resolved.model);
    if (ok) {
      pi.setThinkingLevel(desiredThinking);
      currentTier = resolved.resolvedTier;
      switchesExecuted += 1;
      writeTrace(ctx.cwd, "model_switch", {
        from: activeKey,
        to: nextKey,
        tier: resolved.resolvedTier,
        thinkingLevel: desiredThinking,
        reason,
      });
      return true;
    }

    writeTrace(ctx.cwd, "model_switch_failed", {
      from: activeKey,
      to: nextKey,
      tier: resolved.resolvedTier,
      reason,
    });
    return false;
  }

  function recordExplanation(exp: DecisionExplanation) {
    decisionHistory.push(exp);
    if (decisionHistory.length > 20) {
      decisionHistory.shift();
    }
  }

  function formatLatestExplanations(limit = 3): string {
    if (decisionHistory.length === 0) {
      return "No automatic routing decisions recorded yet in this session.";
    }
    const recent = decisionHistory.slice(-limit);
    return recent
      .map((d) => {
        const outcome = d.switched
          ? `switched to ${d.boundedTier} (thinking=${d.thinkingLevel})`
          : `kept ${d.boundedTier} (thinking=${d.thinkingLevel})`;
        const rules = d.policyRulesApplied.length > 0 ? d.policyRulesApplied.join(", ") : "none";
        return `Turn ${d.turnIndex} [${d.phase}, ${d.engine}]: ${outcome}. Rules: ${rules}. Why: ${d.rationale}`;
      })
      .join("\n");
  }

  function buildReceipt(): CostReceipt {
    const byTier: CostReceipt["byTier"] = {
      economy: { turns: 0, actualCostUsd: 0, referenceCostUsd: 0, configACostUsd: 0 },
      standard: { turns: 0, actualCostUsd: 0, referenceCostUsd: 0, configACostUsd: 0 },
      premium: { turns: 0, actualCostUsd: 0, referenceCostUsd: 0, configACostUsd: 0 },
    };
    let actualCostUsd = 0;
    let referenceCostUsd = 0;
    let configACostUsd = 0;
    for (const r of turnCosts) {
      actualCostUsd += r.actualCostUsd;
      referenceCostUsd += r.referenceCostUsd;
      configACostUsd += r.configACostUsd;
      byTier[r.tier].turns += 1;
      byTier[r.tier].actualCostUsd += r.actualCostUsd;
      byTier[r.tier].referenceCostUsd += r.referenceCostUsd;
      byTier[r.tier].configACostUsd += r.configACostUsd;
    }
    for (const s of subtaskCosts) {
      actualCostUsd += s.actualCostUsd;
      referenceCostUsd += s.referenceCostUsd;
      configACostUsd += s.configACostUsd;
    }
    const savingsUsd = configACostUsd - actualCostUsd;
    const savingsPct = configACostUsd > 0 ? (savingsUsd / configACostUsd) * 100 : 0;
    return {
      sessionId,
      engine: engine.name,
      turns: turnCosts.length,
      actualCostUsd: Number(actualCostUsd.toFixed(8)),
      referenceCostUsd: Number(referenceCostUsd.toFixed(8)),
      configACostUsd: Number(configACostUsd.toFixed(8)),
      configACostIsEstimate: true,
      savingsUsd: Number(savingsUsd.toFixed(8)),
      savingsPct: Number(savingsPct.toFixed(2)),
      estimatedSavingsVsConfigAUsd: Number(savingsUsd.toFixed(8)),
      estimatedSavingsVsConfigAPct: Number(savingsPct.toFixed(2)),
      switchesExecuted,
      downgradesVetoedByCache,
      signalsTriggered,
      compactionsHandled,
      subtasksExecuted,
      floorLockBlockedCount,
      budgetCapsTriggered,
      latencyCapsTriggered,
      floorLock,
      pinnedTarget,
      disabled,
      byTier,
    };
  }

  function formatReceiptText(r: CostReceipt): string {
    return [
      `[RoutedPi Receipt] session=${r.sessionId} engine=${r.engine} turns=${r.turns} subtasks=${r.subtasksExecuted}`,
      `Actual spend: $${r.actualCostUsd.toFixed(6)} | Reference spend (ESTIMATE): $${r.referenceCostUsd.toFixed(6)}`,
      `Config A counterfactual (${policy.baselineConfigA.provider}/${policy.baselineConfigA.model}, ESTIMATE): $${r.configACostUsd.toFixed(6)} | Estimated savings vs Config A: $${r.estimatedSavingsVsConfigAUsd.toFixed(6)} (${r.estimatedSavingsVsConfigAPct.toFixed(1)}%)`,
      `Switches=${r.switchesExecuted} CacheVetoes=${r.downgradesVetoedByCache} Signals=${r.signalsTriggered} FloorBlocks=${r.floorLockBlockedCount} BudgetCaps=${r.budgetCapsTriggered} LatencyCaps=${r.latencyCapsTriggered} Floor=${r.floorLock ?? "none"} Pin=${r.pinnedTarget ?? "off"} Disabled=${r.disabled}`,
    ].join("\n");
  }

  if (typeof pi.registerTool === "function") {
    pi.registerTool({
      name: "delegate_subtask",
      label: "Delegate Isolated Sub-task",
      description:
        "Run a bounded coding sub-task in a fresh isolated context with ONLY the written spec (no parent history) and return a compact structured summary.",
      parameters: {
        type: "object",
        properties: {
          taskKind: { type: "string", enum: ["inspect", "summarize", "verify", "plan", "implement"] },
          goal: { type: "string" },
          relevantFiles: { type: "array", items: { type: "string" } },
          contextSummary: { type: "string" },
          constraints: { type: "array", items: { type: "string" } },
          expectedOutput: { type: "string" },
        },
        required: ["taskKind", "goal", "expectedOutput"],
      },
      execute: async (_toolCallId, params, _signal, _onUpdate, ctx) => {
        if (!ctx) {
          return { content: [{ type: "text", text: "Missing extension context for subtask" }], isError: true };
        }
        const { actualCostUsd, referenceCostUsd } = getCumulativeCosts();
        const result = await executeSubtask({
          rawSpec: params,
          policy,
          engine,
          parentFloorLock: floorLock,
          cumulativeReferenceCostUsd: referenceCostUsd,
          cumulativeActualCostUsd: actualCostUsd,
          ctx,
          resolveModel: (tier, c, minTier) => findAvailableModel(tier, c, minTier),
          writeTrace,
        });
        subtasksExecuted += 1;
        subtaskCosts.push({
          actualCostUsd: result.actualCostUsd,
          referenceCostUsd: result.referenceCostUsd,
          configACostUsd: result.configACostUsd,
        });
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                subtaskId: result.subtaskId,
                tier: result.tier,
                thinkingLevel: result.thinkingLevel,
                model: result.model,
                summary: result.summary,
              }),
            },
          ],
          details: result,
        };
      },
    });
  }

  pi.on("session_start", async (_event, ctx) => {
    sessionId = ctx.sessionManager?.getSessionId?.() || randomUUID();
    refreshPolicy(ctx.cwd);
    if (ctx.model) {
      currentTier = inferTierForModel(policy, ctx.model.provider, ctx.model.id);
    }
    writeTrace(ctx.cwd, "session_start", {
      policySource,
      policyVersion: policy.version,
      engine: engine.name,
      initialModel: ctx.model ? modelKey(ctx.model.provider, ctx.model.id) : null,
      initialTier: currentTier,
    });
  });

  pi.on("before_agent_start", async (event, ctx) => {
    refreshPolicy(ctx.cwd);
    receiptEmittedForRun = false;
    lastToolNames = [];
    lastToolErrors = 0;
    pendingSignals = [];

    if (disabled || pinnedTarget) {
      writeTrace(ctx.cwd, "route_decision", {
        phase: "level1_intake",
        skipped: true,
        reason: disabled ? "routing_disabled" : `pinned:${pinnedTarget}`,
      });
      return;
    }

    const promptText = typeof event.prompt === "string" ? event.prompt : "";
    const detectedFloor = detectFloorLock(promptText, policy);
    if (detectedFloor) {
      floorLock = floorLock ? maxTier(floorLock, detectedFloor) : detectedFloor;
    }

    const { actualCostUsd, referenceCostUsd } = getCumulativeCosts();
    const proposal = await engine.decide(
      {
        phase: "level1_intake",
        turnIndex: 0,
        promptText,
        currentTier,
        floorLock,
        lastToolNames: [],
        lastToolErrors: 0,
        consecutiveErrors,
        cleanReadStreak,
        lastUsage,
        contextTokensEstimate,
        signals: [],
        cooldowns,
        cumulativeReferenceCostUsd: referenceCostUsd,
        cumulativeActualCostUsd: actualCostUsd,
        lastTurnLatencyMs,
      },
      policy,
      ctx,
    );

    const policyRulesApplied: string[] = [];
    const boundedTier = floorLock ? maxTier(proposal.tier, floorLock) : proposal.tier;
    if (floorLock && tierRank(boundedTier) > tierRank(proposal.tier)) {
      policyRulesApplied.push(`floor_lock:${floorLock}`);
    }

    const desiredThinking = proposal.thinkingLevel || policy.tiers[boundedTier].thinkingLevel;
    writeTrace(ctx.cwd, "route_decision", {
      phase: "level1_intake",
      engine: proposal.engine,
      proposedTier: proposal.tier,
      boundedTier,
      thinkingLevel: desiredThinking,
      floorLock,
      policyRulesApplied,
      confidence: proposal.confidence,
      reason: proposal.reason,
    });

    const switched = await applyTierSwitch(boundedTier, proposal.reason, ctx, desiredThinking);
    recordExplanation({
      ts: new Date().toISOString(),
      phase: "level1_intake",
      turnIndex: 0,
      engine: proposal.engine,
      proposedTier: proposal.tier,
      boundedTier,
      thinkingLevel: desiredThinking,
      policyRulesApplied,
      approved: true,
      switched,
      rationale: proposal.reason,
    });
  });

  // Strictly read-only telemetry: never mutates or rewrites outgoing parent prefix messages.
  pi.on("before_provider_request", (event, ctx) => {
    activeCallIndex = ++providerCallIndex;
    providerCallStartedAt[activeCallIndex] = Date.now();
    providerResponseAttempts[activeCallIndex] = 0;
    const payload = event.payload as Record<string, unknown> | undefined;
    const serialized = JSON.stringify(payload ?? {});
    const thinkingMarkers =
      (serialized.match(/"thinking"|thoughtSignature|"thought"/g) || []).length;
    contextTokensEstimate = Math.max(contextTokensEstimate, Math.round(serialized.length / 4));
    writeTrace(ctx.cwd, "before_provider_request", {
      callIndex: activeCallIndex,
      ctxModel: ctx.model ? modelKey(ctx.model.provider, ctx.model.id) : null,
      keyLabel: ctx.model ? providerKeyLabel(ctx.model.provider) : "unknown",
      payloadModel: payload?.model ?? null,
      payloadChars: serialized.length,
      thinkingMarkers,
      thinkingLevel: pi.getThinkingLevel(),
    });
  });

  pi.on("after_provider_response", async (event, ctx) => {
    const key = ctx.model ? modelKey(ctx.model.provider, ctx.model.id) : "unknown";
    const responseAttempt = (providerResponseAttempts[activeCallIndex] ?? 0) + 1;
    providerResponseAttempts[activeCallIndex] = responseAttempt;
    const startedAt = providerCallStartedAt[activeCallIndex];
    const latencyMs = startedAt === undefined ? null : Math.max(0, Date.now() - startedAt);
    lastTurnLatencyMs = latencyMs;
    lastCallTimestampMs[key] = Date.now();

    writeTrace(ctx.cwd, "provider_response", {
      callIndex: activeCallIndex,
      responseAttempt,
      provider: ctx.model?.provider ?? null,
      model: ctx.model?.id ?? null,
      keyLabel: ctx.model ? providerKeyLabel(ctx.model.provider) : "unknown",
      status: event.status,
      latencyMs,
    });

    if (event.status < 400) {
      if (ctx.model) delete transientFailures[key];
      return;
    }
    if (event.status >= 400) {
      if ([404, 413, 429, 503, 529].includes(event.status)) {
        cooldowns[key] = Date.now() + policy.signals.rateLimitCooldownMs;
        let backoffMs = 0;
        if ([429, 503, 529].includes(event.status)) {
          const attempt = transientFailures[key] ?? 0;
          transientFailures[key] = attempt + 1;
          backoffMs =
            retryAfterMs(event.headers) ?? Math.min(500 * 2 ** attempt, 8000);
          await new Promise<void>((resolve) => setTimeout(resolve, backoffMs));
        }
        const sig: SignalEvent = {
          name: `http_${event.status}`,
          kind: "failover",
          detail:
            event.status === 413
              ? `Provider returned HTTP 413 on ${key}; do not retry this payload on the same model`
              : `Provider returned HTTP ${event.status} on ${key}`,
        };
        pendingSignals.push(sig);
        signalsTriggered += 1;
        writeTrace(ctx.cwd, "signal_triggered", {
          ...sig,
          model: key,
          callIndex: activeCallIndex,
          status: event.status,
          backoffMs,
          retrySamePayload: false,
        });
      }
    }
  });

  pi.on("tool_execution_end", async (event, ctx) => {
    lastToolNames.push(event.toolName);
    const resultText = JSON.stringify(event.result ?? "");
    const failed = event.isError || FAILURE_OUTPUT_RE.test(resultText);
    if (failed) {
      lastToolErrors += 1;
      consecutiveErrors += 1;
      cleanReadStreak = 0;
      if (consecutiveErrors >= policy.signals.consecutiveFailuresToEscalate) {
        const sig: SignalEvent = {
          name: "consecutive_tool_failures",
          kind: "escalate",
          detail: `${consecutiveErrors} consecutive tool/test errors (latest=${event.toolName})`,
        };
        pendingSignals.push(sig);
        signalsTriggered += 1;
        writeTrace(ctx.cwd, "signal_triggered", sig);
      }
    } else {
      consecutiveErrors = 0;
      if (READ_ONLY_TOOLS.has(event.toolName)) {
        cleanReadStreak += 1;
      } else {
        cleanReadStreak = 0;
      }
    }
  });

  pi.on("turn_end", async (event, ctx) => {
    const msg = (event.message ?? {}) as Record<string, unknown>;
    const provider =
      typeof msg.provider === "string"
        ? msg.provider
        : ctx.model?.provider || policy.tiers[currentTier].provider;
    const model =
      typeof msg.model === "string"
        ? msg.model
        : ctx.model?.id || policy.tiers[currentTier].model;
    const tierForTurn = inferTierForModel(policy, provider, model, currentTier);
    const usage = parseUsage(msg.usage);
    const turnKey = modelKey(provider, model);
    const nowMs = Date.now();
    const timeSinceLastCallMs =
      lastCallTimestampMs[turnKey] !== undefined
        ? Math.max(0, nowMs - lastCallTimestampMs[turnKey])
        : null;
    lastCallTimestampMs[turnKey] = nowMs;

    // Compare post-call provider-reported cacheRead/input against prior estimate.
    const priorEstimate = lastCacheEstimate;
    const totalReportedInput = usage.input + usage.cacheRead;
    const cacheHitRatioObserved =
      totalReportedInput > 0 ? Number((usage.cacheRead / totalReportedInput).toFixed(4)) : 0;
    const cacheDrift = priorEstimate
      ? {
          predictedCachedPrefixTokens: priorEstimate.cachedPrefixTokens,
          observedCacheReadTokens: usage.cacheRead,
          observedInputTokens: usage.input,
          prefixDriftTokens: usage.cacheRead - priorEstimate.cachedPrefixTokens,
          cacheHitRatioObserved,
        }
      : {
          predictedCachedPrefixTokens: null,
          observedCacheReadTokens: usage.cacheRead,
          observedInputTokens: usage.input,
          prefixDriftTokens: null,
          cacheHitRatioObserved,
        };

    lastUsage = usage;

    const actualCostUsd =
      usage.costTotalUsd > 0
        ? usage.costTotalUsd
        : policy.tiers[tierForTurn].freeTier
          ? 0
          : computeTurnCostUsd(policy.tiers[tierForTurn], usage);
    const referenceCostUsd = computeReferenceSpendUsd(policy.tiers[tierForTurn], usage);
    const configACostUsd = computeTurnCostUsd(policy.baselineConfigA, usage);

    const record: TurnCostRecord = {
      callIndex: activeCallIndex,
      turnIndex: event.turnIndex,
      tier: tierForTurn,
      provider,
      model,
      usage,
      actualCostUsd,
      referenceCostUsd,
      configACostUsd,
      savingsUsd: configACostUsd - actualCostUsd,
      latencyMs: lastTurnLatencyMs,
    };
    turnCosts.push(record);
    writeTrace(ctx.cwd, "turn_end", {
      ...record,
      actual_spend_usd: actualCostUsd,
      reference_spend_usd: referenceCostUsd,
      cacheDrift,
    });

    // Signal check on provider error stopReason.
    const errMsg = typeof msg.errorMessage === "string" ? msg.errorMessage : "";
    if (msg.stopReason === "error" && errMsg) {
      if (RATE_LIMIT_RE.test(errMsg) || MODEL_404_RE.test(errMsg)) {
        cooldowns[turnKey] = Date.now() + policy.signals.rateLimitCooldownMs;
        const sig: SignalEvent = {
          name: MODEL_404_RE.test(errMsg) ? "model_404" : "rate_limit_429",
          kind: "failover",
          detail: `${turnKey}: ${errMsg.slice(0, 160)}`,
        };
        pendingSignals.push(sig);
        signalsTriggered += 1;
        writeTrace(ctx.cwd, "signal_triggered", sig);
      }
    }

    // Context pressure signal.
    const activeWindow = ctx.model?.contextWindow || policy.tiers[tierForTurn].contextWindow;
    const totalCtx = usage.input + usage.cacheRead || contextTokensEstimate;
    if (activeWindow > 0 && totalCtx >= activeWindow * policy.signals.contextPressureRatio) {
      if (tierRank(currentTier) < tierRank("premium")) {
        const sig: SignalEvent = {
          name: "context_pressure",
          kind: "pressure",
          detail: `tokens=${totalCtx} >= ${Math.round(activeWindow * policy.signals.contextPressureRatio)}`,
        };
        pendingSignals.push(sig);
        signalsTriggered += 1;
        writeTrace(ctx.cwd, "signal_triggered", sig);
      }
    }

    if (disabled || pinnedTarget) {
      cacheResetSinceLastTurn = false;
      lastToolNames = [];
      lastToolErrors = 0;
      pendingSignals = [];
      return;
    }

    const { actualCostUsd: cumActual, referenceCostUsd: cumRef } = getCumulativeCosts();
    const proposal = await engine.decide(
      {
        phase: "level2_turn",
        turnIndex: event.turnIndex,
        promptText: "",
        currentTier,
        floorLock,
        lastToolNames: [...lastToolNames],
        lastToolErrors,
        consecutiveErrors,
        cleanReadStreak,
        lastUsage,
        contextTokensEstimate: totalCtx,
        signals: [...pendingSignals],
        cooldowns,
        cumulativeReferenceCostUsd: cumRef,
        cumulativeActualCostUsd: cumActual,
        lastTurnLatencyMs,
      },
      policy,
      ctx,
    );

    const isFailover = pendingSignals.some((s) => s.kind === "failover");
    const policyRulesApplied: string[] = [];

    // Floor ALWAYS constrains both normal proposals and failover decisions.
    let boundedTier: TierName = floorLock ? maxTier(proposal.tier, floorLock) : proposal.tier;
    let desiredThinking: ThinkingLevel =
      proposal.thinkingLevel || policy.tiers[boundedTier].thinkingLevel;
    let bypassCacheVeto = Boolean(proposal.bypassCacheVeto);

    if (floorLock && tierRank(boundedTier) > tierRank(proposal.tier)) {
      policyRulesApplied.push(
        isFailover ? `failover_floor_enforced:${floorLock}` : `floor_lock:${floorLock}`,
      );
    }

    // Enforce task-level cost ceiling without violating floorLock.
    const refCeilingHit = cumRef >= policy.budgets.maxTaskReferenceCostUsd;
    const actCeilingHit =
      policy.budgets.maxTaskActualCostUsd > 0 &&
      cumActual >= policy.budgets.maxTaskActualCostUsd;

    if (refCeilingHit || actCeilingHit) {
      budgetCapsTriggered += 1;
      if (tierRank(boundedTier) > tierRank(currentTier)) {
        boundedTier = floorLock ? maxTier(currentTier, floorLock) : currentTier;
        desiredThinking = policy.tiers[boundedTier].thinkingLevel;
        policyRulesApplied.push("budget_blocked_upgrade");
      } else if (!floorLock || tierRank("economy") >= tierRank(floorLock)) {
        boundedTier = "economy";
        desiredThinking = policy.tiers.economy.thinkingLevel;
        bypassCacheVeto = true;
        policyRulesApplied.push("budget_step_down:economy");
      } else {
        policyRulesApplied.push(`budget_blocked_by_floor:${floorLock}`);
        writeTrace(ctx.cwd, "floor_lock_blocked", {
          policy_rule: "budget_blocked_by_floor",
          floorLock,
          cumulativeReferenceCostUsd: cumRef,
          maxTaskReferenceCostUsd: policy.budgets.maxTaskReferenceCostUsd,
        });
      }
    }

    // Enforce turn latency target without violating floorLock.
    if (
      lastTurnLatencyMs !== null &&
      lastTurnLatencyMs > policy.budgets.latencyTargetMs &&
      !isFailover
    ) {
      latencyCapsTriggered += 1;
      const lowerTier = stepDownTier(boundedTier);
      if (!floorLock || tierRank(lowerTier) >= tierRank(floorLock)) {
        if (tierRank(lowerTier) < tierRank(boundedTier)) {
          boundedTier = lowerTier;
          desiredThinking = policy.tiers[boundedTier].thinkingLevel;
          policyRulesApplied.push(`latency_step_down:${boundedTier}`);
        } else {
          desiredThinking = stepDownThinking(desiredThinking);
          policyRulesApplied.push(`latency_effort_down:${desiredThinking}`);
        }
      } else {
        desiredThinking = stepDownThinking(desiredThinking);
        policyRulesApplied.push(`latency_effort_down_at_floor:${desiredThinking}`);
      }
    }

    const estimate = estimateSwitchCost(
      policy,
      currentTier,
      boundedTier,
      lastUsage,
      totalCtx,
      {
        bypassCacheVeto,
        timeSinceLastCallMs,
        cacheResetAfterCompaction: cacheResetSinceLastTurn,
      },
    );
    lastCacheEstimate = estimate;
    cacheResetSinceLastTurn = false;

    writeTrace(ctx.cwd, "cache_estimate", {
      ...estimate,
      cacheDrift,
    });
    writeTrace(ctx.cwd, "route_decision", {
      phase: "level2_turn",
      turnIndex: event.turnIndex,
      engine: proposal.engine,
      proposedTier: proposal.tier,
      boundedTier,
      thinkingLevel: desiredThinking,
      floorLock,
      policyRulesApplied,
      approved: estimate.approved,
      reason: proposal.reason,
      signals: pendingSignals.map((s) => s.name),
    });

    let switched = false;
    if (!estimate.approved) {
      downgradesVetoedByCache += 1;
      policyRulesApplied.push("cache_veto");
    } else if (boundedTier !== currentTier || isFailover) {
      switched = await applyTierSwitch(
        boundedTier,
        `${proposal.reason} (${estimate.reason})`,
        ctx,
        desiredThinking,
        isFailover,
      );
    } else if (pi.getThinkingLevel() !== desiredThinking) {
      pi.setThinkingLevel(desiredThinking);
    }

    recordExplanation({
      ts: new Date().toISOString(),
      phase: "level2_turn",
      turnIndex: event.turnIndex,
      engine: proposal.engine,
      proposedTier: proposal.tier,
      boundedTier,
      thinkingLevel: desiredThinking,
      policyRulesApplied,
      approved: estimate.approved,
      switched,
      rationale: `${proposal.reason}; cache gate: ${estimate.reason}`,
    });

    lastToolNames = [];
    lastToolErrors = 0;
    pendingSignals = [];
  });

  function markCompactionCacheReset(cwd: string, reason: string, tokensBefore: number | null) {
    cacheResetSinceLastTurn = true;
    lastUsage = null;
    lastCacheEstimate = null;
    writeTrace(cwd, "compaction_cache_reset", {
      reason,
      tokensBefore,
      cacheWarm: false,
    });
  }

  pi.on("session_compact", async (event, ctx) => {
    markCompactionCacheReset(
      ctx.cwd,
      typeof event.reason === "string" ? event.reason : "session_compact",
      typeof event.tokensBefore === "number" ? event.tokensBefore : null,
    );
  });

  pi.on("session_before_compact", async (event, ctx) => {
    const { preparation, reason, signal } = event;
    const compTier = policy.signals.compactionTier;
    const resolved = findAvailableModel(compTier, ctx, floorLock);
    if (!resolved) {
      writeTrace(ctx.cwd, "compaction", {
        reason,
        mode: "default_fallback",
        detail: "compaction_model_unavailable",
        tokensBefore: preparation.tokensBefore,
      });
      markCompactionCacheReset(ctx.cwd, String(reason ?? "compaction"), preparation.tokensBefore ?? null);
      return;
    }

    try {
      const allMessages = [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
      let conversationText: string;
      try {
        const piPkg = await import("@earendil-works/pi-coding-agent");
        conversationText = piPkg.serializeConversation(piPkg.convertToLlm(allMessages));
      } catch {
        conversationText = JSON.stringify(allMessages).slice(0, 24000);
      }
      const prev = preparation.previousSummary
        ? `\n\nPrevious summary:\n${preparation.previousSummary}`
        : "";
      const response = await ctx.modelRegistry.complete(
        resolved.model,
        {
          messages: [
            {
              role: "user" as const,
              content: [
                {
                  type: "text" as const,
                  text: `Summarize this coding session concisely while preserving goals, modified files, test results, errors, and next steps.${prev}\n\n<conversation>\n${conversationText}\n</conversation>`,
                },
              ],
              timestamp: Date.now(),
            },
          ],
        },
        {
          maxTokens: 4096,
          signal,
          cacheRetention: "none",
          sessionId: randomUUID(),
        },
      );

      const summary = response.content
        .filter((c): c is { type: "text"; text: string } => c.type === "text")
        .map((c) => c.text)
        .join("\n")
        .trim();

      if (!summary) {
        writeTrace(ctx.cwd, "compaction", {
          reason,
          mode: "default_fallback",
          detail: "empty_summary",
          tokensBefore: preparation.tokensBefore,
        });
        markCompactionCacheReset(ctx.cwd, String(reason ?? "compaction"), preparation.tokensBefore ?? null);
        return;
      }

      compactionsHandled += 1;
      const compUsage = parseUsage(response.usage);
      writeTrace(ctx.cwd, "compaction", {
        reason,
        mode: "routed_compaction",
        model: modelKey(resolved.model.provider, resolved.model.id),
        tokensBefore: preparation.tokensBefore,
        usage: compUsage,
      });
      markCompactionCacheReset(ctx.cwd, String(reason ?? "routed_compaction"), preparation.tokensBefore ?? null);

      return {
        compaction: {
          summary,
          firstKeptEntryId: preparation.firstKeptEntryId,
          tokensBefore: preparation.tokensBefore,
          usage: response.usage,
        },
      };
    } catch (err) {
      writeTrace(ctx.cwd, "compaction", {
        reason,
        mode: "default_fallback",
        detail: err instanceof Error ? err.message : String(err),
        tokensBefore: preparation.tokensBefore,
      });
      markCompactionCacheReset(ctx.cwd, String(reason ?? "compaction_error"), preparation.tokensBefore ?? null);
      return;
    }
  });

  function emitFinalReceipt(cwd: string) {
    if (receiptEmittedForRun) return;
    receiptEmittedForRun = true;
    const receipt = buildReceipt();
    writeTrace(cwd, "cost_receipt", { ...receipt });
    console.error(`[ROUTED_PI_RECEIPT] ${JSON.stringify(receipt)}`);
  }

  pi.on("agent_end", async (_event, ctx) => {
    emitFinalReceipt(ctx.cwd);
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    emitFinalReceipt(ctx.cwd);
  });

  async function handlePin(targetArg: string, ctx: ExtensionContext) {
    const arg = targetArg.trim();
    if (!arg || arg === "off" || arg === "clear" || arg === "none") {
      pinnedTarget = null;
      writeTrace(ctx.cwd, "operator_pin", { pinnedTarget: null });
      ctx.ui.notify("RoutedPi pin cleared; automatic routing active.", "info");
      return;
    }

    if (arg === "economy" || arg === "standard" || arg === "premium") {
      pinnedTarget = arg;
      await applyTierSwitch(arg, `operator_pin:${arg}`, ctx);
      writeTrace(ctx.cwd, "operator_pin", { pinnedTarget });
      ctx.ui.notify(`RoutedPi pinned to tier "${arg}".`, "info");
      return;
    }

    const slash = arg.indexOf("/");
    if (slash > 0) {
      const prov = arg.slice(0, slash);
      const mid = arg.slice(slash + 1);
      const found = ctx.modelRegistry.find(prov, mid);
      if (!found) {
        ctx.ui.notify(`Model "${arg}" not found in registry.`, "error");
        return;
      }
      const ok = await pi.setModel(found);
      if (!ok) {
        ctx.ui.notify(`No auth configured for "${arg}".`, "error");
        return;
      }
      pinnedTarget = arg;
      currentTier = inferTierForModel(policy, found.provider, found.id);
      pi.setThinkingLevel(clampThinking(found, policy.tiers[currentTier].thinkingLevel));
      writeTrace(ctx.cwd, "operator_pin", { pinnedTarget });
      ctx.ui.notify(`RoutedPi pinned to ${arg}.`, "info");
      return;
    }

    ctx.ui.notify("Usage: /route pin <economy|standard|premium|provider/model|off>", "warning");
  }

  pi.registerCommand("route", {
    description:
      "Inspect or control routed Pi harness: /route [status|explain|receipt|engine <heuristic|small-llm>|pin <target|off>|disable|enable]",
    handler: async (args, ctx) => {
      const parts = args.trim().split(/\s+/).filter(Boolean);
      const sub = (parts[0] || "status").toLowerCase();

      if (sub === "status") {
        const r = buildReceipt();
        const active = ctx.model ? modelKey(ctx.model.provider, ctx.model.id) : "none";
        const latest = decisionHistory[decisionHistory.length - 1];
        const latestLine = latest
          ? `Latest decision: Turn ${latest.turnIndex} -> ${latest.boundedTier} (${latest.rationale})`
          : "Latest decision: none yet";
        ctx.ui.notify(
          `model=${active} tier=${currentTier} thinking=${pi.getThinkingLevel()} | ${latestLine}\n${formatReceiptText(r)}`,
          "info",
        );
        return;
      }

      if (sub === "explain") {
        const count = Number(parts[1]) || 3;
        ctx.ui.notify(formatLatestExplanations(Math.min(10, Math.max(1, count))), "info");
        return;
      }

      if (sub === "receipt") {
        ctx.ui.notify(formatReceiptText(buildReceipt()), "info");
        return;
      }

      if (sub === "engine") {
        const next = parts[1];
        if (next !== "heuristic" && next !== "small-llm") {
          ctx.ui.notify("Usage: /route engine <heuristic|small-llm>", "warning");
          return;
        }
        engine = createRoutingEngine(next as EngineName);
        writeTrace(ctx.cwd, "engine_swapped", { engine: next });
        ctx.ui.notify(`Routing engine swapped to "${next}".`, "info");
        return;
      }

      if (sub === "pin") {
        await handlePin(parts.slice(1).join(" "), ctx);
        return;
      }

      if (sub === "disable" || sub === "off") {
        disabled = true;
        writeTrace(ctx.cwd, "operator_disable", { disabled: true });
        ctx.ui.notify("RoutedPi automatic routing disabled.", "warning");
        return;
      }

      if (sub === "enable" || sub === "on") {
        disabled = false;
        writeTrace(ctx.cwd, "operator_disable", { disabled: false });
        ctx.ui.notify("RoutedPi automatic routing enabled.", "info");
        return;
      }

      ctx.ui.notify(
        "Usage: /route [status|explain|receipt|engine <heuristic|small-llm>|pin <target|off>|disable|enable]",
        "warning",
      );
    },
  });

  pi.registerCommand("route-pin", {
    description: "Pin routing to a tier or provider/model (or 'off' to unpin)",
    handler: async (args, ctx) => {
      await handlePin(args, ctx);
    },
  });

  pi.registerCommand("route-disable", {
    description: "Disable automatic model routing for this session",
    handler: async (_args, ctx) => {
      disabled = true;
      writeTrace(ctx.cwd, "operator_disable", { disabled: true });
      ctx.ui.notify("RoutedPi automatic routing disabled.", "warning");
    },
  });

  pi.registerCommand("route-enable", {
    description: "Re-enable automatic model routing for this session",
    handler: async (_args, ctx) => {
      disabled = false;
      writeTrace(ctx.cwd, "operator_disable", { disabled: false });
      ctx.ui.notify("RoutedPi automatic routing enabled.", "info");
    },
  });
}
