import { once } from "node:events"
import { readFileSync } from "node:fs"
import { createServer } from "node:http"
import { type Asset, freshness, type Market, type Query, validate } from "./domain.js"
import { type Snapshot, snapshot } from "./market.js"

export type Theme = "light" | "dark"
export function embed(
  base: string,
  query: Query = { asset: "BTC", market: "spot" },
  theme: Theme = "light",
) {
  validate(query)
  const url = new URL(base)
  if (
    !["https:", "http:"].includes(url.protocol) ||
    !/^[a-z0-9.:[\]-]+$/i.test(url.host) ||
    url.username ||
    url.password ||
    url.href !== `${url.origin}/` ||
    !["light", "dark"].includes(theme)
  )
    throw Error("Expected an HTTP(S) origin and light or dark theme")
  const { asset, market } = query
  return {
    script: `<script src="${url.origin}/widget.js" data-asset="${asset}" data-market="${market}" data-theme="${theme}"></script>`,
    iframe: `<iframe title="Venue volume share" width="100%" height="840" src="${url.origin}/?asset=${asset}&amp;market=${market}&amp;theme=${theme}"></iframe>`,
  }
}
export async function serve(port = 8787) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error("Invalid port")
  const widget = readFileSync(new URL("../public/widget.js", import.meta.url))
  const demo = readFileSync(new URL("../public/index.html", import.meta.url))
  const cache = new Map<string, { until: number; data: Promise<Snapshot> }>()
  const server = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*")
    res.setHeader("X-Content-Type-Options", "nosniff")
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
    )
    res.setHeader("Cache-Control", "no-store")
    const send = (code: number, type: string, body: string | Buffer) => {
      res.writeHead(code, { "Content-Type": `${type}; charset=utf-8` })
      res.end(body)
    }
    if (req.method !== "GET") return send(405, "text/plain", "GET only")
    try {
      const { pathname, searchParams: p } = new URL(req.url ?? "/", "http://localhost")
      if (pathname === "/widget.js") return send(200, "text/javascript", widget)
      if (pathname !== "/" && pathname !== "/api/snapshot")
        return send(404, "text/plain", "Not found")
      const allowed = pathname === "/" ? ["asset", "market", "theme"] : ["asset", "market"]
      if (
        [...p.keys()].some((k) => !allowed.includes(k) || p.getAll(k).length !== 1) ||
        !["light", "dark"].includes(p.get("theme") ?? "light")
      )
        throw Error()
      const query = {
        asset: (p.get("asset") ?? "BTC") as Asset,
        market: (p.get("market") ?? "spot") as Market,
      }
      validate(query)
      if (pathname === "/") return send(200, "text/html", demo)
      const key = query.asset + query.market
      let entry = cache.get(key)
      if (!entry || entry.until <= Date.now()) {
        entry = { until: Date.now() + 30000, data: snapshot(query) }
        cache.set(key, entry)
      }
      const data = await entry.data
      // A near-stale ticker must expire before the usual cache lifetime.
      for (const row of data.rows) {
        if (row.status === "ok") entry.until = Math.min(entry.until, row.observedAt + freshness)
      }
      send(200, "application/json", JSON.stringify(data))
    } catch {
      send(400, "text/plain", "Invalid request")
    }
  })
  server.listen(port, "127.0.0.1")
  await once(server, "listening")
  return server
}
