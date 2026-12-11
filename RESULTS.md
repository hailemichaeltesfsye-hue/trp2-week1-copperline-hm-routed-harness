# Week 1 Final Results

**Status:** Direct-Pi provider smoke tests passed, as recorded below; Harbor evaluations have not
been run. No Harbor benchmark token counts, actual spend, reference spend, or switch counts are
claimed here.

The local adapter and mocked extension tests are not benchmark results and do not count as evidence
for provider availability or `$0` live spend.

## Provider smoke tests

| Provider / model | ~33K opening request | Tool call completed | Usage reported | Dashboard limits | Actual spend | Status |
|---|---|---|---|---|---:|---|
| Google AI Studio / `gemini-4-hydrogen` | Passed; first response reported 37,370 input tokens | `read` tool succeeded (`isError=false`) | First response: 37,370 input / 38 output; follow-up: 2,761 input / 35 output / 35,321 cache-read | Free tier: 5 RPM, 250K TPM, 20 RPD; screenshot shows peak 5/5 RPM, 6.63K/250K TPM, 7/20 RPD and a rate-limit warning | User reports Google billing dashboard showed $0.00; Pi JSON reported `usage.cost.total` of $0.075196 and $0.0130062 | Wait for quota reset before Google-dependent runs |
| OpenRouter / `nvidia/nemotron-3-ultra-550b-a55b:free` | Passed; first response reported 37,652 input tokens | `read` tool succeeded (`isError=false`) | First response: 37,652 input / 118 output; follow-up: 3,457 input / 37 output / 35,072 cache-read | Not recorded | Pi JSON reported $0.00 for both responses; user confirmed dashboard showed $0 / no charge | Confirmed |

The Google smoke used the Pi CLI directly, without the RoutedPi extension or Harbor. Pi warned
that `gemini-4-hydrogen` was not in its model catalog and used it as a custom model ID, but the
request and tool call completed. On 2026-12-11, the user reported that the Google billing dashboard
showed $0.00 for the run. The two positive Pi-reported usage costs are estimates/telemetry, not
proof of the provider's final bill; retain a redacted dashboard record with the submission.

The Google AI Studio rate-limit screenshot has the 28-day range selected and shows the free-tier
limits for Gemini 4 Hydrogen (5 RPM, 250K TPM, 20 RPD), with peak usage at 5/5 RPM, 6.63K/250K
TPM, and 7/20 RPD. A banner says the project has reached a rate limit. Treat this as a quota
blocker: do not start Google-dependent Harbor runs until the limit resets and the dashboard is
checked again.

The OpenRouter smoke also used the Pi CLI directly, without the RoutedPi extension or Harbor. The
`:free` model completed the 37,652-input-token request and `read` tool call; Pi reported $0.00
usage cost for both responses. This is not a substitute for checking the OpenRouter activity/billing
dashboard; the user subsequently confirmed the dashboard showed $0 / no charge for this smoke.
OpenRouter's rate limits remain unverified: the provided screenshot showed the general API limits
documentation, not account- or key-specific numeric limits.

## Held-out Harbor tasks

No held-out task runs have been completed. Before starting, verify that Google no longer reports a
rate-limit error and check OpenRouter's account-specific free-model limits. Then run Config A,
Config B, and Routed sequentially with `-n 1`; record real results in the corresponding cells and
do not infer them from smoke tests or unit tests.

| Held-out task | Config A: Google only | Config B: OpenRouter only | Routed A+B |
|---|---|---|---|
| `nesquena__hermes-webui-330_interface` | Not run | Not run | Not run |
| `pyinfra-dev__pyinfra-1679_interface` | Not run | Not run | Not run |
| `copier-org__copier-2646` | Not run | Not run | Not run |
| `olofk__fusesoc-776_interface` | Not run | Not run | Not run |
| `sigma67__ytmusicapi-909_interface` | Not run | Not run | Not run |

For each run, attach the task result and replayable trace, including input/output/cache tokens,
actual spend, reference spend, provider/model, switch reason, and switch count.
