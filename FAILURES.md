# Failures and Zero-Reward Trials

## Harbor evaluations

| Job | Task ID recorded by Harbor | Result | Cause |
|---|---|---|---|
| `jobs/2026-12-12__11-24-24` | `nesquena__hermes-webui-330_inter__tLMgBaL` | Reward `0.000`; no exception | Cause not determined |
| `jobs/2026-12-12__12-25-24` | `pyinfra-dev__pyinfra-1679_interf__e358VH4` | Reward `0.000`; no exception | Cause not determined |

Both jobs used direct Pi with OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free`. Their result summaries do not identify why the task reward was zero. Do not infer a provider failure or a code defect from the reward alone. Their membership in the official held-out set is unverified.

No PREDICTIONS.md item is assigned as a cause. The evidence does not establish a causal match, and there is no Config A or Routed result for comparison.

## Infrastructure attempt that did not become a trial

Job `jobs/2026-12-12__11-04-47` ended before any task trial completed. Its exception log shows a Docker image-layer download/build failure ending in `unexpected EOF`. It has no task reward and is not a benchmark result.
