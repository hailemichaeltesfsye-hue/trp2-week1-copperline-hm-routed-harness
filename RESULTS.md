# Week 1 Final Results

**Status:** Direct-Pi provider smoke tests passed, and two Harbor Config B evaluations completed;
both received reward 0.000. The remaining Harbor matrix is incomplete; no Harbor actual spend,
reference spend, or routed switch counts are claimed unless explicitly recorded below.

The local adapter and mocked extension tests are not benchmark results and do not count as evidence
for provider availability or `$0` live spend.

## Provider smoke tests

| Provider / model | ~33K opening request | Tool call completed | Usage reported | Dashboard limits | Actual spend | Status |
|---|---|---|---|---|---:|---|
| Google AI Studio / `gemini-4-hydrogen` | Passed; first response reported 37,370 input tokens | `read` tool succeeded (`isError=false`) | First response: 37,370 input / 38 output; follow-up: 2,761 input / 35 output / 35,321 cache-read | Latest screenshot: selected project `amazon clone`; free tier 5 RPM, 250K TPM, 20 RPD; 28-day peak 2/5 RPM, 147.46K/250K TPM, 2/20 RPD; banner says nearing a rate limit. Whether this is the project used by the local key is unverified. | User reports Google billing dashboard showed $0.00; Pi JSON reported `usage.cost.total` of $0.075196 and $0.0130062 | Verify local key's project and quota before Google runs |
| OpenRouter / `nvidia/nemotron-3-ultra-550b-a55b:free` | Passed; earlier 37,652-input request and new-key 1,621-input request | Earlier `read` tool succeeded (`isError=false`); new-key short reply succeeded | Earlier smoke: 37,652 input / 118 output, then 3,457 input / 37 output / 35,072 cache-read. New-key smoke: 1,621 input / 31 output. Harbor Config B: 3,365,392 input / 3,156,480 cached / 12,000 output | Numeric account/model limits remain unknown. Earlier activity view showed about 76.3K tokens on a selected key. | Latest past-month account Activity screenshot shows $0.00 total spend across 53 requests and 3.46M tokens; aggregate, not attributed to this individual run | Aggregate spend shows $0; verify per-run attribution if available |

The Google smoke used the Pi CLI directly, without the RoutedPi extension or Harbor. Pi warned
that `gemini-4-hydrogen` was not in its model catalog and used it as a custom model ID, but the
request and tool call completed. On 2026-12-11, the user reported that the Google billing dashboard
showed $0.00 for the run. The two positive Pi-reported usage costs are estimates/telemetry, not
proof of the provider's final bill; retain a redacted dashboard record with the submission.

An earlier Google AI Studio screenshot showed the project had reached a rate limit. The latest
screenshot instead shows a "nearing a rate limit" banner for the selected `amazon clone` project,
with 28-day peak usage at 2/5 RPM, 147.46K/250K TPM, and 2/20 RPD. These are peak-usage figures,
not guaranteed current headroom; also, the screenshot does not establish that this is the project
associated with the API key configured locally. Confirm the key's project and check it immediately
before any Google-dependent Harbor run.

The OpenRouter smoke tests used the Pi CLI directly, without the RoutedPi extension or Harbor. The
earlier `:free` run completed the 37,652-input-token request and `read` tool call; Pi reported
$0.00 usage cost for both responses, and the user confirmed the dashboard showed $0 / no charge.
On 2026-12-12, a short request using the newly created OpenRouter key also succeeded (1,621 input,
31 output) and Pi reported $0.00. The first Harbor Config B run later completed with 3,365,392
input, 3,156,480 cached, and 12,000 output tokens; Harbor returned `cost_usd: null`. A subsequent
OpenRouter Activity screenshot with the "Past 1 Month" range selected shows $0.00 total spend,
53 requests, and 3.46M total tokens across the account. This is aggregate account evidence, not
per-run attribution. OpenRouter's account- and model-specific rate limits remain unverified.

The latest Google Projects screenshot lists `Default Gemini Project` on the Free tier with four
keys, but does not show which project the local `GEMINI_API_KEY` belongs to or its active quota.
The earlier "nearing a rate limit" screenshot was for a separately selected `amazon clone` project;
confirm the project associated with the local key before Google-dependent runs.

## Held-out Harbor tasks

One held-out Config B run has completed for the first task, with reward 0.000 (see details below).
Before starting more runs, verify the Google project associated with the local key and its current
quota, and check OpenRouter's account-specific free-model limits. Run trials sequentially with
`-n 1`; record real results in the corresponding cells and do not infer them from smoke tests or
unit tests.

| Held-out task | Config A: Google only | Config B: OpenRouter only | Routed A+B |
|---|---|---|---|
| `nesquena__hermes-webui-330_interface` | Not run | **Completed; reward 0.000 (failed task)** | Not run |
| `pyinfra-dev__pyinfra-1679_interface` | Not run | **Completed; reward 0.000 (failed task)** | Not run |
| `copier-org__copier-2646` | Not run | Not run | Not run |
| `olofk__fusesoc-776_interface` | Not run | Not run | Not run |
| `sigma67__ytmusicapi-909_interface` | Not run | Not run | Not run |

Two Harbor Config B runs completed without exceptions but both received reward `0.0` (not task
solves). The first (`jobs/2026-12-12__11-24-24`) reported 3,365,392 input tokens, 3,156,480 cached
tokens, and 12,000 output tokens; its aggregate `cost_usd` is `null`. The second
(`jobs/2026-12-12__12-25-24`) took about 24m 26s; its Harbor summary reports 0 input/cache/output
tokens and `cost_usd: null`. For both runs, actual per-run spend is not provided by Harbor's summary.
Both were unrouted Pi runs using OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free`, not evidence
for the Routed A+B configuration. Check OpenRouter Activity after each run; retain local Harbor
results and trajectories as replayable evidence.

For each remaining run, attach the task result and replayable trace, including input/output/cache
tokens, actual spend, reference spend, provider/model, switch reason, and switch count where
applicable. Do not treat a zero-reward task as a successful solve.
