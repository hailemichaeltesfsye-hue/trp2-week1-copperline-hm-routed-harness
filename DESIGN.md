# Design: Copperline HM Routed Pi Harness

## Purpose

The harness is a Pi coding-agent extension (`extension/`) and Harbor adapter (`adapter/routed_pi.py`) that route turns and isolated sub-tasks across configured model tiers while making every routing rule, cache trade-off, budget check, and counterfactual cost estimate inspectable.

## Components

- `routing-policy.yaml`: Defines model tiers (`economy`, `standard`, `premium`), reference input/output/cache-read/cache-write rates, provider `cacheTtlMs`, `floorPolicy`, `budgets` (cost ceiling and latency targets), `cacheEstimator`, and signal thresholds.
- `extension/engines.ts`: Implements the uniform `RoutingEngine` interface (`decide(...) -> { tier, thinkingLevel, confidence, reason }`) for both `ZeroLlmHeuristicEngine` and `SmallLlmRouterEngine` (with prompt-injection sanitization and deterministic fallback).
- `extension/cache-estimator.ts`: Implements `estimateSwitchCost` accounting for prefix size, cache warmth/TTL expiry, post-compaction cache resets, `cacheReadPerM`, `cacheWritePerM`, `inputPerM`, `outputPerM`, and `minRemainingTurns`.
- `extension/subtask-router.ts`: Registers `delegate_subtask` (`pi.registerTool`) to execute bounded sub-tasks in a fresh, isolated single-message context without leaking or mutating parent conversation history.
- `extension/routed-harness.ts`: Connects routing engines, policy floors, cost/latency budgets, cooldowns, compaction resets, `/route` UX commands, and JSONL tracing to Pi lifecycle hooks.
- `adapter/routed_pi.py`: Uploads the extension bundle and policy into Harbor containers, forwards provider keys, and attaches the session `cost_receipt` to `AgentContext`.

## Switch Economics & Worked Numerical Examples

`estimateSwitchCost` compares `stayCostUsd` on `currentTier` against `switchCostUsd` on `targetTier` over `H = minRemainingTurns` (`2` by default). A downgrade is approved only if:

$$\text{switchCostUsd} + \text{safetyMarginUsd} < \text{stayCostUsd}$$

### Example A: Warm Prefix Veto (`standard` -> `economy`)
Suppose `standard` (`gemini-4-hydrogen`: `$1.50/1M` input, `$0.075/1M` `cacheReadPerM`, `$7.50/1M` output, `cacheTtlMs = 300,000`) is warm (`timeSinceLastCallMs = 5,000 ms`, no compaction reset) with `cachedPrefixTokens = 20,000`, `uncachedTokens = 1,000`, `avgOutputTokens = 250`, `H = 2`, and `safetyMarginUsd = $0.000020`. Target `economy` (`nemotron-3-ultra`: `$0.25/1M` input, `$0.25/1M` `cacheWritePerM`, `$0.25/1M` `cacheReadPerM`, `$2.00/1M` output):
- **Stay turn:** `(1,000 / 1e6) * 1.50 + (20,000 / 1e6) * 0.075 + (250 / 1e6) * 7.50 = $0.001500 + $0.001500 + $0.001875 = $0.004875/turn`
- **Stay total (`H = 2`):** `2 * $0.004875 = $0.009750`
- **Switch turn 1 (cold prefix write):** `(1,000 / 1e6) * 0.25 + (20,000 / 1e6) * 0.25 + (250 / 1e6) * 2.00 = $0.000250 + $0.005000 + $0.000500 = $0.005750`
- **Switch turn 2 (target rate):** `$0.005750`
- **Switch total (`H = 2`):** `$0.005750 + $0.005750 = $0.011500`
- **Decision:** `$0.011500 + $0.000020 >= $0.009750` (`delta = +$0.001750`). **Vetoed** (`downgradesVetoedByCache += 1`).

### Example B: Cold Prefix / Post-Compaction Approval (`standard` -> `economy`)
Now suppose the same `21,000`-token session just experienced compaction (`cacheResetAfterCompaction = true`) OR sat idle longer than `cacheTtlMs` (`timeSinceLastCallMs = 450,000 ms > 300,000 ms`), so `cacheWarm = false`:
- **Stay turn 1 (must pay cold write on `standard`):** `(1,000 / 1e6) * 1.50 + (20,000 / 1e6) * 1.50 + (250 / 1e6) * 7.50 = $0.033375`
- **Stay turn 2 (warm read on `standard`):** `$0.004875`
- **Stay total (`H = 2`):** `$0.033375 + $0.004875 = $0.038250`
- **Switch total (`H = 2` on `economy`):** `$0.011500`
- **Decision:** `$0.011500 + $0.000020 < $0.038250` (`delta = -$0.026750`). **Approved** (`pi.setModel` switches to `economy`).

### Estimator Limitations
- **Unknown remaining horizon:** True remaining turns in a session are unknown at `turn_end`; `minRemainingTurns` is a fixed policy horizon.
- **Approximated cached share:** When a provider omits `usage.cacheRead` or reports `0` on a warm session, the estimator falls back to `defaultCachedShare` (`0.70`) of prior input tokens, which can over- or under-predict actual provider cache hits (`cacheDrift` is logged post-call at `turn_end`).
- **Reference rates vs billed `$0`:** Estimator break-even math uses configured standard reference rates (`$/1M`), whereas free-tier endpoints may report `$0` billed cost.

## Context Integrity, Switches, Compaction, and Sub-Task Isolation

- **What each cross-provider switch loses:** Switching between Google Gemini and OpenAI-compatible/OpenRouter models strips provider-specific reasoning envelopes (`thinking` / `thoughtSignature` blocks), resets server-side prefix caches (`cacheRead` drops to `0` on the switch turn), and can expose subtle tool-schema or reasoning-effort clamping differences (`clampThinking` clamps to `"off"` when `model.reasoning` is false).
- **Parent prefix immutability:** `before_provider_request` performs strictly read-only telemetry (`payloadChars`, `thinkingMarkers`, `ctxModel`) and never mutates or rewrites parent prompt messages.
- **Compaction cache reset:** Both `session_compact` and `session_before_compact` mark an explicit full cache reset (`cacheResetSinceLastTurn = true`, `lastUsage = null`, `lastCacheEstimate = null`) and log `compaction_cache_reset` (`cacheWarm: false`) so subsequent turns do not falsely assume warm prefixes.
- **Isolated sub-task routing (`delegate_subtask`):** When the parent invokes `delegate_subtask`, `extension/subtask-router.ts` selects a tier/effort via `engine.decide` + policy floors/budgets and sends ONLY `{ taskKind, goal, relevantFiles, contextSummary, constraints, expectedOutput }` in a single isolated prompt (`parentHistoryIncluded: false`, `cacheRetention: "none"`, fresh `sessionId`). Pi's main conversation history is untouched, `subtask_dispatch` and `subtask_result` are logged, and only a compact JSON summary returns to the parent.
