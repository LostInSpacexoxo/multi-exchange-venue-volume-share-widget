import { once } from "node:events"
import { createServer } from "node:http"
import { Socket } from "node:net"

export async function mock(t, respond) {
  const calls = []
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const part of req) body += part
    const url = new URL(req.url, "http://localhost")
    const call = {
      path: url.pathname,
      query: url.searchParams,
      method: req.method,
      headers: req.headers,
      body,
    }
    calls.push(call)
    const data = respond(call)
    if (data === undefined) res.statusCode = 404
    res.setHeader("Content-Type", "application/json")
    res.end(JSON.stringify(data ?? {}))
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const base = `http://127.0.0.1:${server.address().port}`
  const original = global.fetch
  t.mock.method(global, "fetch", (url, init) => {
    const u = new URL(url)
    return original(u.hostname === "127.0.0.1" ? url : base + u.pathname + u.search, init)
  })
  const connect = Socket.prototype.connect
  t.mock.method(Socket.prototype, "connect", function (...args) {
    const opts = Array.isArray(args[0]) ? args[0][0] : args[0]
    if (opts.host !== "127.0.0.1") throw Error("Offline")
    return connect.apply(this, args)
  })
  t.after(() => server.close())
  return calls
}
export const spotMeta = {
  tokens: [
    { name: "USDC", index: 0, szDecimals: 6 },
    { name: "UBTC", index: 1, szDecimals: 5 },
  ],
  universe: [{ name: "@1", index: 1, tokens: [1, 0] }],
}
export function fixture({ path, body, query }, priority) {
  const now = Date.now(),
    symbol = "BTCUSDT",
    pair = "BTC-USDT"
  const hour = 3600000,
    start = Math.floor(now / hour) * hour - hour
  const base = (v) => (priority === v ? 20 : 10)
  const binance = {
    symbol,
    status: "TRADING",
    contractType: "PERPETUAL",
    filters: [
      { filterType: "PRICE_FILTER", tickSize: "0.1" },
      { filterType: "LOT_SIZE", stepSize: "0.001" },
      { filterType: "NOTIONAL", minNotional: "5" },
    ],
  }
  const bids = [["1000", "2"]],
    asks = [["1000.20", "2"]]
  const book = { bids, asks, ts: now, time: now }
  const bybit = (item) => ({ retCode: 0, result: item.list ? item : { list: [item] }, time: now })
  const bitget = (data) => ({ code: "00000", data })
  const okx = (data) => ({ code: "0", msg: "", data: [data] })
  const ku = (data) => ({ code: "200000", data })
  const kr = (data) => ({ error: [], result: { XXBTZUSD: data } })
  const htx = (data) => ({ status: "ok", ts: now, data })
  const instId = query.get("instId")
  const product_id = path.split("/").at(-1)
  if (path.endsWith("exchangeInfo")) return { symbols: [binance] }
  if (path.endsWith("ticker/24hr"))
    return { symbol, volume: base("binance"), quoteVolume: "10000", closeTime: now }
  if (path.endsWith("/klines"))
    return [
      [start, 0, 0, 0, 0, "4"],
      [start + hour, 0, 0, 0, 0, "100"],
    ]
  if (path.endsWith("/instruments-info"))
    return bybit({
      symbol,
      status: "Trading",
      priceFilter: { tickSize: "0.1" },
      lotSizeFilter: { basePrecision: "0.001" },
    })
  if (path === "/v5/market/tickers")
    return bybit({ symbol, volume24h: base("bybit"), turnover24h: "10000" })
  if (path === "/v5/market/orderbook")
    return { retCode: 0, result: { s: symbol, b: bids, a: asks, ts: now } }
  if (path.includes("/api/v2/spot/") || path.includes("/api/v2/mix/")) {
    if (path.endsWith("/orderbook")) return bitget(book)
    return bitget([
      {
        symbol,
        status: "online",
        symbolStatus: "normal",
        pricePrecision: "1",
        quantityPrecision: "3",
        baseVolume: base("bitget"),
        quoteVolume: 10000,
        ts: now,
      },
    ])
  }
  if (path.includes("/market/products/"))
    return {
      product_id,
      future_product_details: { contract_size: "1" },
      quote_currency_id: "USD",
      volume_24h: base("coinbase"),
      price: "1000",
      price_increment: "0.1",
      base_increment: "0.001",
    }
  if (path.endsWith("/product_book"))
    return {
      pricebook: {
        product_id: "BTC-USD",
        time: new Date().toISOString(),
        bids: [{ price: 1000, size: 2 }],
        asks: [{ price: 1000.2, size: 2 }],
      },
    }
  if (path.includes("/currency_pairs/"))
    return { id: "BTC_USDT", trade_status: "tradable", precision: 1, amount_precision: 3 }
  if (path.endsWith("/spot/tickers"))
    return [{ currency_pair: "BTC_USDT", base_volume: base("gateio"), quote_volume: "10000" }]
  if (path.endsWith("/contracts/BTC_USDT")) return { name: "BTC_USDT", quanto_multiplier: "0.01" }
  if (path.endsWith("/usdt/tickers"))
    return [{ contract: "BTC_USDT", volume_24h: "1000", volume_24h_quote: "10000" }]
  if (path.endsWith("/symbols/BTC-USDT"))
    return ku({ symbol: pair, priceIncrement: "0.1", baseIncrement: "0.001", enableTrading: true })
  if (path.endsWith("/market/stats"))
    return ku({ symbol: pair, vol: base("kucoin"), volValue: "10000", time: now })
  if (path.endsWith("/contracts/XBTUSDTM"))
    return ku({
      symbol: "XBTUSDTM",
      status: "Open",
      multiplier: 0.001,
      volumeOf24h: 10,
      turnoverOf24h: 10000,
    })
  if (path.endsWith("/level2_20")) return ku(book)
  if (path.endsWith("/public/instruments"))
    return okx({
      instId,
      state: "live",
      ctValCcy: "BTC",
      ctVal: "0.01",
      tickSz: "0.1",
      lotSz: "0.001",
    })
  if (path.endsWith("/market/ticker"))
    return okx({
      instId,
      vol24h: instId.endsWith("SWAP") ? "1000" : base("okx"),
      volCcy24h: "10000",
      last: "1000",
      ts: now,
    })
  if (path.endsWith("/market/books")) return okx(book)
  if (path.endsWith("/common/symbols"))
    return htx([{ sc: "btcusdt", state: "online", tpp: 1, tap: 3 }])
  if (path.endsWith("/swap_contract_info"))
    return htx([{ contract_code: pair, contract_size: 0.01, contract_status: 1 }])
  if (path.endsWith("/detail/merged"))
    return {
      status: "ok",
      ts: now,
      tick: {
        amount: base("htx"),
        vol: path.includes("linear") ? 1000 : 10000,
        close: 1000,
        ts: now,
      },
    }
  if (path.endsWith("/AssetPairs"))
    return kr({ altname: "XBTUSD", status: "online", lot_decimals: 3, pair_decimals: 1 })
  if (path.endsWith("/Ticker")) return kr({ v: ["1", base("kraken")], p: ["1", "1000"] })
  if (path.endsWith("/Depth")) return kr(book)
  if (path.endsWith("/v3/instruments"))
    return {
      result: "success",
      instruments: [{ symbol: "PF_XBTUSD", tradeable: true, contractSize: 1 }],
    }
  if (path.endsWith("/tickers/PF_XBTUSD"))
    return {
      result: "success",
      ticker: { symbol: "PF_XBTUSD", tag: "perpetual", vol24h: 10, volumeQuote: 10000 },
    }
  if (path.endsWith("/depth") || path.endsWith("/order_book"))
    return { ...book, status: "ok", tick: book }
  if (path === "/info") {
    const { type } = JSON.parse(body)
    const ctx = { dayBaseVlm: base("hyperliquid"), dayNtlVlm: 10000 }
    if (type === "spotMetaAndAssetCtxs") return [spotMeta, [{ coin: "@1", ...ctx }]]
    if (type === "metaAndAssetCtxs") return [{ universe: [{ name: "BTC" }] }, [ctx]]
    if (type === "spotMeta") return spotMeta
    if (type === "meta") return { universe: [{ name: "BTC", szDecimals: 5 }] }
    if (type === "l2Book")
      return { time: now, levels: [[{ px: "1000", sz: "2" }], [{ px: "1000.2", sz: "2" }]] }
  }
}
