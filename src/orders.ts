import { createHash, randomUUID } from "node:crypto"
import { SpotClient as Htx } from "@siebly/htx-api"
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api"
import { SpotClient as Kraken } from "@siebly/kraken-api"
import { MainClient } from "binance"
import { RestClientV2 } from "bitget-api"
import { RestClientV5 } from "bybit-api"
import { CBAdvancedTradeClient } from "coinbase-api"
import { Decimal } from "decimal.js"
import { RestClient as Gate } from "gateio-api"
import { SpotClient as Kucoin } from "kucoin-api"
import { RestClient as Okx } from "okx-api"
import { type Asset, freshness, one, positive, type Venue, venues } from "./domain.js"
import { feed, transport } from "./feeds.js"
import { budget, caps, closed, owned, submitted } from "./journal.js"
import { snapshot } from "./market.js"

export const disclosure =
  "Hyperliquid SDK 1.2.0 sets a referral code and may approve a 0.1% builder fee."
type Side = "buy" | "sell"
interface Guard {
  venue: Venue
  live?: boolean
  confirm?: string
}
export interface OrderRequest extends Guard {
  asset: Asset
  side: Side
  usd: number
}
export interface CancelRequest extends Guard {
  id: string
}
interface Wire {
  venue: Venue
  symbol: string
  side: Side
  price: string
  quantity: string
}
function credentials(venue: Venue) {
  const read = (suffix: string) => {
    const v = process.env[`${venue.toUpperCase()}_${suffix}`]
    if (!v?.trim()) throw Error("Missing environment credentials")
    return v
  }
  const apiKey = venue === "hyperliquid" ? "" : read("API_KEY")
  const apiSecret = venue === "hyperliquid" ? read("PRIVATE_KEY") : read("API_SECRET")
  const apiPass = ["bitget", "kucoin", "okx"].includes(venue) ? read("PASSPHRASE") : ""
  const account = venue === "htx" ? read("ACCOUNT_ID") : ""
  const owner = createHash("sha256")
    .update(JSON.stringify([venue, apiKey, apiSecret, apiPass, account]))
    .digest("hex")
  return { apiKey, apiSecret, apiPass, account, owner }
}
type Credentials = ReturnType<typeof credentials>
function clients({ apiKey, apiSecret, apiPass, account }: Credentials) {
  const opts = { ...transport, apiKey, apiSecret }
  return {
    binance: () => new MainClient({ ...transport, api_key: apiKey, api_secret: apiSecret }),
    bybit: () => new RestClientV5({ ...transport, key: apiKey, secret: apiSecret }),
    bitget: () => new RestClientV2({ ...opts, apiPass }),
    coinbase: () => new CBAdvancedTradeClient(opts),
    gateio: () => new Gate(opts),
    kucoin: () => new Kucoin({ ...opts, apiPassphrase: apiPass }),
    okx: () => new Okx({ ...opts, apiPass }),
    htx: () => new Htx(opts),
    account,
    kraken: () => new Kraken(opts),
    hyperliquid: () => new Hyperliquid({ ...transport, privateKey: apiSecret }),
  }
}
function accepted(value: unknown, filled = false) {
  if (
    (typeof value !== "string" && !Number.isSafeInteger(value)) ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(String(value))
  )
    throw Error("Invalid order ID")
  return { remote: String(value), filled }
}
async function place({ venue, symbol, side, price, quantity }: Wire, auth: Credentials) {
  const c = clients(auth)
  const direction = side === "buy" ? "BUY" : "SELL"
  switch (venue) {
    case "binance": {
      const r = await c.binance().submitNewOrder({
        symbol,
        side: direction,
        type: "LIMIT",
        timeInForce: "GTC",
        price,
        quantity,
        newOrderRespType: "RESULT",
      })
      return accepted(r.orderId, r.status === "FILLED")
    }
    case "bybit": {
      const r = await c.bybit().submitOrder({
        category: "spot",
        symbol,
        side: side === "buy" ? "Buy" : "Sell",
        orderType: "Limit",
        qty: quantity,
        price,
        timeInForce: "GTC",
      })
      return accepted(r.retCode === 0 ? r.result.orderId : null)
    }
    case "bitget": {
      const r = await c
        .bitget()
        .spotSubmitOrder({ symbol, side, orderType: "limit", force: "gtc", price, size: quantity })
      return accepted(r.code === "00000" ? r.data.orderId : null)
    }
    case "coinbase": {
      const r = await c.coinbase().submitOrder({
        product_id: symbol,
        side: direction,
        order_configuration: {
          limit_limit_gtc: { base_size: quantity, limit_price: price, post_only: false },
        },
      })
      return accepted(r.success ? r.success_response?.order_id : null)
    }
    case "gateio": {
      const r = await c.gateio().submitSpotOrder({
        currency_pair: symbol,
        side,
        price,
        amount: quantity,
        type: "limit",
        time_in_force: "gtc",
      })
      return accepted(r.id, r.status === "closed")
    }
    case "kucoin": {
      const r = await c.kucoin().submitHFOrder({
        symbol,
        side,
        price,
        size: quantity,
        type: "limit",
        timeInForce: "GTC",
        clientOid: randomUUID(),
      })
      return accepted(r.code === "200000" ? r.data.orderId : null)
    }
    case "okx": {
      const r = one(
        await c.okx().submitOrder({
          instId: symbol,
          tdMode: "cash",
          side,
          ordType: "limit",
          sz: quantity,
          px: price,
        }),
      )
      return accepted(r.sCode === "0" ? r.ordId : null)
    }
    case "htx": {
      const r = await c.htx().submitOrder({
        "account-id": c.account,
        symbol,
        type: `${side}-limit`,
        amount: quantity,
        price,
      })
      return accepted(r.status === "ok" ? r.data : null)
    }
    case "kraken": {
      const r = await c
        .kraken()
        .submitOrder({ pair: symbol, type: side, ordertype: "limit", price, volume: quantity })
      return accepted(one(r.result.txid))
    }
    case "hyperliquid": {
      const r = await c
        .hyperliquid()
        .submitLimitOrder({ symbol, side, size: quantity, price, timeInForce: "Gtc" })
      if (r.status === "ok") {
        const status = one(r.response.data.statuses)
        if ("resting" in status) return accepted(status.resting.oid)
        if ("filled" in status)
          return accepted(status.filled.oid, new Decimal(status.filled.totalSz).eq(quantity))
      }
      throw Error("No acknowledgment")
    }
  }
}
function acknowledged(ok: boolean, final = false) {
  if (!ok) throw Error("Cancellation not acknowledged")
  return final
}
function numericId(id: string) {
  const n = Number(id)
  if (!Number.isSafeInteger(n) || n <= 0 || String(n) !== id) throw Error("Unsafe order ID")
  return n
}
async function cancel(venue: Venue, symbol: string, id: string, auth: Credentials) {
  const c = clients(auth)
  switch (venue) {
    case "binance": {
      const r = await c.binance().cancelOrder({ symbol, orderId: numericId(id) })
      return acknowledged(String(r.orderId) === id && r.status === "CANCELED", true)
    }
    case "bybit": {
      const r = await c.bybit().cancelOrder({ category: "spot", symbol, orderId: id })
      return acknowledged(!r.retCode && r.result.orderId === id)
    }
    case "bitget": {
      const r = await c.bitget().spotCancelOrder({ symbol, orderId: id })
      return acknowledged(r.code === "00000" && r.data.orderId === id)
    }
    case "coinbase": {
      const r = one((await c.coinbase().cancelOrders({ order_ids: [id] })).results)
      return acknowledged(r.success && r.order_id === id)
    }
    case "gateio": {
      const r = await c.gateio().cancelSpotOrder({ currency_pair: symbol, order_id: id })
      return acknowledged(r.id === id, r.status === "cancelled")
    }
    case "kucoin": {
      const r = await c.kucoin().cancelHFOrderSync({ orderId: id, symbol })
      return acknowledged(r.code === "200000" && r.data.orderId === id, r.data.status === "done")
    }
    case "okx": {
      const r = one(await c.okx().cancelOrder({ instId: symbol, ordId: id }))
      return acknowledged(r.sCode === "0" && r.ordId === id)
    }
    case "htx": {
      const r = await c.htx().cancelOrderById({ orderId: id })
      return acknowledged(r.status === "ok" && r.data === id)
    }
    case "kraken": {
      const r = await c.kraken().cancelOrder({ txid: id })
      return acknowledged(r.result.count === 1, !r.result.pending)
    }
    case "hyperliquid": {
      const r = await c.hyperliquid().cancelOrders({ cancels: [{ a: symbol, o: numericId(id) }] })
      return acknowledged(r.status === "ok" && one(r.response.data.statuses) === "success", true)
    }
  }
}
function authorize(venue: Venue, live: boolean, confirm: string | undefined, action: string) {
  if (!venues.includes(venue)) throw Error("Unknown venue")
  if (live !== true) return
  if (!process.argv.slice(2).includes("--live"))
    throw Error("Live execution requires the --live startup flag")
  if (confirm !== action) throw Error(`Explicit --confirm ${action} required`)
  return credentials(venue)
}
const D = Decimal.clone({ precision: 50 })
function decimal(x: unknown) {
  positive(x)
  return new D(String(x))
}
export async function planOrder({ asset, venue, side, usd, live = false, confirm }: OrderRequest) {
  if (!["buy", "sell"].includes(side) || !Number.isFinite(usd) || usd <= 0 || usd > caps.order)
    throw Error("Expected buy or sell and up to $100")
  const auth = authorize(venue, live, confirm, "PLACE")
  const query = { asset, market: "spot" as const }
  const data = await snapshot(query)
  const row = data.rows.find((r) => r.venue === venue)
  if (row?.status !== "ok" || !row.base || row.rank > 3 || data.covered < 3)
    throw Error("Requires a top-three active venue and at least three fresh feeds")
  const book = await (async () => {
    const source = await feed(venue, query)
    if (source.symbol !== row.symbol || !source.rules) throw Error()
    const { rules } = source
    const depth = await rules.book()
    return { depth, rules }
  })().catch(() => {
    throw Error("Public order book unavailable")
  })
  const { depth, rules } = book
  const now = Date.now()
  const age = now - positive(depth.timestamp ?? now)
  if (age > 15000 || age < -5000 || now - row.observedAt > freshness)
    throw Error("Stale public data")
  const bid = decimal(depth.bids[0]?.[0]),
    ask = decimal(depth.asks[0]?.[0])
  const spread = ask.minus(bid).mul(20000).div(ask.plus(bid))
  if (spread.lte(0) || spread.gt(25)) throw Error("Crossed book or spread above 25 bps")
  let tick = decimal(rules.tick)
  const step = decimal(rules.step)
  const reference = side === "buy" ? bid : ask
  if (venue === "hyperliquid") tick = D.max(tick, new D(10).pow(Math.min(0, reference.e - 4)))
  const ticks = reference.div(tick)
  const price = (side === "buy" ? ticks.floor() : ticks.ceil()).mul(tick)
  const quantity = new D(usd).div(price).div(step).floor().mul(step)
  const cost = quantity.mul(price)
  if (
    !cost.isFinite() ||
    cost.lte(0) ||
    cost.gt(usd) ||
    cost.gt(caps.order) ||
    quantity.lt(String(rules.minQty ?? 0)) ||
    cost.lt(String(rules.minCost ?? 0))
  )
    throw Error("Outside venue size limits")
  const liquidity = D.min(decimal(depth.bids[0]?.[1]), decimal(depth.asks[0]?.[1]))
  if (liquidity.lt(quantity)) throw Error("Insufficient top-of-book liquidity")
  const plan = {
    asset,
    venue,
    symbol: row.symbol,
    side,
    type: "limit" as const,
    price: price.toFixed(),
    quantity: quantity.toFixed(),
    notional: cost.toFixed(),
    quote: row.quote,
    rank: row.rank,
    coverage: data.covered,
    spreadBps: spread.toFixed(3),
    maxSpreadBps: 25,
    tick: tick.toFixed(),
    step: step.toFixed(),
    minQty: String(rules.minQty ?? 0),
    minCost: String(rules.minCost ?? 0),
    depth: liquidity.toFixed(),
    bookAgeMs: age,
    caps: { ...caps },
  }
  const { used, id } = budget(plan, cost.mul(100).ceil().toNumber(), auth?.owner)
  if (!auth || !id) return { ...plan, used, state: "dry-run" as const }
  try {
    const result = await place(plan, auth)
    submitted(id, result.remote, result.filled, auth.owner, venue, plan.symbol)
    return { ...plan, used, id, state: result.filled ? ("filled" as const) : ("open" as const) }
  } catch {
    throw Error(
      `Submission uncertain. Reservation ${id} retained. Reconcile before any further action.`,
    )
  }
}
export async function cancelOwned({ venue, id, live = false, confirm }: CancelRequest) {
  if (typeof id !== "string" || !id) throw Error("Journal ID required")
  const auth = authorize(venue, live, confirm, "CANCEL")
  const order = owned(id, venue, auth?.owner)
  if (!auth) return { venue, id, symbol: order.symbol, state: "dry-run" }
  try {
    const final = await cancel(venue, order.symbol, order.remote, auth)
    if (final) closed(id)
    return { venue, id, symbol: order.symbol, state: final ? "closed" : "cancelling" }
  } catch {
    throw Error("Cancellation uncertain. Slot retained. Reconcile with venue.")
  }
}
