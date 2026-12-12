# Week 1 Results

## Status

Two Harbor Config B trials (`nvidia/nemotron-3-ultra-550b-a55b:free` via direct Pi `--agent pi`) ran before the held-out manifest was committed; both scored `0.000` with `cost_usd: null`. Matching against [HELDOUT.md](HELDOUT.md) confirms both trials belong to the 5-task held-out manifest (`nesquena__hermes-webui-330_interface` and `pyinfra-dev__pyinfra-1679_interface`), leaving Config B tasks 3–5, all 5 Config A trials, and all 5 Best / `RoutedPi` trials **Pending**.

No pass-rate comparison, live Harbor cost reduction, or paired confidence interval is claimed yet. All figures below are computed deterministically from artifacts on disk via `node --experimental-strip-types scripts/compute_metrics.ts` (never fabricated).

## Held-Out Matrix Summary (`HELDOUT.md`, n = 5)

| Configuration | Source | Completed / Target | Pass Count | Pass Rate | Observed Paid Cost (USD) | Config A Counterfactual (ESTIMATE) | Paired vs Config A (95% CI) | Status |
|---|---|---:|---:|---:|---:|---:|---|---|
| **Config A** (`google/gemini-4-hydrogen`) | Harbor `--agent pi` | 0 / 5 | — | — | Pending | Pending | Baseline | Pending |
| **Config B** (`openrouter/nvidia/nemotron-3-ultra-550b-a55b:free`) | Harbor `--agent pi` | 2 / 5 | 0 / 2 | 0.000 | `$0.00` (account dashboard); Harbor `cost_usd: null` | Pending (2 Harbor summaries missing per-turn split) | Pending | Partial (`0/2` observed; tasks 3–5 pending) |
| **Best / RoutedPi** (`adapter.routed_pi:RoutedPi`) | Harbor adapter | 0 / 5 | — | — | Pending | Pending | Pending | Pending |
| **Best, after fix** | Harbor rerun (separate row) | 0 / 5 | — | — | Pending | Pending | Pending | Pending |

### Statistical Power Note (Minimum Detectable Effect)

For a two-proportion comparison against `p0 = 0.50` (`alpha = 0.05` two-sided, `power = 0.80`):
- **`n = 5` tasks:** `MDE = 0.885` (`+/- 88.5 pp`). Small held-out samples can only detect catastrophic regressions, not subtle quality deltas.
- **`n = 20` tasks:** `MDE = 0.443` (`+/- 44.3 pp`).

## Observed Harbor Trials (Partial Config B)

The saved Harbor job configurations identify both trials as direct Pi (`--agent pi`) using OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` (not the `RoutedPi` adapter):

| Job | Task ID in Result | Mapped `HELDOUT.md` Task | Reward | Harbor Token Counters | Harbor `cost_usd` | Exceptions |
|---|---|---|---:|---|---:|---:|
| `jobs/2026-12-12__11-24-24` | `nesquena__hermes-webui-330_inter__tLMgBaL` | `nesquena__hermes-webui-330_interface` | `0.000` | `3,365,392` input; `3,156,480` cached; `12,000` output | `null` | 0 |
| `jobs/2026-12-12__12-25-24` | `pyinfra-dev__pyinfra-1679_interf__e358VH4` | `pyinfra-dev__pyinfra-1679_interface` | `0.000` | `0` input; `0` cached; `0` output (as stored by Harbor) | `null` | 0 |

Harbor stored zero input/cached/output counters on `jobs/2026-12-12__12-25-24` and `cost_usd: null` on both jobs; those zeros are Harbor counter artifacts, not proof of zero provider usage.

## Local `traces/*.jsonl` and `runs/` Telemetry (`scripts/compute_metrics.ts`)

Computed directly from the three JSONL routing traces on disk and `runs/probe-switch-pi.jsonl` (UTF-16LE decoded: `79` events, `4` `message_end` entries):

| Trace Session | Actual Paid (USD) | Uncached Input (tok / $) | Cached Input (tok / $) | Output (tok / $) | Repriced Est. Total (USD) | Config A Counterfactual (ESTIMATE) | Cache Hit Rate | Call Latency Median / p90 (ms) | Wall-Clock (ms) | Decision Overhead Median (ms) | Switches |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `traces/01a25a7d-165b-72d5-9f30-bba1b08248fb.jsonl` (`heuristic`) | `$0.000232` | `2,822` / `$0.000705` | `0` / `$0.000000` | `69` / `$0.000138` | `$0.000843` | `$0.001019` | `0.0%` | `460` / `1779` | `3292` | `31` | `1` |
| `traces/01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl` (`small-llm`) | `$0.024222` | `12,326` / `$0.018489` | `0` / `$0.000000` | `637` / `$0.004777` | `$0.023266` | `$0.005290` | `0.0%` | `2544` / `5935` | `17473` | `493` | `1` |
| `traces/probe-switch.jsonl` (`probe`) | `$0.000000` | `2,558` / `$0.003837` | `0` / `$0.000000` | `123` / `$0.000923` | `$0.004759` | `$0.004759` | `0.0%` | `572` / `3460` | `4258` | `156` | `1` |

*Notes:*
1. On `01a25a7d-165b-72d5-9f30-bba1b08248fb.jsonl` (unlocked read task routed to `economy`), telemetry paid USD was `$0.000232` vs `$0.001019` Config A counterfactual (`ESTIMATE`, `-77.2%` reference spend).
2. On `01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl` (floor-locked `"premium"` session where `gemini-2.5-pro` pricing applied at execution time), actual/repriced spend exceeded the Config A `gemini-4-hydrogen` reference (`$0.024222` vs `$0.005290` ESTIMATE), demonstrating why `floorLock` must be paired with tier-matched pricing in `routing-policy.yaml`.

## Provider Smoke Tests & Account Observations

These were direct Pi CLI checks before Harbor evaluation:

| Provider and model | Observed request | Tool/result | Pi-estimated cost (list) | Billed cost evidence |
|---|---|---|---|---|
| Google AI Studio, `gemini-4-hydrogen` | Turn 1: `37,370` in / `38` out. Turn 2: `2,761` in / `35` out / `35,321` cache-read. | `read` tool succeeded. | `$0.075196` and `$0.0130062` (estimates) | User reports Google AI Studio Free tier with `$0` billed. |
| OpenRouter, `nvidia/nemotron-3-ultra-550b-a55b:free` | Turn 1: `37,652` in / `118` out. Turn 2: `3,457` in / `37` out / `35,072` cache-read. | `read` tool succeeded. | `$0.00` | User reports OpenRouter Activity `$0.00`, Credits `$0.00` (no payment method). |

OpenRouter aggregate account snapshot (account-wide, not per-run attribution): `$0.00` spend, `53` requests, `3.46M` tokens, `92.7%` cache-hit rate. Google Free tier quota shown on user dashboard: `5 RPM` / `20 RPD`.
