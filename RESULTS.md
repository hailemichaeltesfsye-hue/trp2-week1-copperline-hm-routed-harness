# Week 1 Final Results

**Status:** Live provider smoke tests and Harbor evaluations have not been run. No live token counts,
tool-call outcomes, actual spend, reference spend, or switch counts are claimed here.

The local adapter and mocked extension tests are not benchmark results and do not count as evidence
for provider availability or `$0` live spend.

## Provider smoke tests

| Provider / model | ~33K opening request | Tool call completed | Usage reported | Dashboard limits | Actual spend | Status |
|---|---|---|---|---|---:|---|
| Google AI Studio / `gemini-4-hydrogen` | Not run | Not run | Not run | Not recorded | Not measured | Pending |
| OpenRouter / `nvidia/nemotron-3-ultra-550b-a55b:free` | Not run | Not run | Not run | Not recorded | Not measured | Pending |

## Held-out Harbor tasks

Run Config A, Config B, and Routed sequentially with `-n 1` only after both provider smoke tests
pass. Record real results in the corresponding cells; do not infer them from the unit tests.

| Held-out task | Config A: Google only | Config B: OpenRouter only | Routed A+B |
|---|---|---|---|
| `nesquena__hermes-webui-330_interface` | Not run | Not run | Not run |
| `pyinfra-dev__pyinfra-1679_interface` | Not run | Not run | Not run |
| `copier-org__copier-2646` | Not run | Not run | Not run |
| `olofk__fusesoc-776_interface` | Not run | Not run | Not run |
| `sigma67__ytmusicapi-909_interface` | Not run | Not run | Not run |

For each run, attach the task result and replayable trace, including input/output/cache tokens,
actual spend, reference spend, provider/model, switch reason, and switch count.
