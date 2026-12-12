# Evidence-Based Claims

Confidence describes support for the narrow wording below. It does not imply product readiness.

| Claim | Confidence | Evidence and scope |
|---|---|---|
| The repository implements an optional Pi model router with heuristic and small-LLM engines, policy tiers, cache-cost estimates, and routing traces. | High for implementation; not a live-performance claim | [extension/engines.ts](extension/engines.ts#L51-L253), [extension/cache-estimator.ts](extension/cache-estimator.ts#L13-L119), [extension/routed-harness.ts](extension/routed-harness.ts#L322-L705), [routing-policy.yaml](routing-policy.yaml#L1-L75). |
| The CLI exposes route status, receipts, engine selection, pinning, and enable/disable controls. | High for implementation | [extension/routed-harness.ts](extension/routed-harness.ts#L768-L850). |
| The adapter uploads the routing bundle, passes configured provider credentials to Harbor's agent environment, and loads a cost receipt after a run. | High for implementation; integration behavior not live-tested here | [adapter/routed_pi.py](adapter/routed_pi.py#L89-L185). |
| The local Python adapter tests and mocked TypeScript extension tests pass. | High for those local test commands only | [tests/test_routed_pi.py](tests/test_routed_pi.py#L18-L63), [tests/test_routing_plugin.ts](tests/test_routing_plugin.ts#L1-L325); final run results are summarized in [KNOWN_GAPS.md](KNOWN_GAPS.md#L23-L31). |
| Two Harbor trials are recorded, both using OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free`; each reward is `0.000`. | High for the saved result files; held-out membership unverified | The ignored local job files are summarized in [RESULTS.md](RESULTS.md#L20-L29); their exclusion from the submission is stated at [RESULTS.md](RESULTS.md#L46-L50). |
| OpenRouter and Google billed cost was `$0` according to the user's provider dashboards. | Medium; user-reported account-level evidence, not per-run invoices | [RESULTS.md](RESULTS.md#L15-L17), [RESULTS.md](RESULTS.md#L31-L31). Pi estimates and Harbor's null cost fields are separately reported there. |
| No pass-rate comparison or cost-saving result is established. | High | Only two Config B trials are recorded; no Config A or Routed evaluation is recorded, the same-model pool rule was not met, and the held-out list is unavailable. See [RESULTS.md](RESULTS.md#L33-L44) and [KNOWN_GAPS.md](KNOWN_GAPS.md#L3-L13). |
| Plugin features are implemented in code, but they are not shown to save cost on held-out tasks. | High | Implementation sources above; the available Harbor results are both zero reward, with no verified held-out membership or comparison. See [RESULTS.md](RESULTS.md#L20-L44). |
