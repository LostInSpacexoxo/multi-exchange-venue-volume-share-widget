import { createHmac, randomUUID } from "node:crypto"
import { existsSync, mkdirSync } from "node:fs"
import { createRequire } from "node:module"
import { homedir } from "node:os"
import { join } from "node:path"
import type { DatabaseSync } from "node:sqlite"
import { hour, type Venue } from "./domain.js"

export const caps = { order: 100, hour: 250, day: 500, open: 3 } as const
// Only derived tags are persisted. Bind the remote ID to the original instrument
// and local reservation so a corrupted record cannot redirect a cancellation.
function tag(owner: string, ...fields: string[]) {
  return createHmac("sha256", owner).update(JSON.stringify(fields)).digest("hex")
}
function transaction<T>(fn: (db: DatabaseSync) => T) {
  const dir = join(homedir(), ".volume-share")
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const { DatabaseSync } = createRequire(import.meta.url)(
    "node:sqlite",
  ) as typeof import("node:sqlite")
  const db = new DatabaseSync(join(dir, "orders.sqlite"))
  try {
    db.exec(`PRAGMA busy_timeout=3000;
 PRAGMA synchronous=FULL;
 BEGIN IMMEDIATE;
 CREATE TABLE IF NOT EXISTS orders (
 id TEXT PRIMARY KEY, created INTEGER NOT NULL, owner TEXT NOT NULL, venue TEXT NOT NULL,
 symbol TEXT NOT NULL, cents INTEGER NOT NULL CHECK(cents BETWEEN 1 AND 10000),
 plan TEXT NOT NULL, state TEXT NOT NULL, remote TEXT, proof TEXT,
 UNIQUE(owner,venue,symbol,remote)
 );`)
    const value = fn(db)
    db.exec("COMMIT")
    return value
  } finally {
    db.close()
  }
}
interface Reservation {
  venue: Venue
  symbol: string
  notional: string
}
export function budget(plan: Reservation, cents: number, owner?: string) {
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents > caps.order * 100)
    throw Error("Per-order limit")
  const empty = { hour: 0, day: 0, open: 0 }
  if (!owner && !existsSync(join(homedir(), ".volume-share", "orders.sqlite")))
    return { used: empty, id: null }
  return transaction((db) => {
    const now = Date.now()
    const used = db
      .prepare(`SELECT
 COALESCE(SUM(CASE WHEN created>=? THEN cents ELSE 0 END),0) AS hour,
 COALESCE(SUM(CASE WHEN created>=? THEN cents ELSE 0 END),0) AS day,
 COUNT(CASE WHEN state NOT IN ('closed','filled') THEN 1 END) AS open
 FROM orders`)
      .get(now - hour, now - (now % (24 * hour))) as typeof empty
    if (used.hour + cents > caps.hour * 100) throw Error("Rolling hourly limit")
    if (used.day + cents > caps.day * 100) throw Error("UTC daily limit")
    if (used.open >= caps.open) throw Error("Open or pending order limit")
    const id = owner ? randomUUID() : null
    if (owner)
      db.prepare("INSERT INTO orders VALUES (?,?,?,?,?,?,?,'pending',NULL,NULL)").run(
        id,
        now,
        tag(owner),
        plan.venue,
        plan.symbol,
        cents,
        JSON.stringify(plan),
      )
    return { used: { hour: used.hour / 100, day: used.day / 100, open: used.open }, id }
  })
}
export function submitted(
  id: string,
  remote: string,
  filled: boolean,
  owner: string,
  venue: Venue,
  symbol: string,
) {
  transaction((db) => {
    const result = db
      .prepare(
        "UPDATE orders SET remote=?,state=?,proof=? WHERE id=? AND owner=? AND venue=? AND symbol=? AND state='pending'",
      )
      .run(
        remote,
        filled ? "filled" : "open",
        tag(owner, id, venue, symbol, remote),
        id,
        tag(owner),
        venue,
        symbol,
      )
    if (result.changes !== 1) throw Error("Reservation mismatch")
  })
}
export function owned(id: string, venue: Venue, owner?: string) {
  return transaction((db) => {
    const row = db
      .prepare("SELECT symbol,remote,proof FROM orders WHERE id=? AND venue=? AND state='open'")
      .get(id, venue)
    if (
      typeof row?.remote !== "string" ||
      typeof row.symbol !== "string" ||
      (owner && tag(owner, id, venue, row.symbol, row.remote) !== row.proof)
    )
      throw Error("No matching owned open order")
    if (owner) db.prepare("UPDATE orders SET state='cancelling' WHERE id=?").run(id)
    return { symbol: row.symbol, remote: row.remote }
  })
}
export function closed(id: string) {
  transaction((db) =>
    db.prepare("UPDATE orders SET state='closed' WHERE id=? AND state='cancelling'").run(id),
  )
}
