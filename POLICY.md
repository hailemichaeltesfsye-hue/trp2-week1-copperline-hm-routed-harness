# Routed Pi Policy

This document describes the policy enforced by `extension/routed-harness.ts`, `extension/engines.ts`, `extension/cache-estimator.ts`, `extension/subtask-router.ts`, and `routing-policy.yaml` (`v1.1.0`). It is an implementation specification, not proof of benchmark savings or solve-rate parity.

## Models, Rates, Cache Economics, and Receipts

| Tier | Provider / Model | Thinking | Input / Output ($/1M) | Cache Read / Write ($/1M) | Cache TTL |
|---|---|---|---:|---:|---:|
| `economy` | OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` | `low` | `$0.25` / `$2.00` | `$0.25` / `$0.25` | `300,000 ms` |
| `standard` | Google `gemini-4-hydrogen` | `medium` | `$1.50` / `$7.50` | `$0.075` / `$1.50` | `300,000 ms` |
| `premium` | Google `gemini-4-hydrogen` | `high` | `$1.50` / `$7.50` | `$0.075` / `$1.50` | `300,000 ms` |

- `freeTier: true` sets `actualCostUsd = $0` when provider responses omit a positive `usage.cost.total`.
- Reference spend (`referenceCostUsd`) and Config A counterfactual (`configACostUsd`) are always computed using configured standard prices and are **explicitly labelled `(ESTIMATE)`** in `/route` output and `cost_receipt` telemetry.

## Intake, Floor Locks, and Failover Enforcement

- At `before_agent_start`, critical keywords (`review`, `plan`, `security`, `audit`, `vulnerability`, `architecture`) set `floorLock = premium`; `floorPaths` substrings set `floorLock = standard`. Floors ratchet upward only during a session.
- **Strict floor enforcement during failover:** `floorLock` constrains **both** ordinary turn proposals and HTTP error/rate-limit failovers (`404`, `413`, `429`, `503`, `529`). `findAvailableModel` filters candidates to `highestTierForModel >= floorLock`. If all candidates at or above `floorLock` are cooled down or fallbacks are lower-tier (e.g. `economy`), the harness logs `floor_lock_blocked` (`policy_rule: "failover_blocked_by_floor"`) and retains the floor-safe model instead of silently downgrading a floor-locked task.

## Task-Level Cost Ceilings & Latency Targets

`routing-policy.yaml` defines `budgets`:
- `maxTaskReferenceCostUsd: 0.25`, `maxTaskActualCostUsd: 0.10`
- `latencyTargetMs: 8000`, `maxTurnLatencyMs: 25000`

After `engine.decide(...)` returns `{ tier, thinkingLevel, confidence, reason }`, the outer policy gate enforces:
1. **Cost ceiling:** If cumulative task cost (including `delegate_subtask` calls) reaches `maxTaskReferenceCostUsd` or positive `maxTaskActualCostUsd`, upgrades are blocked and unlocked sessions step down to `economy`. If `floorLock` forbids stepping down, `floor_lock_blocked` (`policy_rule: "budget_blocked_by_floor"`) is logged.
2. **Latency target:** If the previous provider response latency exceeded `latencyTargetMs`, the gate steps down one tier when allowed by `floorLock`, or steps down thinking effort (`high -> medium -> low`) while holding the floor tier.

## Engines, Commands, and Sub-Tasks

- Both `heuristic` and `small-llm` engines implement the same `RoutingEngine` interface (`decide(...) -> { tier, thinkingLevel, confidence, reason }`). `SmallLlmRouterEngine` sanitizes untrusted prompt text before classification and falls back to `ZeroLlmHeuristicEngine` on signal fast-paths, missing models, timeouts (`4,000 ms`), or malformed JSON.
- Operators can inspect or override routing via `/route status`, `/route explain [n]`, `/route receipt`, `/route engine <heuristic|small-llm>`, `/route pin <tier|provider/model|off>`, and `/route disable` / `/route enable`.
