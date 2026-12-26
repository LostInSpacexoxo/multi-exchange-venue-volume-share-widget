export const venues = [
  "binance",
  "bybit",
  "bitget",
  "coinbase",
  "gateio",
  "kucoin",
  "okx",
  "htx",
  "kraken",
  "hyperliquid",
] as const
export type Venue = (typeof venues)[number]
export const assets = ["BTC", "ETH", "SOL"] as const
export type Asset = (typeof assets)[number]
export type Market = "spot" | "perp"
export interface Query {
  asset: Asset
  market: Market
}
export const hour = 3600000
export const freshness = 120000

export function validate(q: Query) {
  if (!assets.includes(q.asset) || !["spot", "perp"].includes(q.market))
    throw Error("Expected BTC, ETH or SOL and spot or perp")
}
export function amount(v: unknown) {
  if (typeof v !== "number" && (typeof v !== "string" || !/^\d+(\.\d+)?([Ee][+-]?\d+)?$/.test(v)))
    throw Error("Missing field")
  const n = Number(v)
  if (!Number.isFinite(n) || n < 0) throw Error("Invalid number")
  return n
}
export function positive(v: unknown) {
  const n = amount(v)
  if (!n) throw Error("Expected positive value")
  return n
}
export function one<T extends unknown[]>(rows: T, matches: (x: T[number]) => boolean = () => true) {
  const found = rows.filter(matches)
  if (found.length !== 1) throw Error("Missing or duplicate instrument")
  return found[0] as T[number]
}

export interface Observation {
  symbol: string
  quote: "USD" | "USDT" | "USDC"
  base: unknown
  turnover?: unknown
  last?: unknown
  priceSource?: "mark" | "24h VWAP"
  timestamp?: unknown
  multiplier?: number
}
export function normalize(o: Observation, now: number) {
  const observedAt = o.timestamp === undefined ? now : positive(o.timestamp)
  if (observedAt > now + 30000) throw Error("Invalid timestamp")
  const base = amount(amount(o.base) * positive(o.multiplier ?? 1))
  const estimated = o.turnover == null || o.turnover === ""
  const usd = estimated ? (base === 0 ? 0 : amount(base * positive(o.last))) : amount(o.turnover)
  if ((base === 0) !== (usd === 0)) throw Error("Inconsistent turnover")
  return {
    symbol: o.symbol,
    quote: o.quote,
    base,
    usd,
    observedAt,
    conversion: [
      o.multiplier ? `contracts × ${o.multiplier}` : "base units",
      estimated ? `base × ${o.priceSource ?? "last"}` : "reported turnover",
      o.quote === "USD" ? "USD" : `${o.quote} ≈ USD at 1:1`,
    ].join(", "),
  }
}
export type Volume = ReturnType<typeof normalize>
export type Row = { venue: Venue } & (
  | ({ status: "ok" } & Volume)
  | { status: "stale" | "unavailable"; observedAt?: number }
)
export function summarize(rows: Row[]) {
  const valid = rows
    .filter((r) => r.status === "ok")
    .sort((a, b) => b.base - a.base || a.venue.localeCompare(b.venue))
  const totalBase = amount(valid.reduce((s, r) => s + r.base, 0))
  const totalUsd = amount(valid.reduce((s, r) => s + r.usd, 0))
  const ranked = valid.map((r, i) => ({
    ...r,
    rank: i + 1,
    share: totalBase ? r.base / totalBase : 0,
  }))
  const h = ranked.reduce((sum, r) => sum + r.share ** 2, 0)
  return {
    covered: valid.length,
    expected: rows.length,
    totalBase,
    totalUsd,
    hhi: h * 10000,
    effectiveVenues: h ? 1 / h : null,
    topShare: ranked[0]?.share ?? 0,
    rows: [...ranked, ...rows.filter((r) => r.status !== "ok")],
  }
}
