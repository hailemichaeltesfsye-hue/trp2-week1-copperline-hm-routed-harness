# Copperline HM Routed Pi Harness

Copperline HM is a model-routing harness for Pi coding-agent sessions. It combines a Harbor adapter,
a Pi extension, and a YAML policy to select model tiers, apply safety guards, estimate the cost of
switching models, and record per-session routing traces.

## How it works

- The [Harbor adapter](adapter/routed_pi.py) uploads the extension and policy to the agent
  environment, forwards configured provider credentials, and reads the latest cost receipt after a
  run.
- The [Pi extension](extension/routed-harness.ts) chooses an initial tier and adjusts it between
  turns. It supports a deterministic heuristic router and an optional small-LLM router; policy
  constraints, floor locks, cooldowns, and cache-cost checks guard model switches.
- The [routing policy](routing-policy.yaml) defines model tiers, prices, floor paths, and routing
  thresholds.
- [POLICY.md](POLICY.md) describes the routing behaviour and operator commands. [PREDICTIONS.md](PREDICTIONS.md)
  records the project's evaluation forecasts.

## Repository layout

| Path | Contents |
|---|---|
| `adapter/` | Harbor `RoutedPi` adapter |
| `extension/` | Pi routing extension, engines, policy loader, and cache estimator |
| `tests/` | Python adapter tests and TypeScript extension tests |
| `interim/world/` | Copperline HM world definition and Sim Hours scenario drafts |
| `traces/`, `runs/`, `jobs/` | Routing observations and evaluation outputs |
| `Dockerfile.pi` | Pi runner image based on Node.js 24 |

## Run the tests

From the repository root, with the project Python environment and Node.js 24 available:

```powershell
.\.venv\Scripts\python.exe -m unittest tests.test_routed_pi
node --experimental-strip-types tests/test_routing_plugin.ts
```

The Python adapter uses Harbor. The TypeScript test runs the extension with mocked Pi APIs and does
not make provider requests.

## Provider credentials

Set provider API keys in the process environment or in a local `.env` file. Do not commit
credentials. `.env` is ignored, as are new run outputs and traces. Never include API key values in
trace records or submission artifacts.

## Week 1 Final

The proposed free-tier pair, architecture, reference-price evidence, and test status are recorded in
[ARCHITECTURE.md](ARCHITECTURE.md). Real Harbor results belong in [RESULTS.md](RESULTS.md); do not
replace `Not run` entries with estimates or mock-test output.

## Sim Hours scenarios

Scenario drafts are under `interim/world/scenarios/`. Use the Sim Hours project card's **Upload
package (zip)** workflow to import and check a scenario package. Wait for its admission check to
finish before submitting the project. A local validation result does not replace the Sim Hours
engine's admission result.
