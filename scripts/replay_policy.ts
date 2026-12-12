import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeReferenceSpendUsd,
  computeTurnCostUsd,
  estimateSwitchCost,
  tierRank,
} from "../extension/cache-estimator.ts";
import { maxTier, stepDownThinking, stepDownTier } from "../extension/engines.ts";
import { loadPolicy } from "../extension/policy-loader.ts";
import type { PolicyConfig, TierName, UsageSnapshot } from "../extension/types.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "..");

interface ReplayStats {
  traceFile: string;
  sessionId: string;
  turns: number;
  floorLock: TierName | null;
  recordedSwitches: number;
  replayedSwitches: number;
  replayedVetoes: number;
  replayedLatencyAdjustments: number;
  replayedBudgetAdjustments: number;
  replayedReferenceUsd: number;
  configAReferenceUsd: number;
}

function parseJsonl(filePath: string): Array<Record<string, unknown>> {
  return readFileSync(filePath, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as Record<string, unknown>];
      } catch {
        return [];
      }
    });
}

function normalizeUsage(raw: unknown): UsageSnapshot {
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

function replayTrace(filePath: string, filename: string, policy: PolicyConfig): ReplayStats {
  const events = parseJsonl(filePath);
  const startEv = events.find((e) => e.hook === "session_start");
  const receiptEv = events.find((e) => e.hook === "cost_receipt");
  const sessionId =
    (typeof startEv?.sessionId === "string" && startEv.sessionId) ||
    filename.replace(/\.jsonl$/, "");

  const intakeDecision = events.find(
    (e) => e.hook === "route_decision" && e.phase === "level1_intake",
  );
  const floorLock: TierName | null =
    intakeDecision?.floorLock === "standard" || intakeDecision?.floorLock === "premium"
      ? intakeDecision.floorLock
      : receiptEv?.floorLock === "standard" || receiptEv?.floorLock === "premium"
        ? receiptEv.floorLock
        : null;

  let currentTier: TierName =
    intakeDecision?.boundedTier === "economy" ||
    intakeDecision?.boundedTier === "standard" ||
    intakeDecision?.boundedTier === "premium"
      ? intakeDecision.boundedTier
      : "standard";

  const turnEndEvents = events.filter((e) => e.hook === "turn_end");
  const routeDecisions = events.filter(
    (e) => e.hook === "route_decision" && e.phase === "level2_turn",
  );
  const reqEvents = events.filter((e) => e.hook === "before_provider_request");

  let replayedSwitches = intakeDecision && intakeDecision.boundedTier !== startEv?.initialTier ? 1 : 0;
  let replayedVetoes = 0;
  let replayedLatencyAdjustments = 0;
  let replayedBudgetAdjustments = 0;
  let replayedReferenceUsd = 0;
  let configAReferenceUsd = 0;
  let prevTurnTsMs: number | null = null;

  for (let i = 0; i < turnEndEvents.length; i += 1) {
    const te = turnEndEvents[i];
    const usage = normalizeUsage(te.usage);
    const turnTsMs = typeof te.ts === "string" ? Date.parse(te.ts) : NaN;
    const reqTsMs = typeof reqEvents[i]?.ts === "string" ? Date.parse(String(reqEvents[i].ts)) : NaN;
    const observedLatencyMs =
      Number.isFinite(turnTsMs) && Number.isFinite(reqTsMs)
        ? Math.max(0, turnTsMs - reqTsMs)
        : null;
    const timeSinceLastCallMs =
      Number.isFinite(turnTsMs) && prevTurnTsMs !== null ? Math.max(0, turnTsMs - prevTurnTsMs) : null;
    if (Number.isFinite(turnTsMs)) prevTurnTsMs = turnTsMs;

    const turnTier: TierName =
      te.tier === "economy" || te.tier === "standard" || te.tier === "premium"
        ? te.tier
        : currentTier;
    const tierCfg = policy.tiers[turnTier];
    replayedReferenceUsd += computeReferenceSpendUsd(tierCfg, usage);
    configAReferenceUsd += computeTurnCostUsd(policy.baselineConfigA, usage);

    const decision = routeDecisions[i];
    const proposedRaw: TierName =
      decision?.proposedTier === "economy" ||
      decision?.proposedTier === "standard" ||
      decision?.proposedTier === "premium"
        ? decision.proposedTier
        : currentTier;

    let boundedTier = floorLock ? maxTier(proposedRaw, floorLock) : proposedRaw;

    if (replayedReferenceUsd >= policy.budgets.maxTaskReferenceCostUsd) {
      replayedBudgetAdjustments += 1;
      if (!floorLock || tierRank("economy") >= tierRank(floorLock)) {
        boundedTier = "economy";
      }
    }

    if (observedLatencyMs !== null && observedLatencyMs > policy.budgets.latencyTargetMs) {
      replayedLatencyAdjustments += 1;
      const stepped = stepDownTier(boundedTier);
      if (!floorLock || tierRank(stepped) >= tierRank(floorLock)) {
        boundedTier = stepped;
      } else {
        stepDownThinking(policy.tiers[boundedTier].thinkingLevel);
      }
    }

    const est = estimateSwitchCost(
      policy,
      currentTier,
      boundedTier,
      usage,
      usage.input + usage.cacheRead,
      { timeSinceLastCallMs },
    );

    if (!est.approved) {
      replayedVetoes += 1;
    } else if (boundedTier !== currentTier) {
      replayedSwitches += 1;
      currentTier = boundedTier;
    }
  }

  const recordedSwitches =
    typeof receiptEv?.switchesExecuted === "number"
      ? receiptEv.switchesExecuted
      : events.filter((e) => e.hook === "model_switch" || e.hook === "switch_attempt").length;

  return {
    traceFile: `traces/${filename}`,
    sessionId,
    turns: turnEndEvents.length,
    floorLock,
    recordedSwitches,
    replayedSwitches,
    replayedVetoes,
    replayedLatencyAdjustments,
    replayedBudgetAdjustments,
    replayedReferenceUsd: Number(replayedReferenceUsd.toFixed(6)),
    configAReferenceUsd: Number(configAReferenceUsd.toFixed(6)),
  };
}

function main() {
  const { policy: baselinePolicy } = loadPolicy(REPO_ROOT, join(REPO_ROOT, "routing-policy.yaml"));
  const candidatePolicy: PolicyConfig = structuredClone(baselinePolicy);
  // Concrete policy change under evaluation:
  // 1) Increase cacheEstimator.minRemainingTurns from 2 -> 4 and lower safetyMarginUsd to $0.000005
  // 2) Tighten budgets.latencyTargetMs from 8000 ms -> 3000 ms
  candidatePolicy.cacheEstimator.minRemainingTurns = 4;
  candidatePolicy.cacheEstimator.safetyMarginUsd = 0.000005;
  candidatePolicy.budgets.latencyTargetMs = 3000;

  const tracesDir = join(REPO_ROOT, "traces");
  if (!existsSync(tracesDir)) {
    console.error("No traces/ directory found.");
    process.exit(1);
  }
  const files = readdirSync(tracesDir).filter((f) => f.endsWith(".jsonl")).sort();

  const baselineRuns = files.map((f) => replayTrace(join(tracesDir, f), f, baselinePolicy));
  const candidateRuns = files.map((f) => replayTrace(join(tracesDir, f), f, candidatePolicy));

  console.log(
    JSON.stringify(
      {
        baselinePolicy: {
          minRemainingTurns: baselinePolicy.cacheEstimator.minRemainingTurns,
          safetyMarginUsd: baselinePolicy.cacheEstimator.safetyMarginUsd,
          latencyTargetMs: baselinePolicy.budgets.latencyTargetMs,
        },
        candidatePolicy: {
          minRemainingTurns: candidatePolicy.cacheEstimator.minRemainingTurns,
          safetyMarginUsd: candidatePolicy.cacheEstimator.safetyMarginUsd,
          latencyTargetMs: candidatePolicy.budgets.latencyTargetMs,
        },
        comparisons: files.map((f, idx) => ({
          trace: `traces/${f}`,
          baseline: baselineRuns[idx],
          candidate: candidateRuns[idx],
        })),
      },
      null,
      2,
    ),
  );
}

main();
