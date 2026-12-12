# Known Gaps

## Evaluation definition and coverage

- `HELDOUT.md` is not present in the repository. The two saved task IDs cannot be verified against the official held-out set.
- The two observed Harbor trials are Config B only. Config A, Routed A+B, and Best-after-fix have no observed Harbor runs. No configuration was run across a verified full held-out list.
- The unrun task IDs in the earlier results table (`copier-org__copier-2646`, `olofk__fusesoc-776_interface`, and `sigma67__ytmusicapi-909_interface`) are candidate IDs only, not verified held-out IDs. The first two observed task IDs also remain unverified as held-out.
- Per the user's configuration review, Config A and Config B used the same model. The required 3x price-gap pool rule was not met. The two saved Harbor configs both name OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free`.
- Both observed trials received reward `0.000`. The available result summaries do not explain why. Cause not determined.
- No A-versus-B pass-rate comparison, Routed comparison, or cost-savings claim is supported.
- The frozen numerical forecasts in `PREDICTIONS.md` have not been scored or recalibrated from these trials.
- No Best-after-fix rerun was performed. The tutor's instruction is to preserve original held-out results and record any future rerun in a separate row labelled "Best, after fix".
- Harbor output folders are under `jobs/`, which is git-ignored. The submitted repository contains the transcribed summaries, not the full result files or trajectories.

## Provider and billing evidence

- Gemini Free tier was shown with 5 RPM and 20 RPD. The Google project associated with the local API key was not confirmed. Google AI Studio showed Free tier and no billing setup.
- An earlier OpenRouter Activity snapshot showed `$0.00` aggregate spend, 53 requests, 3.46M tokens, and a 92.7 percent cache-hit rate. At 1:01 PM EAT, spend, request count, and token total were unchanged. OpenRouter Credits showed `$0.00`, 0 transactions, and no payment method. This is account-level evidence, not per-run attribution.
- The remaining daily request quota for OpenRouter's `:free` model is unknown and was not shown on the dashboard.
- Both Harbor summaries report `cost_usd: null`. The second Harbor summary stores 0 input, cache, and output tokens. These fields do not establish per-run billing or actual provider token use.
- Pi cost fields are estimates or provider usage telemetry, not billing records. Google Pi list-price estimates are positive while the user-reported Google billed amount is `$0`.

## Code and test coverage

- The final local test run passed all 3 Python adapter tests and the mocked TypeScript routing test script. Tests cover policy loading basics, floor detection basics, cache-estimator approve/veto cases, heuristic and successful mocked small-LLM routing, selected extension lifecycle and commands, provider responses 200/413/429, and adapter dotenv/CLI/receipt behavior.
- No test covers compaction success/fallback, small-LLM timeout/error/invalid-JSON fallback, provider statuses 404/503/529, `Retry-After` parsing, exponential backoff limits, all-candidates-cooled-down behavior, failover while a floor is active, context-pressure routing, read-only streak boundaries, or trace-write failure.
- The policy loader's malformed-file fallback and the adapter's real remote extension upload/credential forwarding were not integration-tested.
- No live Harbor run used `adapter.routed_pi:RoutedPi`; both observed trials used the standard Pi agent.
- The three Sim Hours scenario drafts have no recorded Sim Hours admission or scoring result.
- Receipts infer zero for configured free-tier calls when provider cost is absent. They are not verified against billing APIs.
- Failover can bypass the configured floor. Trace I/O failures and malformed policy input are silently handled in code.
