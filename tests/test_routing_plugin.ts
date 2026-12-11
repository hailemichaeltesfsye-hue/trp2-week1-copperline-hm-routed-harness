import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeReferenceSpendUsd, estimateSwitchCost } from "../extension/cache-estimator.ts";
import { createRoutingEngine, detectFloorLock } from "../extension/engines.ts";
import { loadPolicy } from "../extension/policy-loader.ts";
import routedHarnessExtension from "../extension/routed-harness.ts";

// 1. Policy loader test against repo routing-policy.yaml
const { policy } = loadPolicy("/workspace");
assert.equal(policy.engine, "heuristic");
assert.equal(policy.tiers.economy.provider, "openrouter");
assert.equal(policy.tiers.economy.model, "nvidia/nemotron-3-ultra-550b-a55b:free");
assert.equal(policy.tiers.standard.model, "gemini-4-hydrogen");
assert.equal(policy.baselineConfigA.inputPerM, 1.5);
assert.ok(policy.floorPolicy.floorPaths.includes("review"));
assert.equal(policy.tiers.economy.freeTier, true);
assert.equal(policy.baselineConfigA.inputPerM / policy.tiers.economy.inputPerM, 6);
assert.equal(policy.baselineConfigA.outputPerM / policy.tiers.economy.outputPerM, 3.75);

assert.equal(
  computeReferenceSpendUsd(
    { inputPerM: 1.5, outputPerM: 7.5 },
    {
      input: 1200,
      output: 100,
      cacheRead: 20000,
      cacheWrite: 0,
      reasoning: 0,
      totalTokens: 21300,
      costTotalUsd: 0,
    },
  ),
  0.03255,
);

// 2. Floor lock detection
assert.equal(detectFloorLock("Please review this architecture", policy), "premium");
assert.equal(detectFloorLock("Read README.md", policy), null);

// 3. Cache-cost estimator: veto a downgrade when cold-prefix re-ingestion costs more.
const vetoed = estimateSwitchCost(
  policy,
  "standard",
  "economy",
  {
    input: 1000,
    output: 250,
    cacheRead: 20000,
    cacheWrite: 0,
    reasoning: 0,
    totalTokens: 21250,
    costTotalUsd: 0.001525,
  },
  21000,
  false,
);
assert.equal(vetoed.approved, false, `Expected veto, got: ${vetoed.reason}`);

// Small cold context (no cacheRead, 1200 input) -> profitable switch to economy
const approved = estimateSwitchCost(
  policy,
  "standard",
  "economy",
  {
    input: 1200,
    output: 400,
    cacheRead: 0,
    cacheWrite: 0,
    reasoning: 0,
    totalTokens: 1600,
    costTotalUsd: 0.00136,
  },
  1200,
  false,
);
assert.equal(approved.approved, true, `Expected approval, got: ${approved.reason}`);

// 4. Swappable routing engines (heuristic + small-llm with mock registry)
const hEngine = createRoutingEngine("heuristic");
const lEngine = createRoutingEngine("small-llm");

const fakeModels: Record<string, any> = {
  "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free": {
    provider: "openrouter",
    id: "nvidia/nemotron-3-ultra-550b-a55b:free",
    reasoning: true,
    contextWindow: 1000000,
  },
  "google/gemini-4-hydrogen": {
    provider: "google",
    id: "gemini-4-hydrogen",
    reasoning: true,
    contextWindow: 1000000,
  },
};

const fakeCtx: any = {
  cwd: "/workspace",
  model: fakeModels["google/gemini-4-hydrogen"],
  modelRegistry: {
    find: (p: string, m: string) => fakeModels[`${p}/${m}`],
    complete: async () => ({
      content: [{ type: "text", text: '{"tier":"economy","reason":"simple read"}' }],
      usage: { input: 50, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 60 },
    }),
  },
  ui: { notify: () => {} },
  sessionManager: { getSessionId: () => "test-session-1" },
};

