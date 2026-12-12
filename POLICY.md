# Routed Pi Policy

This document describes the behavior implemented by `extension/routed-harness.ts`, `extension/engines.ts`, `extension/cache-estimator.ts`, and `routing-policy.yaml`. It is an implementation description, not evidence that routing reduced cost or improved task success.

## Models, rates, and receipts

The policy file defines:

| Tier | Provider/model | Thinking | Configured reference input/output per million tokens |
|---|---|---|---:|
| Economy | OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` | Low | `$0.25` / `$2.00` |
| Standard | Google `gemini-4-hydrogen` | Medium | `$1.50` / `$7.50` |
| Premium | Google `gemini-4-hydrogen` | High | `$1.50` / `$7.50` |

These are configured reference rates, not provider invoices. Standard and premium are the same model with different thinking levels. The policy's free-tier flags do not verify account access or billing.

At turn end, a positive provider-reported `usage.cost.total` is used as the plugin's actual-cost field. Otherwise, a tier marked `freeTier` is assigned zero; for a non-free tier the plugin computes cost from configured rates and usage. Reference cost and Config A counterfactual cost are computed separately. Missing usage fields default to zero. These receipt fields are not a substitute for provider billing records.

Thinking is set from the selected tier and clamped to `off` if the selected model does not support reasoning.

## Intake and tier floors

At `before_agent_start`, the plugin checks prompt text:

- The critical regex `review`, `plan`, `security`, `audit`, `vulnerability`, or `architecture` sets the critical floor, configured as premium.
- Otherwise, a substring in configured `floorPaths` sets the regular floor, configured as standard. The current list is `review`, `plan`, `architecture`, `security`, `audit`, and `migration`.
- Without a floor, the heuristic selects economy only when the prompt is at most 240 characters and matches its simple-inspection keyword regex. Other prompts select standard.
- A floor is retained as a session minimum for the session and can only increase. The code does not inspect active tools or determine whether a prompt refers to a single file.
- At session start, the current tier is inferred from Pi's active model. At intake, pinning or disabling automatic routing skips the route decision.

The configured list does not contain `refactor`. The critical regex also includes `vulnerability`, which is not a configured floor path.

## Engines and turn routing

The engine is `heuristic` by default. `/route engine heuristic` and `/route engine small-llm` change it.

- The `--route-engine` flag or `ROUTED_PI_ENGINE` environment variable can override the policy's engine. The `--route-policy` flag or `ROUTED_PI_POLICY_PATH` environment variable can select a policy file. `ROUTED_PI_TRACE_DIR` can override the trace directory.
- The heuristic uses prompt length and keywords at intake. At turn end, failover signals choose standard from economy, economy from standard, and standard from premium. Failure or pressure signals step up one tier, meaning standard from economy and premium from standard or premium. A streak of clean read-only tool completions can step down; `edit`, `write`, or `bash` while on economy selects standard; otherwise the current tier is held.
- Read-only tools are exactly `read`, `grep`, `find`, and `ls`. The streak counter increments per successful tool completion, not per full turn.
- The small-LLM engine calls the configured OpenRouter model when no failover, escalation, or pressure signal is present. It sends at most 300 prompt characters for classification, requests a tier and short reason, limits the call with the configured 4,000 ms timeout and 120 output-token cap, disables cache retention, and falls back to the heuristic on missing model, invalid response, timeout, or error.
- Floors bound ordinary proposals. A failover signal bypasses the floor bound in the outer turn handler. Therefore a floor is not absolute during failover.
- The model resolver tries a tier's primary model and its fallbacks, skipping cooled models. If every candidate is cooled, it tries the primary anyway. A missing model or a `false` return from `pi.setModel` is traced rather than raised to the agent.
- Provider response traces include the call index, response attempt, provider/model, key label, HTTP status, and latency. Before a request, the extension logs payload length and a count of thinking markers, not payload text.

When automatic routing is disabled or a model is pinned, turns are still costed and traced, but the automatic turn-end route decision is skipped.

## Cost estimator

Before a downgrade, the estimator compares staying on the current tier with switching over the configured remaining-turn horizon. It estimates a cold prefix on a model/provider change, estimates a cached share when usage does not provide one, and applies the configured safety margin. A downgrade is approved only when estimated switch cost plus margin is lower than estimated stay cost. Same-tier changes are allowed; upgrades and forced safety/failover changes bypass the veto.

The default horizon is 2 turns, the default cached share is 70 percent, and the safety margin is `$0.00002`. With no usable usage data, the estimator starts from 1,000 uncached input tokens and 250 output tokens. It uses configured reference rates and does not query provider invoices or guarantee savings.

## Signals, cooldowns, and compaction

- Tool failures are detected from `isError` or output matching `FAILED`, `AssertionError`, `Traceback (most recent call last)`, `SyntaxError`, `ReferenceError`, `TypeError`, `ENOENT`, or a nonzero `exit code`. Two consecutive tool errors emit an escalation signal. A successful tool resets the consecutive-error count.
- HTTP `404`, `413`, `429`, `503`, and `529` responses emit failover signals and cool the model down for the configured 45,000 ms interval. For `429`, `503`, and `529`, the plugin waits for `Retry-After` capped at 30 seconds, or uses exponential delays starting at 500 ms and capped at 8,000 ms. The failed request is not resent by this extension; a later request may use another configured model.
- A turn-end error message matching rate-limit or model-not-found patterns also emits a failover signal.
- Context pressure is signaled at or above 65 percent of the active context window, using reported input plus cache-read tokens or the largest serialized-payload estimate seen. Below premium, the router may step up a tier.
- Compaction uses the configured standard tier and calls the model registry with a 4,096 output-token cap, cache retention disabled, and a fresh session ID. If Pi conversation serialization is unavailable, the plugin falls back to JSON serialization truncated to 24,000 characters. An unavailable model, error, or empty summary falls back to Pi's default compaction.

## Traces and operator commands

The extension traces routing decisions, model switches, provider status, response attempt and latency, turn usage, cache estimates, compaction outcomes, and a final cost receipt. It records provider key labels, never key values. Trace write errors are swallowed so they do not stop an agent turn.

- `/route` or `/route status` reports active model/tier, thinking level, and the current receipt.
- `/route receipt` prints the cost receipt.
- `/route pin <tier-or-provider/model>` pins a target. `/route pin off`, `clear`, or `none` clears the pin and restores automatic routing. `/route-pin` is an alias.
- `/route disable` disables automatic routing. `/route enable` reenables it.
- `/route-disable` and `/route-enable` are command aliases.
- `/route engine <heuristic|small-llm>` changes the engine.
- The adapter can forward configured Gemini, OpenRouter, OpenAI, Anthropic, and Groq key environment variables. Only Google and OpenRouter are model providers in the current routing policy.

## Implementation limits

The floor bypass during failover is a code behavior, not a guarantee of floor compliance. Invalid policy input silently falls back to defaults. Trace I/O failures are also silent. A missing provider cost or usage field can produce a zero or estimated receipt. No provider billing API is queried, and this policy does not transparently retry a failed request or rotate keys.

## Rule-by-rule reconciliation

| Policy area | Code behavior | Reconciliation |
|---|---|---|
| Intake floors | Critical regex terms set premium; configured floor-path terms set standard. The configured list has no `refactor` term. | Corrected above to match code. |
| Simple intake | Economy requires a prompt no longer than 240 characters matching the inspection regex. It does not check single-file scope or active tools. | Corrected above to match code. |
| Floor enforcement | Ordinary proposals are bounded by the floor. A failover signal bypasses that bound. | Documented as an implementation limit and tracked in `KNOWN_GAPS.md`. |
| Read-only step-down | The streak increments for each successful read-only tool completion, not once per clean turn. | Corrected above to match code. |
| Error escalation and provider failover | The exact tool-output patterns, HTTP statuses, cooldown, Retry-After cap, and fallback delay caps are stated above. | Corrected above to match code. |
| Cache estimator | Configured horizon, cached-share fallback, margin, and cost comparison are stated above. | Matches implementation and policy configuration. |
| Context pressure and compaction | Threshold, context estimate, output cap, serialization fallback, and default-compaction fallback are stated above. | Corrected above to match code. |
| Cost receipt and tracing | Receipt behavior, provider status fields, key labels, and silent trace-write failure are stated above. | Corrected above to distinguish telemetry from billing. |
| Commands and adapter | Route commands, aliases, policy overrides, and supported credential environment names are stated above. | Matches implementation. |

No policy statement above claims a behavior that is absent from the implementation. Remaining limitations are listed in `KNOWN_GAPS.md`.
