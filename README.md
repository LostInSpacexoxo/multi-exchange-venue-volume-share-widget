# Multi-exchange venue volume share · 0.1.0

```sh
npm install multi-exchange-venue-volume-share-widget
npx volume-share snapshot --asset BTC --market spot
npx volume-share serve
```

**Live trading disclosure** — `@siebly/hyperliquid-api` **1.2.0** sets the **SIEBLY** referral code and may approve a **0.1% builder fee** when trading. Orders default to dry runs. The public widget and read-only commands never need credentials.

From GitHub, after the changes are on the default branch, use `npm install github:LostInSpacexoxo/multi-exchange-venue-volume-share-widget`. For a checkout, use `npm ci` and replace `npx volume-share` with `node dist/cli.js`. Node.js 24+ is required. The npm commands assume the package has been published.

Open [the demo](http://127.0.0.1:8787/) while the server is running. It compares rolling 24-hour volume for BTC, ETH or SOL across ten venues. Select spot or linear perpetuals. The ranking covers one reference instrument per venue. Other quotes and delivery futures are outside this comparison.

## Embed

Place either snippet in the page body. Generate both with `npx volume-share embed --asset BTC --market spot --theme light`.

```html
<script src="http://127.0.0.1:8787/widget.js" data-asset="BTC" data-market="spot" data-theme="light"></script>

<iframe title="Venue volume share" width="100%" height="840"
  src="http://127.0.0.1:8787/?asset=BTC&amp;market=spot&amp;theme=light"></iframe>
```

For manual mounting, use the same script with `data-manual`, then call `window.VolumeShare.mount(element, {asset: "ETH", market: "perp", theme: "dark"})`. The return value exposes `refresh()` and `destroy()`. The script uses native DOM, SVG, Shadow DOM and fetch. It sorts by column, shows the conversion on focus or hover and refreshes every minute. A failed refresh flags retained data. There is no telemetry, browser signing or key input.

Loopback addresses refer to the viewer's computer. For remote embeds, expose the three public GET routes through your HTTPS origin and set `embed --origin https://charts.example.org`. The Node server binds only to 127.0.0.1, with `--port 8787` by default. It serves the demo at `/`, the bundle at `/widget.js` and JSON at `/api/snapshot?asset=BTC&market=spot`. CORS allows public reads. Identical requests share a 30-second in-memory cache, including in-flight requests. Keep the public service free of trading credentials.

## Keyless CLI and typed ESM

```sh
npx volume-share snapshot --asset ETH --market perp --format csv
npx volume-share history --asset BTC --market spot --hours 6 --format json
npx volume-share plan-order --asset BTC --venue binance --side buy --usd 20 --format json
npx volume-share --help
```

Commands accept `--format table` (default), `json` or `csv`. Default embed output is ready to paste. CSV quotes all fields and prefixes spreadsheet formula triggers with an apostrophe. A snapshot with no fresh feeds or history with no usable hours exits nonzero. Planning can fail if the selected venue, book or amount fails a check.

```js
import { snapshot, history } from "multi-exchange-venue-volume-share-widget"

const query = { asset: "BTC", market: "spot" }
const { covered, expected, totalBase, hhi, effectiveVenues, topShare } = await snapshot(query)
console.log(JSON.stringify({ covered, expected, totalBase, hhi, effectiveVenues, topShare }, null, 2))
const hours = await history(query, 6)
```

Actual BTC spot output from a keyless run on 2026-12-26 follows. Results change continuously.

```json
{
  "covered": 10,
  "expected": 10,
  "totalBase": 64241.11070617151,
  "hhi": 1592.2895747698512,
  "effectiveVenues": 6.280264694595765,
  "topShare": 0.2472396964405872
}
```

The ESM entry also exports `serve(port)`, `embed(origin, query, theme)`, `planOrder(request)`, `cancelOwned(request)`, `assets`, `venues` and TypeScript declarations. `await serve(0)` returns a Node HTTP server on an ephemeral loopback port. Call `server.close()` when finished.

## Reading the numbers

Each share is base volume divided by total included base volume, expressed as a fraction in JSON. Ties sort alphabetically. HHI is 10,000 times the sum of squared shares. Effective venues is the reciprocal of that sum and top share is the largest fraction. With zero total volume, shares and HHI are zero and effective venues is null. A valid zero counts toward coverage.

Exchange timestamps are milliseconds in the output. Where a ticker provides no observation timestamp, the helper uses local receipt time and cannot detect upstream caching. Tickers older than two minutes are stale. A failed request, timestamp over 30 seconds ahead, missing required volume, inactive instrument or ambiguous match excludes that venue from totals. The widget shows coverage and excluded rows. Public SDK requests time out after eight seconds per call.

`history` compares the last 1–24 completed UTC hours. Each hour uses its own available base volume denominator. Missing or duplicate candles are null. It checks the hour boundary and explicit completion flags where available. Rolling tickers and hourly candles can differ in cutoff and reporting delay.

USD estimates use reported turnover where possible. Otherwise the conversion field identifies the price proxy. USDT and USDC are each estimated at USD 1 without an FX feed. Depegs, wrapped asset discounts and exchange-specific price differences affect estimates. Unsupported quotes are excluded. Hyperliquid spot uses the corresponding UBTC, UETH or USOL token as a one-for-one base proxy when listed.

### SDK and unit map

This project uses the Siebly SDKs because they are easy to use. Typed methods describe the request and response shapes, clients sign requests, and their WebSocket utilities provide reconnect handling. This version uses REST. The final column describes the pinned SDK behavior observed in signed mock requests.

| SDK · npm and source | 24h base and quote treatment | Spot order attribution |
| --- | --- | --- |
| [binance 3.9.0](https://www.npmjs.com/package/binance) · [GitHub](https://github.com/sieblyio/binance) | Spot and USD-M use `volume` and `quoteVolume` in USDT pairs | `newClientOrderId` prefix `x-C5MUFJUJ` |
| [bybit-api 4.10.2](https://www.npmjs.com/package/bybit-api) · [GitHub](https://github.com/sieblyio/bybit-api) | Spot and linear use `volume24h` and `turnover24h` in USDT pairs | `x-referer` = `bybitapinode` |
| [bitget-api 3.4.1](https://www.npmjs.com/package/bitget-api) · [GitHub](https://github.com/sieblyio/bitget-api) | Spot and USDT futures use `baseVolume` and `quoteVolume` | `X-CHANNEL-API-CODE` = `hbnni` |
| [coinbase-api 1.6.0](https://www.npmjs.com/package/coinbase-api) · [GitHub](https://github.com/sieblyio/coinbase-api) | Advanced Trade USD spot uses `volume_24h` × price for USD. Perpetuals require the INTX product and contract size, USD or USDC | `cbnode` client ID prefix and user agent |
| [gateio-api 1.9.0](https://www.npmjs.com/package/gateio-api) · [GitHub](https://github.com/sieblyio/gateio-api) | USDT spot uses `base_volume` and `quote_volume`. Swaps use `volume_24h × quanto_multiplier` and `volume_24h_quote` | `X-Gate-Channel-Id` = `gateapinode` |
| [kucoin-api 2.8.1](https://www.npmjs.com/package/kucoin-api) · [GitHub](https://github.com/sieblyio/kucoin-api) | USDT spot uses `vol` and `volValue`. Linear contract metadata already gives base `volumeOf24h` and `turnoverOf24h`. Candle counts use `multiplier` | `KC-API-PARTNER` = `NODESDK` and partner signature |
| [okx-api 3.4.0](https://www.npmjs.com/package/okx-api) · [GitHub](https://github.com/sieblyio/okx-api) | USDT spot uses `vol24h` and `volCcy24h`. Swaps convert `vol24h × ctVal` in base and estimate turnover at last price | `tag` = `159881cb7207BCDE` |
| [@siebly/htx-api 1.2.1](https://www.npmjs.com/package/@siebly/htx-api) · [GitHub](https://github.com/sieblyio/htx-api) | USDT spot uses `amount` and `vol`. Swaps use `vol × contract_size` and `trade_turnover` | `channel_code` and client ID prefix `AA8568bd0c` |
| [@siebly/kraken-api 1.3.1](https://www.npmjs.com/package/@siebly/kraken-api) · [GitHub](https://github.com/sieblyio/kraken-api) | USD spot uses `v[1]` with 24h VWAP `p[1]`. PF uses `vol24h × contractSize` and `volumeQuote` | `broker` = `AA56 N84G TOOP ELJQ` |
| [@siebly/hyperliquid-api 1.2.0](https://www.npmjs.com/package/@siebly/hyperliquid-api) · [GitHub](https://github.com/sieblyio/hyperliquid-api) | Spot and perp contexts use `dayBaseVlm` and `dayNtlVlm` with USDC proxy | `setReferrer`, potential `approveBuilderFee`, builder field on approval |

Coverage depends on public listings and regional access. In the 2026-12-26 check, Coinbase Advanced Trade returned 404 for `BTC-PERP-INTX`. Its spot feed worked. The comparison excludes unavailable perpetuals without substituting expiring futures.

## Guarded Node orders

The helper plans one spot GTC limit per call. Buy limits round down from best bid and sells up from best ask. It rounds quantity down to the venue step, checks available minima and requires enough size on both top levels. A positive spread up to 25 basis points, fresh book (15 seconds when timestamped), positive volume, at least three covered venues and rank 1–3 are required. The price and displayed liquidity may change before submission. The limit can fill immediately. Plans include the rounded amounts, notional, rank, spread, depth and budget checks.

- **Dry run** omits `--live` and makes no private request. `planOrder({asset:"BTC", venue:"binance", side:"buy", usd:20})` does the same.
- **Placement** requires adding both `--live` and `--confirm PLACE` to the planning command. It fetches a fresh plan. In ESM, start the process with `--live` after the script name and also pass `live: true, confirm: "PLACE"`.
- **Cancellation** previews with `npx volume-share cancel-owned --venue binance --id JOURNAL_ID`. Use the local ID from the placement result. Live cancellation requires the same credential set and both `--live` and `--confirm CANCEL`. The ESM equivalent is `cancelOwned({venue, id, live: true, confirm: "CANCEL"})` with the startup flag. The tool looks up the exchange ID and symbol itself.
- **Environment only** — use the uppercase venue name with suffixes `_API_KEY` and `_API_SECRET`. Bitget, OKX and KuCoin also require `_PASSPHRASE`. HTX also needs `HTX_ACCOUNT_ID`. Coinbase expects the CDP key name and EC private key. Kraken expects its base64 secret. Hyperliquid uses only `HYPERLIQUID_PRIVATE_KEY`. Never put credentials in the browser or CLI flags. Restrict key permissions and protect the process environment.
- **Limits** apply across credentials and venues sharing the local journal. Maximum $100 per order, $250 per rolling hour, $500 per UTC day and three open or pending orders. Notional uses the limit price and the same nominal USD proxies as the chart, excluding fees. Reservations round up to cents. Independent machines and home directories have separate limits.

SQLite at `~/.volume-share/orders.sqlite` records the plan, credential fingerprint and reservation in a write transaction before signing. Keep that directory private and durable. All attempts count in the spending windows, including partial fills and cancellations. A timeout, rejected submission or ambiguous response conservatively holds a slot. The helper never retries or sends a second leg. A cancellation acknowledgment can remain `cancelling` until independently reconciled. Only explicit terminal responses release slots automatically. There is no background polling or manual reset command. Verify orders, fills and pending cancellations directly with the venue before further trading. Never clear or replace the journal to bypass a limit.

## Verification

```sh
npm ci
npm run typecheck
npm run build
npm run lint
npm test
npm run verify:package
RUN_LIVE_TESTS=1 npm run test:live
```

The offline suite uses local HTTP, generated test credentials and a DOM harness. Package verification requires npm and tar, scans every packed file, installs in a temporary directory, and checks CLI, ESM and strict TypeScript consumption. The live test fails closed without the flag. With it, the test checks all ten BTC spot feeds through the served endpoint. It never signs requests.

The pinned SDKs depend on Axios 1.21.1. npm audit flagged a moderate advisory involving absolute URL handling. These adapters use the SDKs' custom fetch transport with redirects blocked. Review dependency updates before live use.

MIT licensed. See [LICENSE](LICENSE).
