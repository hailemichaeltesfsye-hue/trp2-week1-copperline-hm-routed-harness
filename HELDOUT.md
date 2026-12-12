# Held-Out Evaluation Manifest

**Source registry:** `hub.harborframework.com/tasks/swe-rebench`  
**Sample size:** `n = 5` sequential tasks (`--n-samples 1 --n-concurrent 1`)

## Assigned Held-Out Tasks

| # | Official Task ID | Config A (`pi`, `google/gemini-4-hydrogen`) | Config B (`pi`, `openrouter/...:free`) | Best / `RoutedPi` (`adapter.routed_pi:RoutedPi`) |
|---|---|---|---|---|
| 1 | `nesquena__hermes-webui-330_interface` | Skipped (Docker daemon error) | `0.000` (`jobs/2026-12-12__11-24-24`, `0` exc.) | Skipped (Docker daemon error) |
| 2 | `pyinfra-dev__pyinfra-1679_interface` | Cancelled during startup (`jobs/2026-12-12__15-30-05`) | `0.000` (`jobs/2026-12-12__12-25-24`, `0` exc.) | `0.000` / `NonZeroAgentExitCodeError` (`jobs/2026-12-12__17-09-09`, `No API key found for google.`) |
| 3 | `copier-org__copier-2646` | `AgentSetupTimeoutError` (`jobs/2026-12-12__16-13-50`, `360s` setup timeout) | Skipped (Docker daemon error) | Skipped (Docker daemon error) |
| 4 | `olofk__fusesoc-776_interface` | Skipped (Docker daemon error) | `0.000` (`jobs/2026-12-12__16-57-20`, `0` exc.) | Skipped (Docker daemon error) |
| 5 | `sigma67__ytmusicapi-909_interface` | `0.000` / `NonZeroAgentExitCodeError` (`jobs/2026-12-12__16-36-40`, `No API key found for google.`) | Skipped (Docker daemon error) | Skipped (Docker daemon error) |

## Pool & Evaluation Rules

- **Config A (Higher Tier):** `google/gemini-4-hydrogen` (`$1.50/1M` input, `$7.50/1M` output standard reference rates; `$0` on Google Free tier).
- **Config B (Lower Tier):** `openrouter/nvidia/nemotron-3-ultra-550b-a55b:free` (`$0.25/1M` input, `$2.00/1M` output standard KT reference rates; `$0` for `:free`).
- **3x Price-Gap Requirement:** `1.50 / 0.25 = 6.0x` on input and `7.50 / 2.00 = 3.75x` on output.
- **Google Key Forwarding Discovery:** In Harbor `0.28.0`, LiteLLM cannot resolve custom model ID `google/gemini-4-hydrogen` (`provider: null`), so Harbor's `Pi.run()` leaves `access.env` empty (`No API key found for google.`). `adapter/routed_pi.py` has been patched with an `exec_as_agent` override so any subsequent `RoutedPi` **"Best, after fix"** run forwards `.env` keys cleanly.
