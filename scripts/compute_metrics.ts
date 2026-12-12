import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { computeReferenceSpendUsd, computeTurnCostUsd } from "../extension/cache-estimator.ts";
import { loadPolicy } from "../extension/policy-loader.ts";
import type { TierName, UsageSnapshot } from "../extension/types.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "..");

interface TokenBreakdown {
  uncachedInput: number;
  cachedInput: number;
  output: number;
  uncachedInputUsd: number;
  cachedInputUsd: number;
  outputUsd: number;
  totalRepricedUsd: number;
}

interface ConfigMetrics {
  configuration: string;
  sourceKind: "harbor" | "trace" | "run_stream";
  trialsOrSessions: number;
  passCount: number | null;
  passRate: number | null;
  actualPaidUsd: number;
  repricedEstimate: TokenBreakdown;
  configACounterfactualUsd: number;
  cacheHitRate: number;
  latencyMedianMs: number | null;
  latencyP90Ms: number | null;
  wallClockMedianMs: number | null;
  pluginDecisionOverheadMedianMs: number | null;
  switchCount: number;
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function meanAndCi95(diffs: number[]): { mean: number; ciLow: number; ciHigh: number } | null {
  if (diffs.length < 2) return null;
  const n = diffs.length;
  const mean = diffs.reduce((a, b) => a + b, 0) / n;
  const variance = diffs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1);
  const se = Math.sqrt(variance / n);
  const tCrit = n === 5 ? 2.776 : n <= 10 ? 2.262 : 2.093;
  return {
    mean: Number(mean.toFixed(6)),
    ciLow: Number((mean - tCrit * se).toFixed(6)),
    ciHigh: Number((mean + tCrit * se).toFixed(6)),
  };
}

/**
 * Two-proportion normal approximation MDE for pass-rate drop (alpha=0.05 two-sided, power=0.80, p0=0.50).
 */
function computePassRateMde(n: number, p0 = 0.5): number {
  const zAlpha = 1.96;
  const zBeta = 0.84;
  const se = Math.sqrt((2 * p0 * (1 - p0)) / n);
  return Number(Math.min(1, (zAlpha + zBeta) * se).toFixed(3));
}

function readTextAutoEncoding(filePath: string): string {
  const buf = readFileSync(filePath);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString("utf16le");
  }
  return buf.toString("utf8");
}

