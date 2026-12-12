# Design: Routed Pi Harness

## Purpose

The harness is a Pi extension and Harbor adapter for choosing among configured model tiers during a coding-agent session. It is a terminal tool, not a user-facing web application. The project aims to make routing decisions inspectable and to estimate the cost impact of switching models.

## Components

- `routing-policy.yaml` defines model tiers, reference prices, floor terms, cooldowns, compaction tier, and estimator settings.
- `extension/engines.ts` contains the deterministic heuristic and optional small-LLM classifier.
- `extension/cache-estimator.ts` estimates whether a downgrade repays its cold-prefix cost over the configured turn horizon.
- `extension/routed-harness.ts` connects those rules to Pi lifecycle hooks, changes models, handles signals, records JSONL traces, and exposes `/route` commands.
- `adapter/routed_pi.py` uploads the extension and policy into a Harbor environment, passes configured provider credentials to Pi, and reads the cost receipt.

## Request flow

At session intake, prompt text can set a floor or select an initial tier. At turn end, the engine considers provider errors, tool outcomes, read-only tool streaks, and context pressure. A deterministic cache-cost check can veto a downgrade. Provider errors can cool down a model and direct a later request to an available configured model. Failed requests are not transparently resent.

Before compaction, the extension asks the configured compaction model for a summary. If the model is unavailable, the response is empty, or the call errors, Pi's default compaction is used.

## Observability and operator control

JSONL traces record route decisions, model changes, provider status and latency, turn usage, cache estimates, compaction events, and receipts. Provider key labels are logged, not key values. `/route` reports the active model and receipt. `/route receipt` prints the receipt. `/route disable` turns off automatic routing; `/route pin off` clears a manual pin and returns to automatic routing.

## Limits

The extension's cost receipt is an estimate based on provider-reported usage and configured reference prices. A missing cost on a tier marked free can be recorded as zero; the extension does not query billing systems. Failover can bypass a floor. Trace write errors are swallowed. The two recorded Harbor trials used direct Pi, not this adapter, and both received zero reward. Current results do not demonstrate that routing saves money or preserves solve rate.
