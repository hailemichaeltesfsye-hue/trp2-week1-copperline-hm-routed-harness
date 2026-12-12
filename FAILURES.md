# Failures, Calibration & Forecast Scoring

## 1. Harbor Zero-Reward Trials

| Job | Harbor Task ID | Mapped `HELDOUT.md` Task | Configuration | Result | Cause |
|---|---|---|---|---|---|
| `jobs/2026-12-12__11-24-24` | `nesquena__hermes-webui-330_inter__tLMgBaL` | `nesquena__hermes-webui-330_interface` | Config B (Direct Pi, OpenRouter `:free`) | Reward `0.000`; 0 exceptions | Cause not determined (no `RoutedPi` trace; trajectory failure mode not isolated from reward alone) |
| `jobs/2026-12-12__12-25-24` | `pyinfra-dev__pyinfra-1679_interf__e358VH4` | `pyinfra-dev__pyinfra-1679_interface` | Config B (Direct Pi, OpenRouter `:free`) | Reward `0.000`; 0 exceptions | Cause not determined (Harbor counters recorded 0 input/output tokens) |

Both Harbor trials ran standard `--agent pi` without `adapter.routed_pi:RoutedPi`. Neither failure is attributed to a specific [PREDICTIONS.md](PREDICTIONS.md) hypothesis without trajectory-level Config A comparison.

## 2. Infrastructure & Parsing Failures Diagnosed

1. **Docker Image-Layer `unexpected EOF` (`jobs/2026-12-12__11-04-47`):** Ended prior to any task trial completion due to Docker image-layer download/build `unexpected EOF` while pulling/building the Pi container image. Not counted as a task reward failure.
2. **UTF-16LE BOM in `runs/probe-switch-pi.jsonl`:** PowerShell redirection on Windows saved `runs/probe-switch-pi.jsonl` (`52,258` bytes) with a `0xFF 0xFE` UTF-16LE BOM. Standard UTF-8 line readers silently parsed `0` lines until `scripts/compute_metrics.ts` and `server.ts` were updated with automatic BOM detection (now recovering `79` events and `4` `message_end` records).

## 3. Prediction Scoring & Brier Calibration (`scripts/score_predictions.ts`)

Frozen probabilities in [PREDICTIONS.md](PREDICTIONS.md) (`P1`–`P7`) are scored deterministically by `node --experimental-strip-types scripts/score_predictions.ts` against `traces/*.jsonl`, `RESULTS.md`, and `jobs/`:

- **Resolved Predictions:** `1 / 7` (`P7`)
- **Pending Predictions:** `6 / 7` (`P1`–`P6`)
- **Brier Score (Resolved):** **`0.0361`** (`(0.81 - 1.0)^2`)

| ID | Frozen Forecast (`p`) | Outcome (`0`/`1`/Pending) | Brier Contrib. | Evidence & Scoring Basis |
|---|---:|---:|---:|---|
| **P1** | `0.86` | Pending | — | `1/1` clean cross-provider switch in `traces/probe-switch.jsonl`; awaits `20`-task Harbor multi-turn run. |
| **P2** | `0.82` | Pending | — | Unit tests verify warm-cache veto & TTL/compaction cold switching, but live traces only reached `4,199` tokens (`0` cached tokens). |
| **P3** | `0.88` | Pending | — | Local traces show mixed telemetry (`-77.2%` on heuristic read session vs `+357.9%` on floor-locked premium session); `n=5` paired Harbor trials pending. |
| **P4** | `0.78` | Pending | — | `0` HTTP 429s in `2–4`-turn traces and `0` exceptions in `2` sequential Harbor Config B trials; burst `>= 12 RPM` workload pending. |
| **P5** | `0.74` | Pending | — | Config B is `0/2` (`0.000`); Config A and `RoutedPi` have `0` Harbor trials yet. |
| **P6** | `0.84` | Pending | — | Sim Hours held-out scenario draw has not been executed/scored locally. |
| **P7** | `0.81` | **`1` (Resolved)** | `0.0361` | In `traces/01a25a7d-c60a-7259-8027-2a40ab6dd520.jsonl`, `small-llm` fell back to deterministic heuristic on `5/5` routing decision events (`100%`) while deterministic policy guards maintained `0` floor violations. |
