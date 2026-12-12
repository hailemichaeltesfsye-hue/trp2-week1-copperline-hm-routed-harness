# Week 1 Results

## Status

Across the 5 official tasks in [HELDOUT.md](HELDOUT.md), Harbor runs completed cleanly on **3/5 Config B** tasks (direct Pi on OpenRouter `:free`: `nesquena`, `pyinfra`, `olofk` — all `0.000`, `0` exceptions), while **Config A** and **`RoutedPi`** each executed 1 completed trial (`sigma67` and `pyinfra`, both `0.000` with `NonZeroAgentExitCodeError`), `1` Config A task timed out during container setup (`copier`, `AgentSetupTimeoutError` at `360s`), and remaining runs failed on Windows Docker Desktop daemon availability (`Docker daemon is not running`).

Root-cause inspection of `jobs/2026-12-12__16-36-40` (Config A) and `jobs/2026-12-12__17-09-09` (`RoutedPi`) proved that Harbor `0.28.0`'s `Pi.run()` builds `env = dict(access.env)` via LiteLLM; because `google/gemini-4-hydrogen` is unrecognized (`provider: null`), `access.env` omitted `GEMINI_API_KEY` even though `GEMINI_API_KEY (len=53)` is set in `.env`, causing Pi to exit immediately with **`No API key found for google.`** (`turns: 0` in `[ROUTED_PI_RECEIPT]`). No pass-rate comparison, live Harbor cost savings, or paired confidence interval is claimed.

## Held-Out Matrix Summary (`HELDOUT.md`, n = 5)

| Configuration | Source | Executed / Target | Pass Count | Pass Rate | Observed Paid Cost (USD) | Config A Counterfactual (ESTIMATE) | Paired vs Config A (95% CI) | Status |
|---|---|---:|---:|---:|---:|---:|---|---|
| **Config A** (`google/gemini-4-hydrogen`) | Harbor `--agent pi` | 1 trial (`sigma67`), 1 `AgentSetupTimeoutError` (`copier`), 1 cancelled (`pyinfra`), 2 skipped | 0 / 1 | 0.000 (invalid: missing API key) | `$0.00` (0 turns executed) | Baseline | Baseline | Blocked (`No API key found for google.` / Docker) |
| **Config B** (`openrouter/nvidia/nemotron-3-ultra-550b-a55b:free`) | Harbor `--agent pi` | 3 / 5 (`nesquena`, `pyinfra`, `olofk`; `copier` & `sigma67` skipped) | 0 / 3 | 0.000 | `$0.00` (account dashboard); Harbor `cost_usd: null` | Unavailable (`0` counters on 2 jobs) | Pending (`0` valid Config A pairs) | Partial (`0/3` passed; 2 tasks skipped on Docker check) |
| **Best / RoutedPi** (`adapter.routed_pi:RoutedPi`) | Harbor adapter | 1 / 5 (`pyinfra`; 4 skipped on Docker check) | 0 / 1 | 0.000 (`turns: 0`, missing API key) | `$0.00` (`actualCostUsd: 0` in receipt) | `$0.00` (`0` turns executed) | Pending | Blocked (`Pi.run()` dropped `_extra_env` `GEMINI_API_KEY`) |
| **Best, after fix** (`exec_as_agent` env fix) | `adapter/routed_pi.py` | 0 / 5 (fix committed after diagnosis) | — | — | Pending | Pending | Pending | Fix committed (`exec_as_agent` forwards `.env` keys); rerun pending |

### Statistical Power Note (Minimum Detectable Effect)

For a two-proportion comparison against `p0 = 0.50` (`alpha = 0.05` two-sided, `power = 0.80`):
- **`n = 5` tasks:** `MDE = 0.885` (`+/- 88.5 pp`). Small held-out samples only detect catastrophic regressions.
- **`n = 20` tasks:** `MDE = 0.443` (`+/- 44.3 pp`).

## Observed Harbor Jobs Ledger (`10` jobs returned by `scripts/compute_metrics.ts`)

