# Decision Memo: Copperline HM Routed Pi Harness

**Recommendation:** **Hold deployment behind `ROUTED_PI` evaluation gating — do not claim cost savings or solve-rate parity until post-fix Harbor runs complete.**  
Local TypeScript integration tests (`tests/test_routing_plugin.ts`) and Python adapter tests (`tests/test_routed_pi.py`) pass, and `routing-policy.yaml` (`v1.1.0`) enforces floor locks (including during failover), cache-cost break-even gates, task budgets, and isolated sub-task routing. Across the 5 tasks in `HELDOUT.md`, **Config B completed 3/5 at `0.000`** (`0` exceptions), while **Config A (`sigma67`) and `RoutedPi` (`pyinfra`, `17-09-09`) loaded Pi and `[ROUTED_PI_RECEIPT]` cleanly inside Docker but exited `1` pre-turn (`No API key found for google.`)** because Harbor `0.28.0`'s `Pi.run()` ignores `self._extra_env` for unresolved custom models. We fixed `adapter/routed_pi.py` (`exec_as_agent` env merge), and local trace telemetry remains mixed (`-77.2%` economy read vs `+357.86%` floor-locked premium; `n=5` `MDE = 88.5 pp`).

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
