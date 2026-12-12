# Known Gaps & Limitations

## 1. Held-Out Benchmark Execution Coverage

- **Matrix Incomplete Due to Harbor Auth & Docker Constraints:** Out of the 5 tasks in [HELDOUT.md](HELDOUT.md):
  - **Config B (`openrouter/...:free`):** `3 / 5` executed (`nesquena`, `pyinfra`, `olofk` — all `0.000` reward, `0` exceptions); `copier` and `sigma67` skipped on `Docker daemon is not running`.
  - **Config A (`google/gemini-4-hydrogen`):** `sigma67` exited `1` pre-turn with `No API key found for google.` (Harbor LiteLLM could not map `google/gemini-4-hydrogen` to `GEMINI_API_KEY`); `copier` hit `AgentSetupTimeoutError` (`360s`); `pyinfra` was cancelled; `nesquena` & `olofk` skipped.
  - **`RoutedPi` (`adapter.routed_pi:RoutedPi`):** `pyinfra` (`jobs/2026-12-12__17-09-09`) loaded the extension (`[ROUTED_PI_RECEIPT]` logged cleanly) then exited `1` pre-turn with `No API key found for google.` because `harbor/agents/installed/pi.py` ignored `self._extra_env`. `adapter/routed_pi.py` now overrides `exec_as_agent` to forward `.env` keys, but a **"Best, after fix"** Harbor rerun has not been executed yet.
- **Statistical Power Limit (`MDE`):** At `n = 5` tasks (`alpha = 0.05` two-sided, `power = 0.80`, `p0 = 0.50`), the minimum detectable pass-rate difference is **`+/- 88.5 pp`** (`44.3 pp` at `n = 20`).
- **No Paired Confidence Interval Yet:** `scripts/compute_metrics.ts` reports `pairedComparisonVsConfigA: null` until valid multi-turn Config A and `RoutedPi` Harbor runs complete on the same tasks.
- **Sim Hours Unscored:** Scenarios in `interim/world/scenarios/` have not been executed or scored; `P6` remains Pending.

## 2. Cache-Cost Estimator & Cost Accounting Limitations

- **Unknown Remaining Horizon:** `estimateSwitchCost` relies on a fixed `minRemainingTurns` parameter (`2` in baseline `routing-policy.yaml`). Actual remaining turns may be shorter or longer.
- **Approximated Cached Prefix Share:** When an initial turn omits `cacheRead`, `estimateSwitchCost` approximates the warm share via `defaultCachedShare` (`0.70`); post-call `cacheDrift` logs the error after execution.
- **Reference List Rates vs `$0` Free Tier:** Both `google/gemini-4-hydrogen` (Free tier `5 RPM` / `20 RPD`) and `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` bill `$0` at the account level, so cost comparisons use normalized reference rates (`ESTIMATE`).
- **Recorded Traces Lack Deep Warm Prefixes:** All 3 local JSONL routing traces had `cacheRead = 0` (`<= 4,199` tokens). Warm-cache vetoes and post-compaction cold switches are verified in `tests/test_routing_plugin.ts`, not yet in live deep-context Harbor runs.

## 3. Environment & Test Coverage Notes

- **`exec_as_agent` Fix Added Post-Run:** The `RoutedPi.exec_as_agent` env-forwarding fix has unit coverage via mocked `Pi.exec_as_agent` in `tests/test_routed_pi.py` and awaits live Windows Harbor container verification (`--agent-setup-timeout-multiplier 3` for slow setups).
