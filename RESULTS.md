# Week 1 Results

## Status

Two Harbor trials were run. Both used Config B, the same OpenRouter model, and both received reward `0.000`. Neither result is verified as belonging to the official held-out set because `HELDOUT.md` has not been found. Config A, Routed, and Best-after-fix were not run on a verified held-out list.

No pass-rate comparison or cost saving can be claimed. The two Harbor result files report `cost_usd: null`. Keep provider-side billed cost separate from Pi's cost estimate.

## Provider smoke tests

These were direct Pi CLI requests, not RoutedPi or Harbor trials.

| Provider and model | Observed request | Tool/result | Pi-estimated cost | Billed cost evidence |
|---|---|---|---|---|
| Google AI Studio, `gemini-4-hydrogen` | First response: 37,370 input and 38 output tokens. Follow-up: 2,761 input, 35 output, 35,321 cache-read tokens. | `read` tool succeeded. Pi warned that the model was not in its catalog and treated it as a custom model ID. | Pi logged list-price estimates of `$0.075196` and `$0.0130062`. These are estimates, not billed amounts. | User reports AI Studio showed Free tier with no billing set up and billed cost `$0`. |
| OpenRouter, `nvidia/nemotron-3-ultra-550b-a55b:free` | Request: 37,652 input and 118 output; follow-up: 3,457 input, 37 output, 35,072 cache-read. | `read` tool succeeded. | Pi reported `$0.00` for these responses. Pi estimates are not the billing source. | User reports OpenRouter Activity showed `$0.00` spend, and Credits showed `$0.00`, 0 transactions, and no payment method. |

User-reported dashboard limits: Gemini Free tier, 5 RPM and 20 RPD. The project associated with the local Google key has not been verified. OpenRouter's daily limit for the `:free` model is unknown and not shown on the user's dashboard.

## Harbor trials observed

The saved Harbor job configurations identify both trials as direct Pi with OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free`. They did not run the RoutedPi adapter.

| Job | Task ID in result | Provider and model | Reward | Harbor token counters | Harbor `cost_usd` | Exceptions |
|---|---|---|---:|---|---|---:|
| `jobs/2026-12-12__11-24-24` | `nesquena__hermes-webui-330_inter__tLMgBaL` | OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` | `0.000` | 3,365,392 input; 3,156,480 cached; 12,000 output | `null` | 0 |
| `jobs/2026-12-12__12-25-24` | `pyinfra-dev__pyinfra-1679_interf__e358VH4` | OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free` | `0.000` | 0 input; 0 cached; 0 output, as stored by Harbor | `null` | 0 |

The recorded zero input-token count for the second run is a Harbor counter, not evidence that the provider processed no tokens. Harbor did not provide a per-run cost for either trial.

The user reports that an earlier OpenRouter Activity snapshot showed `$0.00`, 53 requests, 3.46M tokens, and a 92.7 percent cache-hit rate. At 1:01 PM EAT, spend, request count, and token total were unchanged. OpenRouter Credits showed `$0.00`, 0 transactions, and no payment method. These are aggregate account observations, not per-run cost receipts.

## Configuration and held-out status

Per the user's evaluation configuration review, Config A and Config B used the same model, so the required 3x price-gap pool rule was not met. The two saved Harbor job files independently confirm that the observed trials used the same OpenRouter `:free` model. The routing policy file describes a separate intended model pair; it does not prove that the benchmark configurations used distinct models.

| Configuration | Observed status |
|---|---|
| Config A | No Harbor trial found. |
| Config B | Two Harbor trials found, both reward `0.000`; held-out membership unverified. |
| Routed | No Harbor trial found. |
| Best, after fix | No rerun found. |

`HELDOUT.md` is absent from the repository. The task IDs above are recorded as observed run IDs only; their inclusion in the official held-out list could not be verified. No complete held-out evaluation or cost comparison is claimed.

## Evidence locations

- First Harbor summary: `jobs/2026-12-12__11-24-24/result.json`; model selection: `jobs/2026-12-12__11-24-24/config.json`.
- Second Harbor summary: `jobs/2026-12-12__12-25-24/result.json`; model selection: `jobs/2026-12-12__12-25-24/config.json` and the trial's `agent/trajectory.json`.
- Harbor job artifacts are ignored by Git and are not included in the repository submission. The values above are transcribed from the local run files.