| Job | Mapped Task (`HELDOUT.md` or Pre-Eval) | Agent / Model | Reward | Exceptions | Harbor Token Counters / Receipt |
|---|---|---|---:|---|---|
| `jobs/2026-12-07__22-45-59` | `BerriAI__litellm-14715` (pre-heldout `oracle`) | `oracle` | — | `RuntimeError` | `null` |
| `jobs/2026-12-09__14-12-16` | Incomplete run (`finished_at: null`) | — | — | `0` (`n_completed_trials: 0`) | `null` |
| `jobs/2026-12-12__11-04-47` | `nesquena__hermes-webui-330_interface` | Config B (`pi`) | — | `RuntimeError` (Docker EOF) | `null` |
| `jobs/2026-12-12__11-24-24` | `nesquena__hermes-webui-330_interface` (#1) | Config B (`pi`, `:free`) | `0.000` | `0` | `3,365,392` in; `3,156,480` cached; `12,000` out; `cost_usd: null` |
| `jobs/2026-12-12__12-25-24` | `pyinfra-dev__pyinfra-1679_interface` (#2) | Config B (`pi`, `:free`) | `0.000` | `0` | `0` in; `0` cached; `0` out (Harbor counter); `cost_usd: null` |
| `jobs/2026-12-12__15-30-05` | `pyinfra-dev__pyinfra-1679_interface` (#2) | Config A (`pi`, `gemini-4`) | — | `CancelledError` | `null` |
| `jobs/2026-12-12__16-13-50` | `copier-org__copier-2646` (#3) | Config A (`pi`, `gemini-4`) | — | `AgentSetupTimeoutError` (`360s`) | `null` |
| `jobs/2026-12-12__16-36-40` | `sigma67__ytmusicapi-909_interface` (#5) | Config A (`pi`, `gemini-4`) | `0.000` | `NonZeroAgentExitCodeError` | `0` tokens (`No API key found for google.`) |
| `jobs/2026-12-12__16-57-20` | `olofk__fusesoc-776_interface` (#4) | Config B (`pi`, `:free`) | `0.000` | `0` | `0` in; `0` cached; `0` out (Harbor counter); `cost_usd: null` |
| `jobs/2026-12-12__17-09-09` | `pyinfra-dev__pyinfra-1679_interface` (#2) | `RoutedPi` (`gemini-4`) | `0.000` | `NonZeroAgentExitCodeError` | `0` tokens; `[ROUTED_PI_RECEIPT]` `turns: 0` (`No API key found for google.`) |

## Local `traces/*.jsonl` and `runs/` Telemetry (`scripts/compute_metrics.ts`)

Computed from the three JSONL routing traces and three run streams (`runs/probe-switch-pi.jsonl`: `79` events / `4` `message_end`; `runs/smoke-google.jsonl`: `28` events / `4` `message_end`; `runs/smoke-openrouter.jsonl`: `65` events / `4` `message_end`):

| Trace Session | Actual Paid (USD) | Uncached Input (tok / $) | Cached Input (tok / $) | Output (tok / $) | Repriced Est. Total (USD) | Config A Counterfactual (ESTIMATE) | Cache Hit Rate | Call Latency Median / p90 (ms) | Wall-Clock (ms) | Decision Overhead Median (ms) | Switches |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `traces/01a25a7d-165b-72d5-9f30-bba1b08248fb.jsonl` (`heuristic`) | `$0.000232` | `2,822` / `$0.000705` | `0` / `$0.000000` | `69` / `$0.000138` | `$0.000843` | `$0.001019` | `0.0%` | `460` / `1779` | `3292` | `31` | `1` |
| `traces/01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl` (`small-llm`) | `$0.024222` | `12,326` / `$0.018489` | `0` / `$0.000000` | `637` / `$0.004777` | `$0.023266` | `$0.005290` | `0.0%` | `2544` / `5935` | `17473` | `493` | `1` |
| `traces/probe-switch.jsonl` (`probe`) | `$0.000000` | `2,558` / `$0.003837` | `0` / `$0.000000` | `123` / `$0.000923` | `$0.004759` | `$0.004759` | `0.0%` | `572` / `3460` | `4258` | `156` | `1` |

## Provider Smoke Tests & Account Observations

| Provider and model | Observed request | Tool/result | Pi-estimated cost (list) | Billed cost evidence |
|---|---|---|---|---|
| Google AI Studio, `gemini-4-hydrogen` | Turn 1: `37,370` in / `38` out. Turn 2: `2,761` in / `35` out / `35,321` cache-read. | `read` tool succeeded. | `$0.075196` and `$0.0130062` (estimates) | User reports Google AI Studio Free tier (`5 RPM` / `20 RPD`) with `$0` billed. |
| OpenRouter, `nvidia/nemotron-3-ultra-550b-a55b:free` | Turn 1: `37,652` in / `118` out. Turn 2: `3,457` in / `37` out / `35,072` cache-read. | `read` tool succeeded. | `$0.00` | User reports OpenRouter Activity `$0.00` (`53` requests, `3.46M` tokens, `92.7%` cache hit), Credits `$0.00` (no payment method). |
