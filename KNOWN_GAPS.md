# Known Gaps & Limitations

## 1. Held-Out Benchmark Execution Coverage

- **`n = 5` Matrix Incomplete:** Out of the 5 tasks listed in [HELDOUT.md](HELDOUT.md), only tasks 1–2 under Config B (`openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` via `--agent pi`) have recorded Harbor summaries (both `0.000` reward, `cost_usd: null`). Config A (`google/gemini-4-hydrogen`), Config B tasks 3–5, `RoutedPi` (`adapter.routed_pi:RoutedPi`), and any separate "Best, after fix" rerun all remain **Pending**.
- **Statistical Power Limit (`MDE`):** At `n = 5` tasks (`alpha = 0.05` two-sided, `power = 0.80`, `p0 = 0.50`), the minimum detectable pass-rate difference is **`+/- 88.5 pp`** (`44.3 pp` at `n = 20`). Even completed `n = 5` runs cannot establish parity or non-inferiority with tight confidence.
- **No Paired Confidence Interval Yet:** `scripts/compute_metrics.ts` reports `pairedComparisonVsConfigA: null` until paired Config A and `RoutedPi` Harbor trials run on the same tasks.
- **Sim Hours Unscored:** Scenarios in `interim/world/scenarios/` have not been executed or scored; `P6` remains Pending.
- **Harbor Artifacts Excluded:** Raw `jobs/` folders are git-ignored; [RESULTS.md](RESULTS.md) and [FAILURES.md](FAILURES.md) summarize the two prior local Harbor files accurately without fabricating missing logs.

## 2. Cache-Cost Estimator & Cost Accounting Limitations

- **Unknown Remaining Horizon:** `estimateSwitchCost` relies on a fixed policy parameter (`cacheEstimator.minRemainingTurns = 2` in baseline `routing-policy.yaml`). In reality, a session might terminate in `1` turn (making cold-switch penalties worse) or continue for `10+` turns (making switching profitable sooner).
- **Approximated Cached Prefix Share:** When an initial turn has no provider-reported `cacheRead` counter, `estimateSwitchCost` falls back to `contextTokensEstimate * defaultCachedShare` (`0.70`), which can differ from actual prefix-matching boundaries (`cacheDrift` logs the delta post-call).
- **Reference List Rates vs `$0` Free Tier:** Both `google/gemini-4-hydrogen` (Free tier `5 RPM` / `20 RPD`) and `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` bill `$0` at the account level (`actualCostUsd`), so cost routing and `configACostUsd` (`ESTIMATE`) evaluate normalized list-rate equivalents (`$1.50/$7.50` vs `$0.25/$2.00` KT rates) rather than real invoices.
- **Recorded Live Traces Lack Warm Caches:** All 3 local traces on disk (`traces/*.jsonl`) recorded `cacheRead = 0` (`<= 4,199` tokens). Warm-cache veto behavior is verified directly in TypeScript `turn_end` unit tests (`tests/test_routing_plugin.ts`), not yet in long Harbor trajectories.

## 3. Environment & Integration Verification Gaps

- **Docker Host & Harbor Execution:** Containerized Pi routing relies on Windows Harbor + Docker Desktop Linux engine + `.env` API keys. `adapter/routed_pi.py` unit tests (`tests/test_routed_pi.py`) pass on Windows `.venv` per repo notes, and must be re-executed on the Windows Harbor host together with the `n = 5` held-out sweep.
- **Historical Harbor Zero-Reward Cause:** Neither `jobs/2026-12-12__11-24-24` nor `jobs/2026-12-12__12-25-24` provides per-turn `RoutedPi` traces (both used standard `--agent pi`), so the exact cause of their `0.000` reward remains undetermined.
