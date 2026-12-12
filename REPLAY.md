# Policy Replay Analysis

**Replay Script:** `scripts/replay_policy.ts`  
**Traces Replayed:** `traces/01a25a7d-165b-72d5-9f30-bba1b08248fb.jsonl`, `traces/01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl`, `traces/probe-switch.jsonl`

## 1. Policy Parameter Change Under Test

Compare baseline `routing-policy.yaml` (`minRemainingTurns: 2`, `safetyMarginUsd: $0.000020`, `budgets.latencyTargetMs: 8000`) against a candidate tuning:
- `cacheEstimator.minRemainingTurns`: `2 -> 4` (amortizes cold-prefix re-ingestion over a longer remaining horizon)
- `cacheEstimator.safetyMarginUsd`: `$0.000020 -> $0.000005`
- `budgets.latencyTargetMs`: `8000 ms -> 3000 ms`
- Strict floor-lock enforcement preserved on both normal and failover transitions

## 2. Pre-Replay Quantitative Prediction

Before running `scripts/replay_policy.ts`:
1. **`traces/probe-switch.jsonl`**: Turn 0 observed latency is `3,460 ms` (`> 3,000 ms` candidate `latencyTargetMs`) with `floorLock: null`. Under baseline (`8,000 ms`), the replay will hold `standard` (`$0.004759` reference spend). Under the candidate policy (`3,000 ms`), Turn 0 will trigger `1` latency step-down to `economy`, cutting replayed reference spend by **~40%** (`$0.004759 -> ~$0.00285`).
2. **`traces/01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl`**: Turn 2 latency (`5,935 ms > 3,000 ms`) will trigger `1` latency adjustment, **but** because `floorLock = "premium"`, the policy gate will block any tier downgrade and keep replayed reference spend unchanged at `$0.023266` (`0` floor violations).
3. **`traces/01a25a7d-165b-72d5-9f30-bba1b08248fb.jsonl`**: Max turn latency is `1,779 ms` (`< 3,000 ms`) on `economy`, so candidate replay will produce identical switches (`1`) and reference spend (`$0.000844`).

## 3. Actual Replay Output (`node --experimental-strip-types scripts/replay_policy.ts`)

| Trace | Baseline Switches | Candidate Switches | Baseline Latency Adj. | Candidate Latency Adj. | Baseline Ref USD | Candidate Ref USD | Delta |
|---|---:|---:|---:|---:|---:|---:|---:|
| `traces/01a25a7d-165b-72d5-9f30-bba1b08248fb.jsonl` | 1 | 1 | 0 | 0 | `$0.000844` | `$0.000844` | `$0.000000` (0.0%) |
| `traces/01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl` | 1 | 1 | 0 | 1 | `$0.023266` | `$0.023266` | `$0.000000` (floor held at `premium`) |
| `traces/probe-switch.jsonl` | 0 | 1 | 0 | 1 | `$0.004759` | `$0.002854` | `-$0.001905` (`-40.0%`) |

## 4. Assessment

All three pre-replay quantitative predictions matched realized deterministic replay output:
- Tightening `budgets.latencyTargetMs` from `8000` to `3000` reduced `probe-switch.jsonl` reference cost by `40.0%` (`$0.004759 -> $0.002854`) without any floor breach.
- On the floor-locked session (`01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl`), the latency cap triggered an effort adjustment (`replayedLatencyAdjustments = 1`) while strict floor enforcement kept the session at `premium`.
- Because existing recorded traces have `cacheRead = 0` and `<= 4` turns, changing `minRemainingTurns` from `2` to `4` produced `0` additional cache vetoes on these short traces; multi-turn Harbor traces with deep prefixes are required to test the horizon change under warm caches.
