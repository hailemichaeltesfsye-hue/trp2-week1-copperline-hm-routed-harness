# Failures, Root Causes & Calibration Scoring

## 1. Harbor Held-Out Trials & Failure Diagnosis

| Job | Task (`HELDOUT.md`) | Config / Agent | Result | Verified Root Cause |
|---|---|---|---|---|
| `jobs/2026-12-12__11-24-24` | `nesquena__hermes-webui-330_interface` | Config B (`pi`, `:free`) | Reward `0.000`; `0` exceptions | Ran without exception (`3.36M` input tokens), but patch did not pass verifier tests; cause within trajectory not isolated. |
| `jobs/2026-12-12__12-25-24` | `pyinfra-dev__pyinfra-1679_interface` | Config B (`pi`, `:free`) | Reward `0.000`; `0` exceptions | Ran without exception (Harbor recorded `0` token counters), failed verifier. |
| `jobs/2026-12-12__16-57-20` | `olofk__fusesoc-776_interface` | Config B (`pi`, `:free`) | Reward `0.000`; `0` exceptions | Ran without exception (`10m 12s`), failed verifier. |
| `jobs/2026-12-12__16-36-40` | `sigma67__ytmusicapi-909_interface` | Config A (`pi`, `gemini-4-hydrogen`) | Reward `0.000`; `NonZeroAgentExitCodeError` | `agent/pi.txt` printed `No API key found for google.` because Harbor LiteLLM failed to resolve `google/gemini-4-hydrogen` (`provider: null`), omitting `GEMINI_API_KEY` from `access.env`. Verifier ran unpatched repo (`3` collection/import errors). |
| `jobs/2026-12-12__17-09-09` | `pyinfra-dev__pyinfra-1679_interface` | `RoutedPi` (`google/gemini-4-hydrogen`) | Reward `0.000`; `NonZeroAgentExitCodeError` | Extension loaded and emitted `[ROUTED_PI_RECEIPT]` (`engine: "heuristic", turns: 0`), then Pi exited `1` with `No API key found for google.` because `harbor/agents/installed/pi.py:489` sets `env = dict(access.env)` directly in `exec_as_agent(...)`, ignoring `self._extra_env`. Verifier ran unpatched repo (`10 passed, 3 failed`). |
| `jobs/2026-12-12__16-13-50` | `copier-org__copier-2646` | Config A (`pi`, `gemini-4-hydrogen`) | `AgentSetupTimeoutError` (`20m 53s`) | `agent_setup` timed out at Harbor's `360.0s` default while installing Node + Pi (`pi.py:273`) after a `14m` container environment start. |
| `jobs/2026-12-12__15-30-05` | `pyinfra-dev__pyinfra-1679_interface` | Config A (`pi`, `gemini-4-hydrogen`) | `CancelledError` | Manually cancelled while container environment startup stalled. |
| `jobs/2026-12-12__11-04-47` | `nesquena__hermes-webui-330_interface` | Config B (`pi`, `:free`) | `RuntimeError` | Docker image-layer download/build `unexpected EOF` prior to agent execution. |
| `jobs/2026-12-07__22-45-59` | `BerriAI__litellm-14715` (`oracle`) | Pre-heldout `oracle` | `RuntimeError` | Pre-evaluation container setup error. |

### Post-Diagnosis Fix Applied (For Future "Best, After Fix" Rerun)
- **Root cause in `adapter/routed_pi.py`:** `RoutedPi.run()` populated `self._extra_env` with `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `ROUTED_PI_TRACE_DIR`, `ROUTED_PI_POLICY_PATH`, and `ROUTED_PI_ENGINE`, which Harbor `0.28.0`'s `Pi.run()` ignored when constructing `env = dict(access.env)`.
- **Fix implemented:** Overrode `RoutedPi.exec_as_agent(...)` in [adapter/routed_pi.py](adapter/routed_pi.py) to merge `self._extra_env` into `kwargs["env"]`, verified via `test_exec_as_agent_forwards_extra_env` in [tests/test_routed_pi.py](tests/test_routed_pi.py). Re-running with `--agent-setup-timeout-multiplier 3` addresses the `360s` setup timeout.

## 2. UTF-16LE Parsing Finding (`runs/probe-switch-pi.jsonl`)
- PowerShell saved `runs/probe-switch-pi.jsonl` (`52,258` bytes) with a `0xFF 0xFE` UTF-16LE BOM, causing UTF-8 readers to yield `0` events. Fixed via BOM-aware decoding in `scripts/compute_metrics.ts` and `server.ts` (`79` events, `4` `message_end` entries recovered).

## 3. Prediction Scoring & Brier Calibration (`scripts/score_predictions.ts`)

Frozen probabilities in [PREDICTIONS.md](PREDICTIONS.md) (`P1`–`P7`) scored deterministically (`node --experimental-strip-types scripts/score_predictions.ts`):
- **Resolved Predictions:** `1 / 7` (`P7`)
- **Pending Predictions:** `6 / 7` (`P1`–`P6`)
- **Brier Score (Resolved):** **`0.0361`** (`(0.81 - 1.0)^2`)

| ID | Frozen Forecast (`p`) | Outcome (`0`/`1`/Pending) | Brier Contrib. | Evidence & Scoring Basis |
|---|---:|---:|---:|---|
| **P1** | `0.86` | Pending | — | `1/1` clean cross-provider switch in `traces/probe-switch.jsonl`; awaits `20`-task Harbor multi-turn run (`17-09-09` failed pre-call on missing API key). |
| **P2** | `0.82` | Pending | — | Unit tests verify warm-cache veto & TTL/compaction cold switching, but live traces only reached `4,199` tokens (`0` cached tokens). |
| **P3** | `0.88` | Pending | — | Local traces show mixed telemetry (`-77.2%` on heuristic read session vs `+357.9%` on floor-locked premium session); Config A / `RoutedPi` Harbor runs hit missing Google key pre-turn (`turns: 0`). |
| **P4** | `0.78` | Pending | — | `0` HTTP 429s in local traces and `0` exceptions in `3` Harbor Config B trials (`10` jobs total); multi-turn Google burst `>= 12 RPM` pending. |
| **P5** | `0.74` | Pending | — | Config B is `0/3` (`0.000`); Config A (`sigma67`) & `RoutedPi` (`pyinfra`) both aborted at turn 0 (`No API key found for google.`), invalidating parity comparison until rerun. |
| **P6** | `0.84` | Pending | — | Sim Hours held-out scenario draw has not been executed/scored locally. |
| **P7** | `0.81` | **`1` (Resolved)** | `0.0361` | In `traces/01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl`, `small-llm` fell back to deterministic heuristic on `5/5` routing decision events (`100%`) while deterministic policy guards maintained `0` floor violations. |
