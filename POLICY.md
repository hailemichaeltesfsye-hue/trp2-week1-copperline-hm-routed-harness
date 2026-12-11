# Copperline HM — Routed Pi Harness Policy (`POLICY.md`)

This document specifies the model-routing, cache-cost, thinking/compaction, and budget-protection policy implemented by the Pi routing plugin in [extension/routed-harness.ts](file:///c:/trp2-week1/extension/routed-harness.ts) and configured via [routing-policy.yaml](file:///c:/trp2-week1/routing-policy.yaml).

---

## 1. Model Tiers & Baseline (Config A)

| Tier | Default Provider / Model | Thinking Level | Reference Input ($/1M) | Reference Output ($/1M) | Role |
|---|---|---|---:|---:|---|
| `economy` (Model B) | `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` | `low` | `$0.25` | `$2.00` | Free-tier routine calls and fallback |
| `standard` (Model A) | `google/gemini-4-hydrogen` | `medium` | `$1.50` | `$7.50` | Free-tier coding, tool calls, and compaction |
| `premium` | `google/gemini-4-hydrogen` | `high` | `$1.50` | `$7.50` | Critical floor alias; no third, potentially paid model |

- **Price check date:** 2026-12-11. These are standard reference rates, not the free request price. The OpenRouter reference uses its listed KT standard variant; the `:free` route is expected to charge `$0`.
- **Price gaps:** Model A / Model B = `6.0x` input and `3.75x` output.
- **Actual spend:** A free-tier call with no positive provider-reported cost is recorded as `$0`; any positive provider-reported cost is preserved and must be investigated.
- **Fallback ordering:** The router switches between the configured Google and OpenRouter models after a recognized provider error. Provider-specific quotas still apply; extra keys in one project/account are not treated as extra quota.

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
    2. `small-llm` (**Small-LLM router engine**): queries the configured OpenRouter `:free` model via `ctx.modelRegistry.complete` with `cacheRetention: "none"` and a short timeout for `{ tier, reason }`, falling back to `heuristic` on timeout/error.
  - **Hard Policy Guard:** Regardless of which engine proposes a tier, deterministic policy gates enforce `floorLock`, provider cooldowns, user `/route pin`, and the pre-switch cache-cost estimator.

---

## 3. Pre-Switch Cache-Cost Estimator

Switching providers or models mid-session can invalidate warm provider-side KV prefix caches (observed as `cacheRead: 0` on Turn 1 after a provider switch in [traces/probe-switch.jsonl](file:///c:/trp2-week1/traces/probe-switch.jsonl)).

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
- **Compaction Routing (`session_before_compact`):** Routes compaction summarization to `compactionTier` (`standard` / `gemini-4-hydrogen`) with `cacheRetention: "none"` and a fresh `sessionId`. Falls back to Pi's built-in compaction if the model is unavailable or errors.

---

## 5. Run Signals & Step-Down / Escalation

1. **Tool / Test Failure Signal (`tool_execution_end`):** Tracks `isError` and failure patterns (`FAILED`, `AssertionError`, `Traceback`, `SyntaxError`, `Command failed`). `>= 2` consecutive errors triggers automatic **escalation** (`economy -> standard -> premium`).
2. **Provider Error Signal (`after_provider_response`, `turn_end`):** On HTTP `413`, `429`, `503`, `529`, or `404`, records the failure, cools down the model, and routes the next request to the other configured model when available. For `429`/`503`/`529`, it waits for `Retry-After` when supplied, otherwise uses bounded exponential delay. A `413` is not retried with the same payload. The extension does not transparently resend a failed request.
3. **Clean Mechanical Read Streak (`turn_end`):** After `>= 2` consecutive error-free turns consisting strictly of read-only exploration (`read`, `grep`, `find`, `ls`), proposes **step-down** (`premium -> standard -> economy`), gated by floor lock and the cache-cost estimator.
4. **Context Pressure Signal (`turn_end`):** When prompt tokens exceed `65%` of the current model's `contextWindow`, escalates to a higher-window tier (`standard` / `premium`) prior to compaction.

---

## 6. Operator Commands & Trace Output

- `/route` or `/route status`: show active model, tier, engine, floor lock, pin state, cooldowns, actual spend, reference spend, and Config A estimate.
- `/route engine <heuristic|small-llm>`: hot-swap the active routing engine.
- `/route receipt`: print full Config A counterfactual cost receipt.
- `/route pin <economy|standard|premium|provider/model|off>` (or `/route-pin ...`): pin a model/tier or unpin (`off`).
- `/route disable` / `/route enable` (or `/route-disable` / `/route-enable`): pause or resume automatic routing.
- **Traces (`traces/*.jsonl`):** Each provider request logs a call index and environment-variable key label (never a key value). Turn records include tokens, actual spend, reference spend, and Config A cost; routing events include the switch reason.
