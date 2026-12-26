import { SpotClient as Htx, FuturesClient as HtxFutures } from "@siebly/htx-api"
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api"
import { DerivativesClient, SpotClient as Kraken } from "@siebly/kraken-api"
import { MainClient, USDMClient } from "binance"
import { RestClientV2 } from "bitget-api"
import { RestClientV5 } from "bybit-api"
import { CBAdvancedTradeClient } from "coinbase-api"
import { RestClient as Gate } from "gateio-api"
import { SpotClient as Kucoin, FuturesClient as KuFutures } from "kucoin-api"
import { RestClient as Okx } from "okx-api"
import { hour, type Observation, one, positive, type Query, type Venue } from "./domain.js"

export const transport = {
  customFetchFn: (url: string, init: RequestInit) =>
    fetch(url, { ...init, signal: AbortSignal.timeout(8000), redirect: "error" }),
}
type Levels = readonly (readonly unknown[])[]
export interface Rules {
  tick: unknown
  step: unknown
  minQty?: unknown
  minCost?: unknown
  book: () => Promise<{ bids: Levels; asks: Levels; timestamp?: unknown }>
}
export interface Feed extends Observation {
  rules?: Rules
  candles: () => Promise<[unknown, unknown][]>
}
function unit(n: unknown) {
  const p = Number(n)
  if (n == null || !Number.isInteger(p) || p < 0 || p > 16) throw Error("Invalid precision")
  return (10 ** -p).toFixed(p)
}
function active(ok: boolean) {
  if (!ok) throw Error("Inactive instrument")
}
export async function feed(venue: Venue, { asset, market }: Query): Promise<Feed> {
  const perp = market === "perp"
  const symbol = `${asset}USDT`,
    pair = `${asset}-USDT`,
    xbt = asset === "BTC" ? "XBT" : asset
  const start = Date.now() - 26 * hour
  const quote = "USDT"
  switch (venue) {
    case "binance": {
      const c = perp ? new USDMClient(transport) : new MainClient(transport)
      const m = await c.getExchangeInfo({ symbol })
      const info = one(m.symbols, (x) => x.symbol === symbol)
      active(
        info.status === "TRADING" &&
          (!perp || ("contractType" in info && info.contractType === "PERPETUAL")),
      )
      const t = await c.get24hrChangeStatistics({ symbol })
      active(t.symbol === symbol)
      const filters = info.filters
      const price = filters.find((x) => x.filterType === "PRICE_FILTER")
      const lot = filters.find((x) => x.filterType === "LOT_SIZE")
      const cost = filters.find(
        (x) => x.filterType === "NOTIONAL" || x.filterType === "MIN_NOTIONAL",
      )
      return {
        symbol,
        quote,
        base: t.volume,
        turnover: t.quoteVolume,
        timestamp: t.closeTime,
        last: t.lastPrice,
        rules: {
          tick: price && "tickSize" in price ? price.tickSize : null,
          step: lot && "stepSize" in lot ? lot.stepSize : null,
          minQty: lot && "minQty" in lot ? lot.minQty : undefined,
          minCost: cost && "minNotional" in cost ? cost.minNotional : undefined,
          book: () => c.getOrderBook({ symbol, limit: 20 }),
        },
        candles: async () =>
          (await c.getKlines({ symbol, interval: "1h", limit: 26 })).map((k) => [k[0], k[5]]),
      }
    }
    case "bybit": {
      const c = new RestClientV5(transport)
      const category = perp ? "linear" : "spot"
      const m = await c.getInstrumentsInfo({ category, symbol })
      const info = one(m.result.list, (x) => x.symbol === symbol)
      const res = perp
        ? await c.getTickers({ category: "linear", symbol })
        : await c.getTickers({ category: "spot", symbol })
      const t = one(res.result.list, (x) => x.symbol === symbol)
      active(!res.retCode && !m.retCode && info.status === "Trading")
      const lot = info.lotSizeFilter
      return {
        symbol,
        quote,
        base: t.volume24h,
        turnover: t.turnover24h,
        last: t.lastPrice,
        timestamp: res.time,
        rules: {
          tick: info.priceFilter.tickSize,
          step: "basePrecision" in lot ? lot.basePrecision : null,
          minQty: lot.minOrderQty,
          minCost: "minOrderAmt" in lot ? lot.minOrderAmt : undefined,
          book: async () => {
            const b = await c.getOrderbook({ category, symbol, limit: 20 })
            active(!b.retCode && b.result.s === symbol)
            return { bids: b.result.b, asks: b.result.a, timestamp: b.result.ts }
          },
        },
        candles: async () =>
          (await c.getKline({ category, symbol, interval: "60", limit: 26 })).result.list.map(
            (k) => [k[0], k[5]],
          ),
      }
    }
    case "bitget": {
      const c = new RestClientV2(transport)
      const p = { symbol, productType: "USDT-FUTURES" as const }
      const m = perp ? await c.getFuturesContractConfig(p) : await c.getSpotSymbolInfo({ symbol })
      const info = one(m.data, (x) => x.symbol === symbol)
      const res = perp ? await c.getFuturesTicker(p) : await c.getSpotTicker({ symbol })
      const t = one(res.data, (x) => x.symbol === symbol)
      active(
        m.code === "00000" &&
          res.code === "00000" &&
          ("status" in info ? info.status === "online" : info.symbolStatus === "normal"),
      )
      return {
        symbol,
        quote,
        base: t.baseVolume,
        turnover: t.quoteVolume,
        last: t.lastPr,
        timestamp: t.ts,
        rules:
          "quantityPrecision" in info
            ? {
                tick: unit(info.pricePrecision),
                step: unit(info.quantityPrecision),
                minCost: info.minTradeUSDT,
                minQty: info.minTradeAmount,
                book: async () => {
                  const r = await c.getSpotOrderBookDepth({ symbol })
                  active(r.code === "00000")
                  return { ...r.data, timestamp: r.data.ts }
                },
              }
            : undefined,
        candles: async () =>
          (perp
            ? (await c.getFuturesCandles({ ...p, granularity: "1H" })).data
            : (await c.getSpotCandles({ symbol, granularity: "1h" })).data
          ).map((k) => [k[0], k[5]]),
      }
    }
    case "coinbase": {
      const c = new CBAdvancedTradeClient(transport)
      const product_id = asset + (perp ? "-PERP-INTX" : "-USD")
      const t = await c.getPublicProduct({ product_id })
      active(
        t.product_id === product_id &&
          !t.is_disabled &&
          !t.trading_disabled &&
          !t.cancel_only &&
          (t.quote_currency_id === "USD" || (perp && t.quote_currency_id === "USDC")),
      )
      return {
        symbol: product_id,
        quote: t.quote_currency_id === "USD" ? "USD" : "USDC",
        base: t.volume_24h,
        multiplier: perp ? positive(t.future_product_details?.contract_size) : undefined,
        last: t.price,
        rules: {
          tick: t.price_increment ?? t.quote_increment,
          step: t.base_increment,
          minQty: t.base_min_size,
          minCost: t.quote_min_size,
          book: async () => {
            const { pricebook: b } = await c.getPublicProductBook({ product_id, limit: 20 })
            active(b.product_id === product_id)
            return {
              timestamp: Date.parse(b.time),
              bids: b.bids.map((x) => [x.price, x.size]),
              asks: b.asks.map((x) => [x.price, x.size]),
            }
          },
        },
        candles: async () =>
          (
            await c.getPublicProductCandles({
              product_id,
              granularity: "ONE_HOUR",
              start: String(Math.floor(start / 1000)),
              end: String(Math.floor(Date.now() / 1000)),
            })
          ).candles.map((k) => [Number(k.start) * 1000, k.volume]),
      }
    }
    case "gateio": {
      const c = new Gate(transport)
      const id = `${asset}_USDT`
      if (perp) {
        const p = { settle: "usdt" as const, contract: id }
        const info = await c.getFuturesContract(p)
        active(info.name === id && !info.in_delisting)
        const t = one(await c.getFuturesTickers(p), (x) => x.contract === id)
        const multiplier = positive(info.quanto_multiplier)
        return {
          symbol: id,
          quote,
          base: t.volume_24h,
          multiplier,
          turnover: t.volume_24h_quote,
          last: t.last,
          candles: async () =>
            (await c.getFuturesCandles({ ...p, interval: "1h", limit: 26 })).map((k) => [
              k.t * 1000,
              k.v,
            ]),
        }
      }
      const p = { currency_pair: id }
      const info = await c.getSpotCurrencyPair(p)
      active(info.id === id && info.trade_status === "tradable")
      const t = one(await c.getSpotTicker(p), (x) => x.currency_pair === id)
      return {
        symbol: id,
        quote,
        base: t.base_volume,
        turnover: t.quote_volume,
        last: t.last,
        rules: {
          tick: unit(info.precision),
          step: unit(info.amount_precision),
          minQty: info.min_base_amount,
          minCost: info.min_quote_amount,
          book: async () => {
            const b = await c.getSpotOrderBook(p)
            return { ...b, timestamp: b.update }
          },
        },
        candles: async () =>
          (await c.getSpotCandles({ ...p, interval: "1h", limit: 26 }))
            .filter((k) => String(k[7]) === "true")
            .map((k) => [Number(k[0]) * 1000, k[6]]),
      }
    }
    case "kucoin": {
      if (perp) {
        const c = new KuFutures(transport)
        const p = { symbol: `${xbt}USDTM` }
        const { data: t } = await c.getSymbol(p)
        active(t.symbol === p.symbol && t.status === "Open" && !t.isInverse)
        return {
          ...p,
          quote,
          base: t.volumeOf24h,
          turnover: t.turnoverOf24h,
          last: t.markPrice,
          priceSource: "mark",
          candles: async () =>
            (await c.getKlines({ ...p, granularity: 60, from: start })).data.map((k) => [
              k[0],
              Number(k[5]) * positive(t.multiplier),
            ]),
        }
      }
      const c = new Kucoin(transport)
      const p = { symbol: pair }
      const { data: m } = await c.getSymbol(p)
      active(m.symbol === pair && m.enableTrading)
      const { data: t } = await c.get24hrStats(p)
      active(t.symbol === pair)
      return {
        ...p,
        quote,
        base: t.vol,
        turnover: t.volValue,
        timestamp: t.time,
        last: t.last,
        rules: {
          tick: m.priceIncrement,
          step: m.baseIncrement,
          minQty: m.baseMinSize,
          minCost: m.minFunds,
          book: async () => {
            const { data: b } = await c.getOrderBookLevel20(p)
            return { ...b, timestamp: b.time }
          },
        },
        candles: async () =>
          (await c.getKlines({ ...p, type: "1hour", startAt: Math.floor(start / 1000) })).data.map(
            (k) => [Number(k[0]) * 1000, k[5]],
          ),
      }
    }
    case "okx": {
      const c = new Okx(transport)
      const instId = perp ? `${pair}-SWAP` : pair
      const info = one(
        await c.getInstruments({ instType: perp ? "SWAP" : "SPOT", instId }),
        (x) => x.instId === instId,
      )
      active(info.state === "live" && (!perp || info.ctValCcy === asset))
      const t = one(await c.getTicker({ instId }), (x) => x.instId === instId)
      return {
        symbol: instId,
        quote,
        base: t.vol24h,
        multiplier: perp ? positive(info.ctVal) : undefined,
        turnover: perp ? undefined : t.volCcy24h,
        last: t.last,
        timestamp: t.ts,
        rules: {
          tick: info.tickSz,
          step: info.lotSz,
          minQty: info.minSz,
          book: async () => {
            const b = one(await c.getOrderBook({ instId, sz: "20" }))
            return { ...b, timestamp: b.ts }
          },
        },
        candles: async () =>
          (await c.getCandles({ instId, bar: "1H" }))
            .filter((k) => k[8] === "1")
            .map((k) => [k[0], k[5]]),
      }
    }
    case "htx": {
      if (perp) {
        const c = new HtxFutures(transport)
        const p = { contract_code: pair }
        const info = one(
          (await c.getLinearSwapContractInfo(p)).data,
          (x) => x.contract_code === pair,
        )
        active(info.contract_status === 1)
        const { tick: t } = await c.getLinearSwapTicker(p)
        return {
          symbol: pair,
          quote,
          base: t.vol,
          multiplier: positive(info.contract_size),
          last: t.close,
          turnover: t.trade_turnover,
          timestamp: t.ts,
          candles: async () =>
            (await c.getLinearSwapKlines({ ...p, period: "60min", size: 26 })).data.map((k) => [
              k.id * 1000,
              k.vol,
            ]),
        }
      }
      const c = new Htx(transport)
      const p = { symbol: symbol.toLowerCase() }
      const info = one((await c.getTradingSymbols()).data, (x) => x.sc === p.symbol)
      active(info.state === "online")
      const res = await c.getTicker(p)
      return {
        ...p,
        quote,
        base: res.tick.amount,
        turnover: res.tick.vol,
        last: res.tick.close,
        timestamp: res.ts,
        rules: {
          tick: unit(info.tpp),
          step: unit(info.tap),
          book: async () => {
            const b = await c.getMarketDepth({ ...p, type: "step0" })
            return { ...b.tick, timestamp: b.ts }
          },
        },
        candles: async () =>
          (await c.getKlines({ ...p, period: "60min", size: 26 })).data.map((k) => [
            k.id * 1000,
            k.amount,
          ]),
      }
    }
    case "kraken": {
      if (perp) {
        const c = new DerivativesClient(transport)
        const p = { symbol: `PF_${xbt}USD` }
        const info = one((await c.getInstruments()).instruments, (x) => x.symbol === p.symbol)
        active(info.tradeable)
        const { ticker: t } = await c.getTicker(p)
        active(t.symbol === p.symbol && t.tag === "perpetual")
        return {
          ...p,
          quote: "USD",
          base: t.vol24h,
          multiplier: positive(info.contractSize),
          turnover: t.volumeQuote,
          last: t.last,
          candles: async () =>
            (
              await c.getCandles({ ...p, tickType: "trade", resolution: "1h", count: 26 })
            ).candles.map((k) => [k.time, k.volume]),
        }
      }
      const c = new Kraken(transport)
      const p = { pair: `${xbt}USD` }
      const [id, info] = one(
        Object.entries((await c.getAssetPairs(p)).result),
        ([, x]) => x.altname === p.pair,
      )
      active(info.status === "online")
      const t = (await c.getTicker(p)).result[id]
      if (!t) throw Error("No ticker")
      return {
        symbol: p.pair,
        quote: "USD",
        base: t.v[1],
        last: t.p[1],
        priceSource: "24h VWAP",
        rules: {
          tick: info.tick_size ?? unit(info.pair_decimals),
          step: unit(info.lot_decimals),
          minQty: info.ordermin,
          minCost: info.costmin,
          book: async () => one(Object.values((await c.getOrderBook({ ...p, count: 20 })).result)),
        },
        candles: async () => {
          const data = (await c.getCandles({ ...p, interval: 60 })).result[id]
          if (!Array.isArray(data)) throw Error("No candles")
          return data.map((k) => [k[0] * 1000, k[6]])
        },
      }
    }
    case "hyperliquid": {
      const c = new Hyperliquid(transport)
      const candles = async (coin: string): Promise<[number, string][]> =>
        (await c.getCandles({ coin, interval: "1h", startTime: start })).map((k) => [k.t, k.v])
      if (perp) {
        const [m, ctx] = await c.getPerpAssetContexts()
        const info = one(m.universe, (x) => x.name === asset && !x.isDelisted)
        const t = ctx[m.universe.indexOf(info)]
        return {
          symbol: asset,
          quote: "USDC",
          base: t?.dayBaseVlm,
          turnover: t?.dayNtlVlm,
          last: t?.markPx,
          priceSource: "mark",
          candles: () => candles(asset),
        }
      }
      const [m, ctx] = await c.getSpotAssetContexts()
      const base = one(m.tokens, (x) => x.name === `U${asset}`)
      const usdc = one(m.tokens, (x) => x.name === "USDC")
      const pair = one(m.universe, (x) => x.tokens[0] === base.index && x.tokens[1] === usdc.index)
      const coin = pair.name
      active(coin === `@${pair.index}` || coin === `${base.name}/USDC`)
      const t = one(ctx, (x) => x.coin === coin)
      return {
        symbol: coin,
        quote: "USDC",
        base: t.dayBaseVlm,
        turnover: t.dayNtlVlm,
        last: t.markPx,
        priceSource: "mark",
        rules: {
          tick: unit(8 - base.szDecimals),
          step: unit(base.szDecimals),
          minCost: 10,
          book: async () => {
            const b = await c.getOrderBook({ coin })
            return {
              timestamp: b.time,
              bids: b.levels[0].map((x) => [x.px, x.sz]),
              asks: b.levels[1].map((x) => [x.px, x.sz]),
            }
          },
        },
        candles: () => candles(coin),
      }
    }
  }
}
