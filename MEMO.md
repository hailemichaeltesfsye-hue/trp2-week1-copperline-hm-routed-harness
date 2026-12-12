# Memo

**To:** Vice President of Engineering, GitHub Copilot

**From:** Copperline HM
**Subject:** Evidence review for the Routed Pi harness

## Recommendation

Do not claim that model routing pays or improves coding-task results. Keep this as an experiment until a verified held-out evaluation compares separate, price-qualified Config A and Config B models against the routed adapter, with usable per-run cost data.

## Evidence

Two Harbor Config B trials were recorded. Both used OpenRouter `nvidia/nemotron-3-ultra-550b-a55b:free`, both received reward `0.000`, and Harbor reported `cost_usd: null` for both. The second result stored zero input tokens. `HELDOUT.md` is absent, so the task IDs cannot be confirmed as held out. The supplied configuration review says Config A and Config B used the same model, so the required price-gap pool rule was not met. There are no Config A or Routed results and no Best-after-fix run. This evidence cannot support a pass-rate comparison or cost-savings claim.

Provider dashboards were reported as showing zero billed cost, with no Google billing setup and no OpenRouter payment method or credits. This establishes no account charge in the reported checks, not per-run cost attribution. OpenRouter's free-model daily limit remains unknown.

## Operator experience

An engineer can use `/route` to see the active model, tier, and receipt, or `/route receipt` to print the receipt. To stop automatic changes, use `/route disable`. To clear a manual pin and resume automatic routing, use `/route pin off`.

The extension and adapter exist, and local mocked tests pass. However, the available Harbor trials used direct Pi rather than RoutedPi, both scored zero, and billing data is not present in the Harbor summaries. A controlled evaluation and reliable cost instrumentation are needed before making a product or savings decision.
