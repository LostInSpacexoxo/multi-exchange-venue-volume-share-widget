# Venue volume share 0.1.0

## Goal
Compare a single asset's rolling 24-hour volume across ten public feeds from a widget, CLI or typed ESM. Support explicitly confirmed, limited Node orders.

## Decisions
- Use installed SDK REST clients. Match one canonical instrument per venue and separate spot from linear perpetuals. Report quote proxies, conversions, observation times and excluded feeds. Rank by base units. Provide completed hourly history.
- Serve a cached public API and a standalone JavaScript widget on loopback. Keep trading code out of the web surface.
- Limit execution to one spot limit order per invocation. Validate public price, liquidity, increments and volume rank. Reserve in a durable local journal before dispatch. Fail closed on ambiguous outcomes. Bind cancellation to the original venue, credentials and order identifier.

## Acceptance and tests
- Strict ESM build, declarations, accessible sortable chart/table with theme and selectors, script and frame examples. CLI supports structured export and safe CSV.
- Offline tests cover math, all ten public and signed SDK transports against local mocks, browser DOM, HTTP, CLI, imports, dry runs, caps and cancellation. Gated public smoke test checks the served data for all venues.
- Verify lint, types, build, tests, live gate and packed consumer installation including CLI, ESM, typecheck and content scan. Document mappings, risks, attribution and runnable usage.