const hProp = await hEngine.decide(
  {
    phase: "level1_intake",
    turnIndex: 0,
    promptText: "Read Dockerfile.pi and print the FROM line",
    currentTier: "standard",
    floorLock: null,
    lastToolNames: [],
    lastToolErrors: 0,
    consecutiveErrors: 0,
    cleanReadStreak: 0,
    lastUsage: null,
    contextTokensEstimate: 0,
    signals: [],
    cooldowns: {},
  },
  policy,
  fakeCtx,
);
assert.equal(hProp.tier, "economy");

const lProp = await lEngine.decide(
  {
    phase: "level2_turn",
    turnIndex: 1,
    promptText: "",
    currentTier: "standard",
    floorLock: "standard",
    lastToolNames: ["read"],
    lastToolErrors: 0,
    consecutiveErrors: 0,
    cleanReadStreak: 1,
    lastUsage: null,
    contextTokensEstimate: 1000,
    signals: [],
    cooldowns: {},
  },
  policy,
  fakeCtx,
);
// Small-LLM proposed economy, but floorLock="standard" must bound it to standard.
assert.equal(lProp.tier, "standard");

// 5. Full ExtensionAPI lifecycle & trace generation test
const tmpDir = mkdtempSync(join(tmpdir(), "routed-pi-test-"));
try {
  const handlers: Record<string, Function[]> = {};
  const commands: Record<string, any> = {};
  const flags: Record<string, any> = {};
  let currentModel = fakeModels["google/gemini-4-hydrogen"];
  let thinkingLevel = "medium";
  const notices: string[] = [];

  const mockPi: any = {
    registerFlag: (name: string, opts: any) => {
      flags[name] = opts.default;
    },
    getFlag: (name: string) => flags[name],
    registerCommand: (name: string, def: any) => {
      commands[name] = def;
    },
    on: (ev: string, fn: Function) => {
      (handlers[ev] ??= []).push(fn);
    },
    setModel: async (m: any) => {
      currentModel = m;
      extCtx.model = m;
      return true;
    },
    getThinkingLevel: () => thinkingLevel,
    setThinkingLevel: (lvl: string) => {
      thinkingLevel = lvl;
    },
  };

  const extCtx: any = {
    ...fakeCtx,
    cwd: tmpDir,
    model: currentModel,
    ui: { notify: (msg: string) => notices.push(msg) },
    sessionManager: { getSessionId: () => "unit-sess" },
  };

  process.env.ROUTED_PI_TRACE_DIR = join(tmpDir, "traces");
  process.env.ROUTED_PI_POLICY_PATH = "/workspace/routing-policy.yaml";

  routedHarnessExtension(mockPi);
  assert.ok(commands.route, "Expected /route command");
  assert.ok(commands["route-pin"], "Expected /route-pin command");
  assert.ok(commands["route-disable"], "Expected /route-disable command");

  for (const fn of handlers.session_start ?? []) await fn({}, extCtx);
  for (const fn of handlers.before_agent_start ?? []) {
    await fn({ prompt: "Read Dockerfile.pi and print the FROM line" }, extCtx);
  }
  assert.equal(currentModel.id, "nvidia/nemotron-3-ultra-550b-a55b:free");

  // Trigger 2 consecutive tool failures -> escalation signal
  for (const fn of handlers.tool_execution_end ?? []) {
    await fn({ toolName: "bash", isError: true, result: "AssertionError" }, extCtx);
    await fn({ toolName: "bash", isError: true, result: "FAILED test_x" }, extCtx);
  }

  for (const fn of handlers.turn_end ?? []) {
    await fn(
      {
        turnIndex: 0,
        message: {
          provider: "openrouter",
          model: "nvidia/nemotron-3-ultra-550b-a55b:free",
          usage: { input: 1200, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 1300 },
        },
        toolResults: [],
      },
      extCtx,
    );
  }
  assert.equal(currentModel.id, "gemini-4-hydrogen");

  await commands.route.handler("status", extCtx);
  await commands.route.handler("receipt", extCtx);
  await commands["route-pin"].handler("premium", extCtx);
  assert.equal(currentModel.id, "gemini-4-hydrogen");
  await commands["route-disable"].handler("", extCtx);
  await commands.route.handler("enable", extCtx);
  await commands["route-pin"].handler("off", extCtx);

  for (const fn of handlers.before_provider_request ?? []) {
    await fn({ payload: { model: "gemini-4-hydrogen" } }, extCtx);
  }
  for (const fn of handlers.after_provider_response ?? []) {
    await fn({ status: 200, headers: {} }, extCtx);
  }

  for (const fn of handlers.before_provider_request ?? []) {
    await fn({ payload: { model: "gemini-4-hydrogen" } }, extCtx);
  }
  for (const fn of handlers.after_provider_response ?? []) {
    await fn({ status: 413 }, extCtx);
  }
  for (const fn of handlers.turn_end ?? []) {
    await fn(
      {
        turnIndex: 1,
        message: {
          provider: "google",
          model: "gemini-4-hydrogen",
          usage: { input: 1200, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 1300 },
        },
        toolResults: [],
      },
      extCtx,
    );
  }
  assert.equal(currentModel.provider, "openrouter");

  for (const fn of handlers.before_provider_request ?? []) {
    await fn({ payload: { model: "nvidia/nemotron-3-ultra-550b-a55b:free" } }, extCtx);
  }
  for (const fn of handlers.after_provider_response ?? []) {
    await fn({ status: 429, headers: {} }, extCtx);
  }
  for (const fn of handlers.turn_end ?? []) {
    await fn(
      {
        turnIndex: 2,
        message: {
          provider: "openrouter",
          model: "nvidia/nemotron-3-ultra-550b-a55b:free",
          usage: { input: 1200, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 1300 },
        },
        toolResults: [],
      },
      extCtx,
    );
  }
  assert.equal(currentModel.provider, "google");

  for (const fn of handlers.agent_end ?? []) await fn({}, extCtx);

  const traceText = readFileSync(join(tmpDir, "traces", "unit-sess.jsonl"), "utf8");
  const events = traceText
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  const hooks = new Set(events.map((e) => e.hook));
  for (const req of [
    "session_start",
    "route_decision",
    "model_switch",
    "signal_triggered",
    "turn_end",
    "cache_estimate",
    "cost_receipt",
  ]) {
    assert.ok(hooks.has(req), `Missing trace hook: ${req}`);
  }
  const receipt = events.find((e) => e.hook === "cost_receipt");
  assert.equal(receipt.actualCostUsd, 0);
  assert.ok(receipt.referenceCostUsd > 0);
  assert.ok(receipt.savingsUsd > 0, `Expected positive savings vs Config A, got ${receipt.savingsUsd}`);
  const tooLargeSignal = events.find((e) => e.hook === "signal_triggered" && e.status === 413);
  assert.ok(tooLargeSignal, "Expected HTTP 413 to be logged as a failover signal");
  assert.equal(tooLargeSignal.retrySamePayload, false);
  const rateLimitSignal = events.find((e) => e.hook === "signal_triggered" && e.status === 429);
  assert.ok(rateLimitSignal, "Expected HTTP 429 to be logged as a failover signal");
  assert.equal(rateLimitSignal.backoffMs, 500);
  const providerResponses = events.filter((e) => e.hook === "provider_response");
  assert.ok(providerResponses.some((e) => e.status === 200 && e.latencyMs >= 0));
  assert.ok(providerResponses.some((e) => e.status === 413 && e.responseAttempt === 1));
  assert.ok(providerResponses.some((e) => e.status === 429 && e.responseAttempt === 1));
  console.log("ALL ROUTING PLUGIN TESTS PASSED:", {
    events: events.length,
    receiptSavingsUsd: receipt.savingsUsd,
    receiptSavingsPct: receipt.savingsPct,
  });
} finally {
  delete process.env.ROUTED_PI_TRACE_DIR;
  delete process.env.ROUTED_PI_POLICY_PATH;
  rmSync(tmpDir, { recursive: true, force: true });
}
