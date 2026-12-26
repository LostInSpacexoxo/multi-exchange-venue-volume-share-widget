import {
  amount,
  freshness,
  hour,
  normalize,
  positive,
  type Query,
  type Row,
  summarize,
  validate,
  venues,
} from "./domain.js"
import { feed } from "./feeds.js"

export async function snapshot(query: Query = { asset: "BTC", market: "spot" }) {
  validate(query)
  const rows = await Promise.all(
    venues.map(async (venue): Promise<Row> => {
      try {
        const data = await feed(venue, query)
        const now = Date.now()
        const volume = normalize(data, now)
        if (now - volume.observedAt > freshness)
          return { venue, status: "stale", observedAt: volume.observedAt }
        return { venue, status: "ok", ...volume }
      } catch {
        return { venue, status: "unavailable" }
      }
    }),
  )
  const asOf = Date.now()
  return {
    asset: query.asset,
    market: query.market,
    asOf,
    ...summarize(
      rows.map((r) =>
        r.status === "ok" && asOf - r.observedAt > freshness
          ? { venue: r.venue, status: "stale", observedAt: r.observedAt }
          : r,
      ),
    ),
  }
}
export type Snapshot = Awaited<ReturnType<typeof snapshot>>

export async function history(query: Query = { asset: "BTC", market: "spot" }, hours = 6) {
  validate(query)
  if (!Number.isInteger(hours) || hours < 1 || hours > 24) throw Error("Hours must be 1–24")
  const end = Math.floor(Date.now() / hour) * hour
  const series = await Promise.all(
    venues.map(async (venue) => {
      const values = new Map<number, number | null>()
      try {
        const data = await feed(venue, query)
        for (const [rawTime, rawVolume] of await data.candles()) {
          const time = Number(rawTime)
          if (time % hour !== 0 || time >= end || time < end - hours * hour) continue
          try {
            values.set(
              time,
              values.has(time) ? null : amount(amount(rawVolume) * positive(data.multiplier ?? 1)),
            )
          } catch {
            values.set(time, null)
          }
        }
      } catch {
        values.clear()
      }
      return { venue, values }
    }),
  )
  return Array.from({ length: hours }, (_, i) => {
    const start = end - (hours - i) * hour
    const totalBase = series.reduce((s, r) => s + (r.values.get(start) ?? 0), 0)
    const rows = series.map(({ venue, values }) => {
      const base = values.get(start) ?? null
      return { venue, base, share: base === null ? null : totalBase ? base / totalBase : 0 }
    })
    return {
      asset: query.asset,
      market: query.market,
      start,
      totalBase,
      covered: rows.filter((r) => r.base !== null).length,
      rows,
    }
  })
}
