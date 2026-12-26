import assert from "node:assert/strict"
import test from "node:test"
import { normalize, one, summarize } from "../dist/domain.js"
import { history, snapshot } from "../dist/market.js"
import { fixture, mock } from "./mock.js"

test("normalization and concentration", () => {
  const volume = normalize(
    { symbol: "BTC", quote: "USDC", base: 150, multiplier: 0.02, last: 4 },
    100,
  )
  assert.equal(volume.usd, 12)
  assert.match(volume.conversion, /USDC/)
  const row = { ...volume, venue: "okx", status: "ok" }
  const s = summarize([
    row,
    { ...row, venue: "binance", base: 1 },
    { venue: "htx", status: "stale" },
  ])
  assert.equal(s.hhi, 6250)
  assert.equal(s.topShare, 0.75)
  assert.equal(s.effectiveVenues, 1.6)
  assert.equal(s.covered, 2)
  assert.equal(summarize([{ ...row, base: 0 }]).effectiveVenues, null)
  for (const base of ["", null, undefined, NaN, -1, Infinity])
    assert.throws(() => normalize({ ...volume, base, last: 1 }, 100))
  assert.throws(() => one([row, row]))
})
for (const market of ["spot", "perp"])
  test(`ten keyless SDKs over HTTP, ${market}`, async (t) => {
    const calls = await mock(t, fixture)
    const data = await snapshot({ asset: "BTC", market })
    assert.deepEqual(
      data.rows.filter((r) => r.status !== "ok"),
      [],
    )
    assert.equal(data.totalBase, 100)
    assert.equal(data.totalUsd, 100000)
    assert.ok(calls.length >= 16)
    for (const c of calls) assert.ok(!c.headers.authorization && !c.query.has("signature"))
  })
test("stale, missing, duplicate and failed feeds are isolated", async (t) => {
  await mock(t, (c) => {
    const data = fixture(c)
    if (c.path.endsWith("24hr")) return { ...data, closeTime: 1 }
    if (c.path.endsWith("Ticker")) return {}
    if (c.path.endsWith("/spot/tickers")) return data.concat(data)
    if (c.path.includes("bybit") || c.path.includes("instruments-info")) return
    return data
  })
  const data = await snapshot()
  assert.equal(data.covered, 6)
  assert.equal(data.rows.find((r) => r.venue === "binance").status, "stale")
  assert.equal(data.totalBase, 60)
})
test("hourly comparison drops unfinished candles and preserves gaps", async (t) => {
  await mock(t, fixture)
  const result = await history(undefined, 2)
  assert.equal(result[0].rows[0].base, null)
  assert.equal(result[1].rows[0].base, 4)
  assert.equal(result[1].rows[0].share, 1)
})
