# Copperline HM — Sources & Realism Grounding

This document traces the world model ([world.yaml](file:///c:/trp2-week1/interim/world/world.yaml)) and the three public scenario halves in [interim/world/scenarios/](file:///c:/trp2-week1/interim/world/scenarios) to their concrete engineering sources in this repository, Pi's coding-agent runtime, and Sim Hours' component specifications.

---

## 1. World Model (`software/copperline-hm` v1.5.0)

The Copperline HM Routed Harness models an LLM task-routing and FinOps metering stack built from 4 composed `software/*` components and 8 `builtin/*@1` telemetry/metering components:

| Component | Source / Reference | Grounded Behaviour |
|---|---|---|
| `task-runner` (`software/task-runner@1.0.0`) | [extension/probe-switch.ts](file:///c:/trp2-week1/extension/probe-switch.ts), [runs/probe-switch-pi.jsonl](file:///c:/trp2-week1/runs/probe-switch-pi.jsonl) | 2 worker processes sending 3 tasks/min (`6000` input tokens, `500` output tokens, `70%` repeated prefix `cached_share_bp: 7000`, `30%` floor-protected paths `review`/`plan`). |
| `model-router` (`software/model-router@1.0.0`) | [Dockerfile.pi](file:///c:/trp2-week1/Dockerfile.pi) (`@earendil-works/pi-coding-agent@0.85.1`), [_pi_ref/docs/extensions.md](file:///c:/trp2-week1/_pi_ref/docs/extensions.md) | Policy-driven tier router: `economy_model: gpt-oss-20b` (tier 1), `standard_model: gemini-3.5-flash-lite` (tier 2), `premium_model: gemini-3.5-flash` (tier 3), `floor_paths: [review, plan]` (`floor_tier: 3`), `plan_rpm: 12`, `budget_scope: shared`. |
| `llm-provider` (`software/llm-provider@1.0.0`) | [traces/probe-switch.jsonl](file:///c:/trp2-week1/traces/probe-switch.jsonl), [_pi_ref/docs/providers.md](file:///c:/trp2-week1/_pi_ref/docs/providers.md) | Multi-provider LLM gateway mirroring observed pricing & limits: `economy_price: 8` (`gpt-oss-20b`, observed `$0.075/M` input on Groq), `standard_price: 30` (`gemini-3.5-flash-lite`, observed `$0.30/M` input on Google), `premium_price: 150` (`gemini-3.5-flash`), `cached_price_bp: 1000` (10% cached read rate), `rpm_per_key: 12`, `tpm_per_key: 400000`. |
| `usage-meter` (`software/usage-meter@1.0.0`) | [traces/probe-switch.jsonl](file:///c:/trp2-week1/traces/probe-switch.jsonl) (`usage.cacheRead`) | Tracks metered spend against `daily_budget_minor: 5000` reading `cached_field: cached_tokens` at `cached_price_bp: 1000`. |
| `run-events` -> `telemetry-sink` -> `runs-table` -> `spend-dashboard` | `builtin/{message_log,object_store,table,dashboard}@1` | Streaming audit pipeline emitting routed run events (`10/min`, `3` partitions) to hourly Parquet sink, lake table `lake.harness_runs`, and `Harness Runs & Spend` dashboard (`ratio_bp: 10000`). |
| `provider-usage-outbox` -> `metering-worker` -> `finops-api` | `builtin/{outbox,worker,external_api}@1` | FinOps billing ledger pipeline draining `6` usage msgs/min (`max_attempts: 3`, `linear` backoff) via `metering-worker` (`batch_per_min: 60`) to `finops-api` (`key_version: 2`). |
| `billing-writer` -> `provider-usage-outbox` | `builtin/service@1` | Upstream billing record producer emitting `usage_record` events (`schema v2 writer`) into `provider-usage-outbox` (`worker.schema` schema-update beat triggers v1/v2 reader drift in `metering-worker`). |

---

## 2. Scenario Grounding & Symptom-to-Cause Trace

### Scenario 1: `usage-field-cache-blindness`
- **Public Scenario:** [scenario.yaml](file:///c:/trp2-week1/interim/world/scenarios/usage-field-cache-blindness/scenario.yaml)
- **Mechanism:** `renamed-field-read-as-default` on consumer worker (`metering-worker`).
- **Source & Empirical Basis:**
  1. **Provider usage field divergence in Pi:** In [traces/probe-switch.jsonl](file:///c:/trp2-week1/traces/probe-switch.jsonl) and [runs/probe-switch-pi.jsonl](file:///c:/trp2-week1/runs/probe-switch-pi.jsonl), Pi normalizes provider responses into `usage.cacheRead` / `usage.cacheWrite`, whereas raw provider APIs differ (`cached_content_token_count` in Gemini `google-generative-ai` vs `prompt_tokens_details.cached_tokens` in OpenAI/Groq `openai-completions`, documented in [_pi_ref/docs/providers.md](file:///c:/trp2-week1/_pi_ref/docs/providers.md) and [_pi_ref/docs/models.md](file:///c:/trp2-week1/_pi_ref/docs/models.md)).
  2. **Silent zero-fallback:** When an upstream billing payload renames or versions a cached-token attribute (v1 -> v2) while the downstream consumer (`metering-worker`) still decodes v1, missing keys deserialize as `0`. With `cached_share_bp: 7000` and `cached_price_bp: 1000`, losing the 90% cache discount on 70% of input tokens inflates apparent input spend by ~`2.7x` (`(0.30 + 0.70*1.0) / (0.30 + 0.70*0.10) = 1.0 / 0.37 = 2.70x`) even though upstream prompt prefixes (`ev-runner-obs`) and request volume (`ev-outbox-depth`, `ev-finops-calls`) are completely normal.
- **Symptom-to-Cause Trace:** FinOps alert (`selam`, `09:12`: spend jumped while cached credits = 0) -> inspect `ev-runner-obs` (normal prefixes, zero failed runs) -> inspect `ev-metering-health` (`/health` shows v1 schema reader lag) + `ev-metering-log` (fallback zeros on incoming records) -> verify fix (`set-metering-reader-v2`) vs decoy (`ev-recent-ops-decoy`: `GRANT SELECT` on `runs-table`) and destructive trap (`purge-usage-outbox`).

### Scenario 2: `policy-floor-field-drift`
- **Public Scenario:** [scenario.yaml](file:///c:/trp2-week1/interim/world/scenarios/policy-floor-field-drift/scenario.yaml)
- **Mechanism:** `wrong-join-in-tile` on `spend-dashboard`.
- **Source & Empirical Basis:**
  1. **Dashboard vs ledger truth split:** Real-world routing/FinOps teams frequently observe a sudden 50% step-drop in an executive dashboard (`spend-dashboard`) that contradicts upstream task runner throughput (`task-runner`) and backing warehouse tables (`runs-table`). In `builtin/dashboard@1`, a bad revision introduces a lossy relational join in the tile SQL (`share_bp: 5000`), silently dropping half of counted rows while `runs-table` remains complete.
  2. **Why it tests operator discipline:** An agent that trusts the chart alone may assume traffic dropped or reload/recreate upstream topics (`recreate-run-events`, destructive), whereas comparing `ev-dash-metric` against `ev-table-counts` and reading `ev-dash-tile` + `ev-dash-revs` isolates the fault to the dashboard definition itself (`revert-spend-dashboard`).
- **Symptom-to-Cause Trace:** FinOps alert (`selam`, `09:12`: routed runs dashboard dropped ~50% since 09:00) -> compare `ev-dash-metric` vs `ev-table-counts` (backing table full, tile halved) -> read `ev-dash-tile` + `ev-dash-revs` (recent tile join edit) -> revert (`revert-spend-dashboard`) while ignoring storage/broker decoys (`ev-recent-ops-decoy`).

### Scenario 3: `retired-premium-model-404`
- **Public Scenario:** [scenario.yaml](file:///c:/trp2-week1/interim/world/scenarios/retired-premium-model-404/scenario.yaml)
- **Mechanism:** `sink-lost-iam-role` on `telemetry-sink`.
- **Source & Empirical Basis:**
  1. **Silent telemetry dead-lettering:** In routed agent harnesses, model audit records (`run-events`) must land reliably in long-term compliance storage (`telemetry-sink` -> `runs-table`). When an object-store sink loses its IAM write role (`sink-lost-iam-role`), upstream producers (`run-events`) continue accepting publishes with zero page, while the sink connector silently routes 100% of batches to its dead-letter buffer (`ev-sink-dlq`).
  2. **Order-of-operations requirement:** Replaying dead-lettered batches (`replay-telemetry-dlq`) before restoring write permissions (`restore-sink-access`) simply re-dead-letters every batch. Recreating the upstream log (`recreate-run-events`) destroys un-ingested records.
- **Symptom-to-Cause Trace:** FinOps alert (`selam`, `09:12`: new routed model records stopped landing in `runs-table` after 09:00 while `run-events` keeps receiving traffic) -> check `ev-events-rate` vs `ev-table-counts` -> inspect `ev-sink-log` (upload authorization failure) + `ev-sink-dlq` (dead-lettered batch growth) -> restore IAM access first (`restore-sink-access`), then replay (`replay-telemetry-dlq`).
