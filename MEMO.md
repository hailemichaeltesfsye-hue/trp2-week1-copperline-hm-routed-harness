# Decision Memo: Copperline HM Routed Pi Harness

**Recommendation:** **Hold deployment behind `ROUTED_PI` evaluation gating — do not claim cost savings or solve-rate parity yet.**  
Local TypeScript unit/integration tests and Python adapter tests pass, and `routing-policy.yaml` (`v1.1.0`) enforces floor locks (including during failover), cache-cost break-even gates, task budgets, and isolated sub-task routing. However, **only 2 Harbor trials have run** (both Config B direct-Pi on OpenRouter `:free`, both scoring **`0.000`**), and **0 Config A or `RoutedPi` Harbor runs** exist across the 5 assigned held-out tasks in `HELDOUT.md`. Repriced local trace estimates are mixed (`-77.2%` on an economy smoke trace vs `+357.86%` on a floor-locked premium smoke trace), and at `n = 5` the minimum detectable pass-rate drop is `~88.5 pp`, so live held-out Harbor runs must complete before any production rollout decision.

## What an Engineer Sees On Screen

Running `/route status` or `/route explain` prints the active model, plain-English decision rationale, and labelled cost estimates:

```text
model=openrouter/nvidia/nemotron-3-ultra-550b-a55b:free tier=economy thinking=low | Latest decision: Turn 1 -> economy (level2: clean read-only streak (2) -> economy; cache gate: net-savings=$0.026750 over 2 turns (post-compaction-cold))
[RoutedPi Receipt] session=unit-sess engine=heuristic turns=2 subtasks=0
Actual spend: $0.000000 | Reference spend (ESTIMATE): $0.044550
Config A counterfactual (google/gemini-4-hydrogen, ESTIMATE): $0.008925 | Estimated savings vs Config A: $0.008925 (100.0%)
Switches=1 CacheVetoes=1 Signals=0 FloorBlocks=0 BudgetCaps=0 LatencyCaps=0 Floor=none Pin=off Disabled=false
```

## Turning Routing Off

To disable automatic model switching mid-session while keeping cost receipts active, run `/route disable` (or `/route-disable`). To force a specific model or tier, run `/route pin standard` (or `/route pin off` to resume automatic routing).
