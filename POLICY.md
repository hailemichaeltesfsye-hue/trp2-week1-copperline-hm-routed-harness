# Copperline HM — Routed Pi Harness Policy (`POLICY.md`)

This document specifies the model-routing, cache-cost, thinking/compaction, and budget-protection policy implemented by the Pi routing plugin in [extension/routed-harness.ts](file:///c:/trp2-week1/extension/routed-harness.ts) and configured via [routing-policy.yaml](file:///c:/trp2-week1/routing-policy.yaml).

---

## 1. Model Tiers & Baseline (Config A)

| Tier | Default Provider / Model | Thinking Level | Input ($/1M) | Output ($/1M) | Cached Read Multiplier | Role |
|---|---|---|---:|---:|---:|---|
| `economy` | `groq/openai/gpt-oss-20b` | `low` | `$0.075` | `$0.30` | `1.00` (cold/no discount) | Mechanical reads, directory scans, grep/find, simple extraction, 429 fallback |
| `standard` | `google/gemini-3.5-flash-lite` | `medium` | `$0.300` | `$2.50` | `0.10` (`1000 bp`) | Default code synthesis, targeted edits, test execution, compaction |
| `premium` | `google/gemini-3.5-flash` | `high` | `$1.500` | `$7.50` | `0.10` (`1000 bp`) | `review`/`plan`/security floor paths, multi-file debugging, error recovery |

- **Config A Baseline (for Cost Receipt):** Always-on `google/gemini-3.5-flash-lite` (`$0.30/1M` input, `$2.50/1M` output, `0.10x` cached read) — configurable in `routing-policy.yaml` (`baselineConfigA`).
- **Fallback Ordering:** If a provider/model enters cooldown (HTTP 429, 503, 529, 404), the router steps down or across providers while honoring any active `floor_tier` lock unless no floor-eligible model is available.

---

## 2. Two-Level Routing Architecture

### Level 1 — Session / Task Intake (`before_agent_start`)
- Inspects the user prompt and active tools before Turn 0:
  - Matches `floorPaths` (`review`, `plan`, `architecture`, `security`, `audit`, `migration`, `refactor`) -> locks session minimum tier to `floorTier` (`standard` or `premium`, default `standard`, `premium` on `review`/`plan`/`security`).
  - Short, single-file inspection prompts -> starts at `economy`.
  - Multi-step implementation / debugging -> starts at `standard`.

### Level 2 — Per-Turn Dynamic Routing (`turn_end` -> next turn)
- Evaluates the completed turn's tool calls, tool results, context token size, and provider usage:
  - **Swappable Engines (`RoutingEngine`):**
    1. `heuristic` (**Zero-LLM deterministic engine**): zero external model calls; classifies turn phase from tool mix, error flags, prompt size, and streak counters.
    2. `small-llm` (**Small-LLM router engine**): queries a fast economy classifier (`groq/openai/gpt-oss-20b` via `ctx.modelRegistry.complete` with `cacheRetention: "none"` and short timeout) for `{ tier, reason }`, falling back cleanly to `heuristic` on timeout/error.
  - **Hard Policy Guard:** Regardless of which engine proposes a tier, deterministic policy gates enforce `floorLock`, provider cooldowns, user `/route pin`, and the pre-switch cache-cost estimator.

---

## 3. Pre-Switch Cache-Cost Estimator

Switching providers or models mid-session invalidates warm provider-side KV prefix caches (observed as `cacheRead: 0` on Turn 1 after `google` -> `groq` in [traces/probe-switch.jsonl](file:///c:/trp2-week1/traces/probe-switch.jsonl)).

Before approving a **downgrade** (`current -> target`), `estimateSwitchCost()` computes expected remaining cost over horizon `H` turns (`minRemainingTurns`, default `2`):
- **Stay on current model:** `H * (uncachedInput * P_in_cur + cachedPrefix * P_in_cur * cachedReadMult_cur + avgOut * P_out_cur)`
- **Switch to target model:**
  - Turn +1 (cold prefix): `(uncachedInput + cachedPrefix) * P_in_tgt + avgOut * P_out_tgt`
  - Remaining `H - 1` turns: `uncachedInput * P_in_tgt + cachedPrefix * P_in_tgt * cachedReadMult_tgt + avgOut * P_out_tgt`
- **Veto rule:** If `targetCost + safetyMarginUsd >= currentCost`, the downgrade is **vetoed** (`vetoed_by_cache_estimator`) and logged to `traces/`. Safety escalations triggered by error/failure signals bypass the downgrade veto so solve quality is never compromised.

---

## 4. Thinking & Compaction Handling

- **Thinking Level Mapping & Clamping:** Each tier maps to a thinking level (`economy: low`, `standard: medium`, `premium: high`). When switching to a non-reasoning model (`model.reasoning === false`), thinking is clamped to `"off"`.
- **Cross-Provider Payload Hygiene (`before_provider_request`):** Inspects outgoing payloads for provider-specific thinking blocks/signatures and logs `payloadChars` and `thinkingMarkers` to `traces/` for parity auditing.
- **Compaction Routing (`session_before_compact`):** Routes compaction summarization to `compactionTier` (`standard` / `gemini-3.5-flash-lite`) with `cacheRetention: "none"` and a fresh `sessionId` so one-off compaction summaries never pollute or pay cache-write overhead on the main coding prefix. Falls back gracefully to Pi's built-in compaction if the compaction model is unavailable or errors.

---

## 5. Run Signals & Step-Down / Escalation

1. **Tool / Test Failure Signal (`tool_execution_end`):** Tracks `isError` and failure patterns (`FAILED`, `AssertionError`, `Traceback`, `SyntaxError`, `Command failed`). `>= 2` consecutive errors triggers automatic **escalation** (`economy -> standard -> premium`).
2. **Provider 429 / Transient Error Signal (`after_provider_response`, `turn_end`):** On HTTP `429`, `503`, `529`, or `404` / rate-limit errors, puts the failing model/provider into timed cooldown (`rateLimitCooldownMs`) and **steps down / fails over** to the next healthy provider/tier.
3. **Clean Mechanical Read Streak (`turn_end`):** After `>= 2` consecutive error-free turns consisting strictly of read-only exploration (`read`, `grep`, `find`, `ls`), proposes **step-down** (`premium -> standard -> economy`), gated by floor lock and the cache-cost estimator.
4. **Context Pressure Signal (`turn_end`):** When prompt tokens exceed `65%` of the current model's `contextWindow`, escalates to a higher-window tier (`standard` / `premium`) prior to compaction.

---

## 6. Operator Commands & Trace Output

- `/route` or `/route status`: show active model, tier, engine, floor lock, pin state, cooldowns, actual spend vs Config A estimate, and net savings.
- `/route engine <heuristic|small-llm>`: hot-swap the active routing engine.
- `/route receipt`: print full Config A counterfactual cost receipt.
- `/route pin <economy|standard|premium|provider/model|off>` (or `/route-pin ...`): pin a model/tier or unpin (`off`).
- `/route disable` / `/route enable` (or `/route-disable` / `/route-enable`): pause or resume automatic routing.
- **Traces (`traces/*.jsonl`):** Every session writes structured JSONL events (`session_start`, `route_decision`, `cache_estimate`, `model_switch`, `signal_triggered`, `compaction`, `turn_end`, `cost_receipt`).
