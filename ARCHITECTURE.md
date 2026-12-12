# Week 1 Final: Routed Pi Architecture

Price and model documentation checked **2026-12-11**. These are candidates, not proof of a
successful live run.

The configured policy pair below is not evidence that the evaluation used a price-separated pool.
The user reports that Config A and Config B used the same model, so the required 3x price-gap pool
rule was not met. The two saved Harbor runs both used OpenRouter's `:free` model.

## Model recommendation and evidence

| Tier | API provider / model | Published standard reference price per 1M tokens | Expected request charge |
|---|---|---:|---:|
| A (higher) | Google AI Studio, `gemini-4-hydrogen` | Input $1.50; output $7.50 | $0 on the Google Free tier |
| B (lower) | OpenRouter, `nvidia/nemotron-3-ultra-550b-a55b:free` | Input $0.25; output $2.00 (KT standard variant) | $0 for the `:free` variant |

Using those reference prices, A/B is **6.0x on input** and **3.75x on output**. The paid standard
rates are for the reference-cost estimate only; the live request must use Google's Free tier and
OpenRouter's `:free` model ID. Google documents a 1M context window and function calling for
Hydrogen; OpenRouter lists tool support and a 1M context window for Nemotron 3 Ultra. Free-tier
availability and account-specific limits still need confirmation in each dashboard.

Sources: [Google Hydrogen model and pricing](https://aistudio.google.com/docs/models/gemini-4-hydrogen),
[Google rate limits](https://aistudio.google.com/docs/rate-limits),
[OpenRouter Nemotron model](https://openrouter.ai/nvidia/nemotron-3-ultra-550b-a55b:free),
[OpenRouter free-model limits](https://openrouter.ai/docs/api_reference/limits).

## Request and routing flow

```mermaid
flowchart LR
  Pi[Pi coding agent] --> Intake[Pi extension: policy + task signals]
  Intake -->|routine / lower tier| B[OpenRouter Nemotron 3 Ultra :free]
  Intake -->|hard task / escalation| A[Google Gemini 4 Hydrogen]
  A --> Result[Response and tool execution]
  B --> Result
  Result --> Usage[Turn usage and cost receipt]
  Usage --> Trace[JSONL trace: call index, provider, model, key label, reason]
  A -. HTTP 413 / 429 / 503 .-> Failover[Cooldown and route next request to other provider]
  B -. HTTP 413 / 429 / 503 .-> Failover
  Failover --> A
  Failover --> B
```

The extension chooses the initial tier at `before_agent_start` and evaluates tool outcomes, errors,
context pressure, and cooldowns at `turn_end`. A `413` is logged as a failover signal and the same
payload is not retried on that model; the next request can use the other provider. `429`, `503`,
and `529` wait for `Retry-After` when available (capped at 30 seconds), otherwise use bounded
exponential delay, then place the model in cooldown and trigger next-request failover where
possible. The extension does **not** transparently retry a failed request or rotate API keys.
Google quotas are project-scoped, and OpenRouter documents that creating extra keys does not raise
its shared free-model limits.

During failover, the implementation can bypass the configured floor. A floor is therefore not an
absolute guarantee.

## Usage, cost, logging, and secrets

- Each provider request logs a monotonically increasing call index, model/provider, and an
  environment-variable label (`GEMINI_API_KEY` or `OPENROUTER_API_KEY`); each HTTP response records
  its status, attempt index, and response latency. Raw key values are never logged.
- Turn traces record input/output/cache token counts, provider-reported actual cost, reference
  spend, and the Config A counterfactual. The receipt's `actualCostUsd` field is plugin telemetry:
  if a configured free-tier model has no positive provider-reported cost, it is set to `$0`. It is
  not a provider billing record.
- `.env` is ignored by Git. Keep credentials local, do not paste them into chat, and do not include
  them in logs or deliverables.

## Verification status

The local Python adapter tests and mocked TypeScript routing tests pass. Two direct-Pi provider
smoke tests succeeded; they did not use RoutedPi or Harbor. Two Harbor Config B trials using direct
Pi both received reward `0.000`. No Config A, Routed, or Best-after-fix Harbor result is recorded.
`HELDOUT.md` is absent, so task membership is unverified. No pass-rate comparison or cost saving is
established. See [RESULTS.md](RESULTS.md), [FAILURES.md](FAILURES.md), and [KNOWN_GAPS.md](KNOWN_GAPS.md).