function parseJsonl(filePath: string): Array<Record<string, unknown>> {
  return readTextAutoEncoding(filePath)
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

function main() {
  const { policy } = loadPolicy(REPO_ROOT, join(REPO_ROOT, "routing-policy.yaml"));
  const tracesDir = join(REPO_ROOT, "traces");
  const runsDir = join(REPO_ROOT, "runs");
  const jobsDir = join(REPO_ROOT, "jobs");

  const traceFiles = existsSync(tracesDir)
    ? readdirSync(tracesDir).filter((f) => f.endsWith(".jsonl")).sort()
    : [];

  const traceMetrics: ConfigMetrics[] = [];

  for (const file of traceFiles) {
    const events = parseJsonl(join(tracesDir, file));
    const startEv = events.find((e) => e.hook === "session_start");
    const receiptEv = events.find((e) => e.hook === "cost_receipt");
    const turnEnds = events.filter((e) => e.hook === "turn_end");
    const reqs = events.filter((e) => e.hook === "before_provider_request");
    const respEvents = events.filter((e) => e.hook === "provider_response");

    let uncachedInput = 0;
    let cachedInput = 0;
    let output = 0;
    let uncachedInputUsd = 0;
    let cachedInputUsd = 0;
    let outputUsd = 0;
    let actualPaidUsd = 0;
    let configACounterfactualUsd = 0;
    const callLatencies: number[] = [];
    const decisionOverheads: number[] = [];

    for (const r of respEvents) {
      if (typeof r.latencyMs === "number") callLatencies.push(r.latencyMs);
    }

    for (let i = 0; i < turnEnds.length; i += 1) {
      const te = turnEnds[i];
      const u = normalizeUsage(te.usage);
      const tier: TierName =
        te.tier === "economy" || te.tier === "standard" || te.tier === "premium"
          ? te.tier
          : "standard";
      const cfg = policy.tiers[tier];
      const cachedReadMult = cfg.cachedReadMultiplier ?? 1;

      uncachedInput += u.input + u.cacheWrite;
      cachedInput += u.cacheRead;
      output += u.output;

      uncachedInputUsd += ((u.input + u.cacheWrite) / 1_000_000) * cfg.inputPerM;
      cachedInputUsd += (u.cacheRead / 1_000_000) * cfg.inputPerM * cachedReadMult;
      outputUsd += (u.output / 1_000_000) * cfg.outputPerM;

      actualPaidUsd +=
        typeof te.actualCostUsd === "number"
          ? te.actualCostUsd
          : cfg.freeTier
            ? 0
            : computeReferenceSpendUsd(cfg, u);
      configACounterfactualUsd +=
        typeof te.configACostUsd === "number"
          ? te.configACostUsd
          : computeTurnCostUsd(policy.baselineConfigA, u);

      const teTs = typeof te.ts === "string" ? Date.parse(te.ts) : NaN;
      const reqTs = typeof reqs[i]?.ts === "string" ? Date.parse(String(reqs[i].ts)) : NaN;
      if (callLatencies.length < turnEnds.length && Number.isFinite(teTs) && Number.isFinite(reqTs)) {
        callLatencies.push(Math.max(0, teTs - reqTs));
      }
      if (i + 1 < reqs.length) {
        const nextReqTs = typeof reqs[i + 1]?.ts === "string" ? Date.parse(String(reqs[i + 1].ts)) : NaN;
        if (Number.isFinite(teTs) && Number.isFinite(nextReqTs)) {
          decisionOverheads.push(Math.max(0, nextReqTs - teTs));
        }
      }
    }

    const firstTs = typeof events[0]?.ts === "string" ? Date.parse(String(events[0].ts)) : NaN;
    const lastTs =
      typeof events[events.length - 1]?.ts === "string"
        ? Date.parse(String(events[events.length - 1].ts))
        : NaN;
    const wallClockMs =
      Number.isFinite(firstTs) && Number.isFinite(lastTs) ? Math.max(0, lastTs - firstTs) : null;

    const totalIn = uncachedInput + cachedInput;
    const cacheHitRate = totalIn > 0 ? Number((cachedInput / totalIn).toFixed(4)) : 0;
    const switchCount =
      typeof receiptEv?.switchesExecuted === "number"
        ? receiptEv.switchesExecuted
        : events.filter((e) => e.hook === "model_switch" || e.hook === "switch_attempt").length;

    const engineLabel =
      typeof startEv?.engine === "string"
        ? startEv.engine
        : typeof receiptEv?.engine === "string"
          ? receiptEv.engine
          : "probe";

    traceMetrics.push({
      configuration: `traces/${file} (${engineLabel})`,
      sourceKind: "trace",
      trialsOrSessions: 1,
      passCount: null,
      passRate: null,
      actualPaidUsd: Number(actualPaidUsd.toFixed(6)),
      repricedEstimate: {
        uncachedInput,
        cachedInput,
        output,
        uncachedInputUsd: Number(uncachedInputUsd.toFixed(6)),
        cachedInputUsd: Number(cachedInputUsd.toFixed(6)),
        outputUsd: Number(outputUsd.toFixed(6)),
        totalRepricedUsd: Number((uncachedInputUsd + cachedInputUsd + outputUsd).toFixed(6)),
      },
      configACounterfactualUsd: Number(configACounterfactualUsd.toFixed(6)),
      cacheHitRate,
      latencyMedianMs: percentile(callLatencies, 0.5),
      latencyP90Ms: percentile(callLatencies, 0.9),
      wallClockMedianMs: wallClockMs,
      pluginDecisionOverheadMedianMs: percentile(decisionOverheads, 0.5),
      switchCount,
    });
  }

  // Scan runs/ directory for raw Pi JSONL event streams
  const runFiles = existsSync(runsDir)
    ? readdirSync(runsDir).filter((f) => f.endsWith(".jsonl")).sort()
    : [];
  const runStreamSummaries = runFiles.map((file) => {
    const events = parseJsonl(join(runsDir, file));
    const msgEnds = events.filter((e) => e.type === "message_end");
    return {
      file: `runs/${file}`,
      totalEvents: events.length,
      messageEnds: msgEnds.length,
    };
  });

  // Scan local Harbor jobs/ directory if present on the user's machine (never fabricated when absent)
  const harborJobs: Array<Record<string, unknown>> = [];
  if (existsSync(jobsDir)) {
    for (const jobName of readdirSync(jobsDir).sort()) {
      const resultPath = join(jobsDir, jobName, "result.json");
      if (existsSync(resultPath)) {
        try {
          harborJobs.push({
            job: `jobs/${jobName}`,
            result: JSON.parse(readFileSync(resultPath, "utf8")) as Record<string, unknown>,
          });
        } catch {
          // Ignore malformed job result
        }
      }
    }
  }

  const mde5 = computePassRateMde(5);
  const outputReport = {
    generatedAt: new Date().toISOString(),
    heldOutTaskCount: 5,
    mde: {
      n5_alpha05_power80: mde5,
      n20_alpha05_power80: computePassRateMde(20),
      note: `At n=5, minimum detectable pass-rate difference is +/-${(mde5 * 100).toFixed(1)} pp (alpha=0.05, power=0.80, p0=0.50); small samples only detect catastrophic drops.`,
    },
    traceSessions: traceMetrics,
    runStreams: runStreamSummaries,
    localHarborJobsFound: harborJobs.length,
    harborJobs,
    pairedComparisonVsConfigA: meanAndCi95([]),
  };

  console.log(JSON.stringify(outputReport, null, 2));
}

main();
