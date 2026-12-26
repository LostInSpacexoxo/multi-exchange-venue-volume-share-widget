#!/usr/bin/env node
import type { Asset, Market, Venue } from "./domain.js"
import { csv } from "./format.js"
import {
  cancelOwned,
  disclosure,
  embed,
  history,
  planOrder,
  serve,
  snapshot,
  type Theme,
} from "./index.js"

const help = `volume-share 0.1.0

  snapshot     [--asset BTC] [--market spot|perp]
  history      [--asset BTC] [--market spot|perp] [--hours 6]
  serve        [--port 8787]
  embed        [--origin http://127.0.0.1:8787] [--asset BTC] [--market spot|perp] [--theme light|dark]
  plan-order   --venue NAME --side buy|sell --usd AMOUNT [--asset BTC] [--live --confirm PLACE]
  cancel-owned --venue NAME --id JOURNAL_ID [--live --confirm CANCEL]

Assets BTC, ETH, SOL. Output --format table|json|csv.
Orders are spot limits, dry-run by default. Credentials only via environment.
${disclosure}`
const commands = new Map([
  ["snapshot", ["asset", "market"]],
  ["history", ["asset", "market", "hours"]],
  ["serve", ["port"]],
  ["embed", ["origin", "asset", "market", "theme"]],
  ["plan-order", ["asset", "venue", "usd", "side", "live", "confirm"]],
  ["cancel-owned", ["venue", "id", "live", "confirm"]],
])
async function main([command, ...args]: string[]) {
  if (!command || command === "--help" || command === "-h") {
    console.log(help)
    return
  }
  const allowed = commands.get(command)
  if (!allowed) throw Error("Unknown command. See --help")
  const flags: Record<string, string> = Object.create(null)
  if (args.includes("--live")) console.error(disclosure)
  while (args.length) {
    const flag = args.shift() ?? ""
    const k = flag.slice(2)
    if (!flag.startsWith("--") || (!allowed.includes(k) && k !== "format") || k in flags)
      throw Error("Unknown or duplicate option. See --help")
    const v = k === "live" ? "yes" : args.shift()
    if (!v || v.startsWith("--")) throw Error("Missing option value")
    flags[k] = v
  }
  const format = flags.format ?? "table"
  if (!["table", "json", "csv"].includes(format)) throw Error("Invalid output format")
  const query = {
    asset: (flags.asset ?? "BTC") as Asset,
    market: (flags.market ?? "spot") as Market,
  }
  const guard = { venue: flags.venue as Venue, live: flags.live === "yes", confirm: flags.confirm }
  function print(value: object, rows: Record<string, unknown>[] = [{ ...value }]) {
    if (format === "json") console.log(JSON.stringify(value, null, 2))
    else if (format === "csv") console.log(csv(rows))
    else
      console.table(
        rows.map((row) =>
          Object.fromEntries(
            Object.entries(row).map(([key, v]) => [
              key,
              v && typeof v === "object" ? JSON.stringify(v) : v,
            ]),
          ),
        ),
      )
  }
  switch (command) {
    case "snapshot": {
      const data = await snapshot(query)
      const { rows, ...metrics } = data
      if (format === "table") console.table([metrics])
      print(data, format === "csv" ? rows.map((row) => ({ ...metrics, ...row })) : rows)
      if (!data.covered) process.exitCode = 1
      break
    }
    case "history": {
      const result = await history(query, Number(flags.hours ?? 6))
      print(
        result,
        result.flatMap(({ rows, start, ...summary }) =>
          rows.map((r) => ({ ...summary, start: new Date(start).toISOString(), ...r })),
        ),
      )
      if (!result.some((h) => h.covered)) process.exitCode = 1
      break
    }
    case "serve": {
      const server = await serve(Number(flags.port ?? 8787))
      const address = server.address()
      if (address && typeof address !== "string") print({ url: `http://127.0.0.1:${address.port}` })
      break
    }
    case "embed": {
      const snippets = embed(
        flags.origin ?? "http://127.0.0.1:8787",
        query,
        flags.theme as Theme | undefined,
      )
      if (format === "table") console.log(Object.values(snippets).join("\n"))
      else print(snippets)
      break
    }
    case "plan-order":
      print(
        await planOrder({
          ...guard,
          asset: query.asset,
          side: flags.side as "buy" | "sell",
          usd: Number(flags.usd),
        }),
      )
      break
    case "cancel-owned":
      print(await cancelOwned({ ...guard, id: flags.id ?? "" }))
  }
}
main(process.argv.slice(2)).catch((error) => {
  console.error(error instanceof Error ? error.message : "Command failed")
  process.exitCode = 1
})
