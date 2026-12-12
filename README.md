# Copperline HM Routed Pi Harness

This repository contains a Pi extension (`extension/`) and Harbor adapter (`adapter/routed_pi.py`) that route coding-agent turns across configured model tiers, enforce prompt/budget/latency policy gates, isolate fresh-context sub-tasks via `delegate_subtask`, and log JSONL receipts.

## Status

- All TypeScript unit and integration tests pass (`npx tsc --noEmit` + `tests/test_routing_plugin.ts`), along with deterministic replay (`scripts/replay_policy.ts`), metrics (`scripts/compute_metrics.ts`), and Brier calibration (`scripts/score_predictions.ts`).
- Two prior Config B Harbor trials (`nesquena__hermes-webui-330_interface` and `pyinfra-dev__pyinfra-1679_interface`) ran through direct `--agent pi` before the full held-out manifest was executed; both received reward `0.000`.
- Held-out manifest is documented in [HELDOUT.md](HELDOUT.md) (`n = 5` `swe-rebench` tasks). Config A (`google/gemini-4-hydrogen`), Config B tasks 3–5, and Best / `RoutedPi` runs remain Pending. See [RESULTS.md](RESULTS.md), [FAILURES.md](FAILURES.md), [CLAIMS.md](CLAIMS.md), [REPLAY.md](REPLAY.md), and [KNOWN_GAPS.md](KNOWN_GAPS.md).

## Verified versions

| Component | Version or identifier | Source |
|---|---|---|
| Python | 3.12.15 | Local Harbor environment |
| Harbor CLI/package | 0.28.0 | Local Harbor environment |
| Pi coding agent | 0.85.1 | Pinned in `Dockerfile.pi` |
| Node.js image | Node 24 | `Dockerfile.pi` |
| Routed Harbor adapter | `adapter.routed_pi:RoutedPi` | This repository |

## Install

Requirements: Windows PowerShell, `uv`, Docker Desktop with the Linux engine enabled, and Node.js 24+ (or container via `Dockerfile.pi`).

```powershell
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe harbor==0.28.0
```

Create a local `.env` containing `GEMINI_API_KEY` and `OPENROUTER_API_KEY`. Do not paste or commit their values. The repository ignores `.env`.

## Run through Harbor (`HELDOUT.md`)

From the repository root, set the Python import path and Docker Desktop endpoint:

```powershell
$env:PYTHONPATH = (Get-Location).Path
$env:DOCKER_HOST = 'npipe:////./pipe/dockerDesktopLinuxEngine'
```

Run one sequential sample at a time against the 5 official tasks in [HELDOUT.md](HELDOUT.md) (`--n-samples 1 --n-concurrent 1`):

Config A, direct Pi:

```powershell
.\.venv\Scripts\harbor.exe run --task 'swe-rebench/nesquena__hermes-webui-330_interface' --agent pi --model google/gemini-4-hydrogen --n-samples 1 --n-concurrent 1 --env-file .env
```

Config B, direct Pi:

```powershell
.\.venv\Scripts\harbor.exe run --task 'swe-rebench/copier-org__copier-2646' --agent pi --model openrouter/nvidia/nemotron-3-ultra-550b-a55b:free --n-samples 1 --n-concurrent 1 --env-file .env
```

Best / Routed Pi (`adapter.routed_pi:RoutedPi`):

```powershell
.\.venv\Scripts\harbor.exe run --task 'swe-rebench/nesquena__hermes-webui-330_interface' --agent adapter.routed_pi:RoutedPi --model google/gemini-4-hydrogen --agent-kwarg route_engine=heuristic --n-samples 1 --n-concurrent 1 --env-file .env
```

## Local tests & analysis scripts

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_routed_pi
npx tsc --noEmit
node --experimental-strip-types tests/test_routing_plugin.ts
node --experimental-strip-types scripts/replay_policy.ts
node --experimental-strip-types scripts/compute_metrics.ts
node --experimental-strip-types scripts/score_predictions.ts
```

## Credits

Project-authored components are `adapter/routed_pi.py`, `extension/`, `routing-policy.yaml`, `scripts/`, and `tests/`. The Docker image installs the upstream `@earendil-works/pi-coding-agent` package; Harbor is an installed dependency. No Pi source files are copied into this repository.
