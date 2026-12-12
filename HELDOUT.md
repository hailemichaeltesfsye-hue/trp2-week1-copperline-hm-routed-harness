# Held-Out Evaluation Manifest

**Source registry:** `hub.harborframework.com/tasks/swe-rebench`  
**Sample size:** `n = 5` sequential tasks (`--n-samples 1 --n-concurrent 1`)

## Assigned Held-Out Tasks

| # | Official Task ID | Observed Job Prefix (if run) | Config A | Config B (Direct Pi) | Best / RoutedPi |
|---|---|---|---|---|---|
| 1 | `nesquena__hermes-webui-330_interface` | `nesquena__hermes-webui-330_inter__tLMgBaL` (`jobs/2026-12-12__11-24-24`) | Pending | `0.000` (Direct Pi, OpenRouter `:free`) | Pending |
| 2 | `pyinfra-dev__pyinfra-1679_interface` | `pyinfra-dev__pyinfra-1679_interf__e358VH4` (`jobs/2026-12-12__12-25-24`) | Pending | `0.000` (Direct Pi, OpenRouter `:free`) | Pending |
| 3 | `copier-org__copier-2646` | — | Pending | Pending | Pending |
| 4 | `olofk__fusesoc-776_interface` | — | Pending | Pending | Pending |
| 5 | `sigma67__ytmusicapi-909_interface` | — | Pending | Pending | Pending |

## Pool & Evaluation Rules

- **Config A (Higher Tier):** `google/gemini-4-hydrogen` (`$1.50/1M` input, `$7.50/1M` output standard reference rates; `$0` on Google Free tier).
- **Config B (Lower Tier):** `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` (`$0.25/1M` input, `$2.00/1M` output standard KT reference rates; `$0` for `:free`).
- **3x Price-Gap Requirement:** `1.50 / 0.25 = 6.0x` on input and `7.50 / 2.00 = 3.75x` on output.
- **Note on partial Config B runs:** The two prior Config B runs in `RESULTS.md` used `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` via standard Pi (`--agent pi`) on tasks 1 and 2 (truncated Harbor prefixes), leaving tasks 3–5, all Config A runs, and all `RoutedPi` runs to be executed.
