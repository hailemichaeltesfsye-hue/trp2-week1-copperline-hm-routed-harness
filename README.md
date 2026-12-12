# Copperline HM Routed Pi Harness

This repository contains a Pi extension and Harbor adapter that route coding-agent turns between configured model tiers. It is a command-line developer tool, not a web application. The repository does not include Pi's source code.

## Status

The local tests pass. Two Harbor Config B trials ran through the standard Pi agent, not the RoutedPi adapter; both received reward `0.000`. Their membership in the official held-out set is unverified because `HELDOUT.md` is missing. See [RESULTS.md](RESULTS.md), [FAILURES.md](FAILURES.md), and [KNOWN_GAPS.md](KNOWN_GAPS.md). No pass-rate comparison or cost saving has been demonstrated.

## Verified versions

| Component | Version or identifier | Source |
|---|---|---|
| Python | 3.12.15 | Local Harbor environment |
| Harbor CLI/package | 0.28.0 | Local Harbor environment |
| Pi coding agent | 0.85.1 | Pinned in `Dockerfile.pi` |
| Node.js image | Node 24 | `Dockerfile.pi` |
| Routed Harbor adapter | `adapter.routed_pi:RoutedPi` | This repository |

## Install

Requirements: Windows PowerShell, `uv`, Docker Desktop with the Linux engine enabled, and Node.js through the Docker image.

```powershell
uv venv --python 3.12 .venv
uv pip install --python .venv\Scripts\python.exe harbor==0.28.0
```

Create a local `.env` containing `GEMINI_API_KEY` and `OPENROUTER_API_KEY`. Do not paste or commit their values. The repository ignores `.env`.

## Run through Harbor

From the repository root, set the Python import path and Docker Desktop endpoint:

```powershell
$env:PYTHONPATH = (Get-Location).Path
$env:DOCKER_HOST = 'npipe:////./pipe/dockerDesktopLinuxEngine'
```

Run one sequential sample at a time. Replace the example task with an ID verified in the official held-out manifest.
Config A and Best have not been run.

Config A, direct Pi:

```powershell
.\.venv\Scripts\harbor.exe run --task 'swe-rebench/replace-with-verified-task-id' --agent pi --model google/gemini-4-hydrogen --n-samples 1 --n-concurrent 1 --env-file .env
```

Config B, direct Pi:

```powershell
.\.venv\Scripts\harbor.exe run --task 'swe-rebench/replace-with-verified-task-id' --agent pi --model openrouter/nvidia/nemotron-3-ultra-550b-a55b:free --n-samples 1 --n-concurrent 1 --env-file .env
```

Routed Pi:

```powershell
.\.venv\Scripts\harbor.exe run --task 'swe-rebench/replace-with-verified-task-id' --agent adapter.routed_pi:RoutedPi --model google/gemini-4-hydrogen --agent-kwarg route_engine=heuristic --n-samples 1 --n-concurrent 1 --env-file .env
```

## Local tests

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_routed_pi
node --experimental-strip-types tests/test_routing_plugin.ts
```

These are adapter unit tests and a mocked Pi-extension test. They do not prove live routing or successful Harbor benchmark outcomes.

## Credits

Project-authored components are `adapter/routed_pi.py`, the routing extension under `extension/`, `routing-policy.yaml`, and the tests. The Docker image installs the upstream `@earendil-works/pi-coding-agent` package; Harbor is an installed dependency. No Pi source files are copied into this repository. No other forked source was identified in the tracked files.
