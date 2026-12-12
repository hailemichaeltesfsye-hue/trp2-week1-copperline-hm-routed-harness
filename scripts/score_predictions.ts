import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "..");

interface PredictionRecord {
  id: string;
  p: number;
  outcome: 0 | 1 | null;
  status: "resolved" | "pending";
  evidenceSources: string[];
  mechanism: string;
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

function main() {
  const tracesDir = join(REPO_ROOT, "traces");
  const jobsDir = join(REPO_ROOT, "jobs");
  const traceFiles = existsSync(tracesDir)
    ? readdirSync(tracesDir).filter((f) => f.endsWith(".jsonl")).sort()
    : [];

  const allTraceEvents: Array<Record<string, unknown>> = traceFiles.flatMap((f) =>
    parseJsonl(join(tracesDir, f)).map((ev): Record<string, unknown> => ({
      file: `traces/${f}`,
      ...ev,
    })),
  );

  const probeEvents = allTraceEvents.filter((e) => e.file === "traces/probe-switch.jsonl");
  const probeSwitchSuccess = probeEvents.some(
    (e) => e.hook === "switch_attempt" && e.setModelReturned === true,
  );
  const probeTurn1Success = probeEvents.some(
    (e) => e.hook === "turn_end" && e.turnIndex === 1 && e.msgProvider === "groq",
  );

  const rateLimitSignals = allTraceEvents.filter(
    (e) =>
      e.hook === "signal_triggered" &&
      (e.name === "rate_limit_429" || e.name === "http_429"),
  );

  const smallLlmEvents = allTraceEvents.filter(
    (e) => e.hook === "route_decision" && e.engine === "small-llm",
  );
  const smallLlmFallbackCount = smallLlmEvents.filter(
    (e) => typeof e.reason === "string" && e.reason.includes("fallback"),
  ).length;
  const smallLlmFloorViolations = smallLlmEvents.filter(
    (e) => e.boundedTier === "economy" && e.floorLock === "premium",
  ).length;

  const harborResultsCount = existsSync(jobsDir)
    ? readdirSync(jobsDir).filter((d) => existsSync(join(jobsDir, d, "result.json"))).length
    : 0;

  const predictions: PredictionRecord[] = [
    {
      id: "P1",
      p: 0.86,
      outcome: null,
      status: "pending",
      evidenceSources: ["traces/probe-switch.jsonl"],
      mechanism:
        probeSwitchSuccess && probeTurn1Success
          ? "1/1 cross-provider handoff succeeded in probe-switch.jsonl; full 20-task multi-turn Harbor sample still pending."
          : "Pending 20-task Harbor sample.",
    },
    {
      id: "P2",
      p: 0.82,
      outcome: null,
      status: "pending",
      evidenceSources: ["traces/01a25a7d-165b-72d5-9f30-bba1b08248fb.jsonl"],
      mechanism:
        "Deep contexts (>= 10k tokens) with >= 70% cached prefix have not yet occurred in recorded traces (max 4,199 tokens in traces/); unit tests verify veto mechanics, live Harbor contexts pending.",
    },
    {
      id: "P3",
      p: 0.88,
      outcome: null,
      status: "pending",
      evidenceSources: [
        "traces/01a25a7d-165b-72d5-9f30-bba1b08248fb.jsonl",
        "traces/01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl",
      ],
      mechanism:
        "Mixed partial traces: heuristic economy trace saved 77.2% vs Config A ($0.000232 vs $0.001019), while floor-locked small-LLM trace spent +357.86% ($0.024222 vs $0.005290) due to premium model mismatch; Harbor Config A vs Routed n=5 pending.",
    },
    {
      id: "P4",
      p: 0.78,
      outcome: null,
      status: "pending",
      evidenceSources: ["RESULTS.md", "traces/*.jsonl"],
      mechanism: `Observed ${rateLimitSignals.length} HTTP 429 trace signals in 2-4 turn local traces and 0 HTTP 429 exceptions in 3 sequential Harbor Config B trials (harborJobsOnDisk=${harborResultsCount}); multi-turn RoutedPi burst >= 12 RPM pending.`,
    },
    {
      id: "P5",
      p: 0.74,
      outcome: null,
      status: "pending",
      evidenceSources: ["RESULTS.md", "FAILURES.md"],
      mechanism:
        "Harbor Config B scored 0/3 (0.000, 0 exceptions) across nesquena, pyinfra, and olofk; Config A (16-36-40) and RoutedPi (17-09-09) exited pre-turn on 'No API key found for google.' before adapter/routed_pi.py exec_as_agent fix (rerun pending).",
    },
    {
      id: "P6",
      p: 0.84,
      outcome: null,
      status: "pending",
      evidenceSources: ["KNOWN_GAPS.md", "interim/world/scenarios/"],
      mechanism:
        "Sim Hours held-out scenario draw has not been executed/scored yet.",
    },
    {
      id: "P7",
      p: 0.81,
      outcome:
        smallLlmEvents.length > 0 && smallLlmFallbackCount === smallLlmEvents.length && smallLlmFloorViolations === 0
          ? 1
          : null,
      status:
        smallLlmEvents.length > 0 && smallLlmFallbackCount === smallLlmEvents.length && smallLlmFloorViolations === 0
          ? "resolved"
          : "pending",
      evidenceSources: ["traces/01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl"],
      mechanism: `In traces/01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl, small-llm fell back to deterministic heuristic on ${smallLlmFallbackCount}/${smallLlmEvents.length} turns and deterministic floor guards maintained ${smallLlmFloorViolations} floor violations.`,
    },
  ];

  const resolved = predictions.filter((r) => r.status === "resolved" && r.outcome !== null);
  const brierScore =
    resolved.length > 0
      ? Number(
          (
            resolved.reduce((acc, r) => acc + (r.p - (r.outcome ?? 0)) ** 2, 0) /
            resolved.length
          ).toFixed(6),
        )
      : null;

  console.log(
    JSON.stringify(
      {
        resolvedCount: resolved.length,
        pendingCount: predictions.length - resolved.length,
        brierScoreOverResolved: brierScore,
        predictions,
      },
      null,
      2,
    ),
  );
}

main();
