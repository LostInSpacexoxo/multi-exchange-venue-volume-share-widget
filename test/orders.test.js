import assert from "node:assert/strict"
import { generateKeyPairSync, randomBytes } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { venues } from "../dist/domain.js"
import { cancelOwned, planOrder } from "../dist/orders.js"
import { fixture, mock } from "./mock.js"

function setup(t, venue) {
  process.argv.push("--live")
  t.after(() => {
    process.argv.pop()
  })
  const home = mkdtempSync(join(tmpdir(), "volume-test-"))
  process.env.HOME = home
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const prefix = venue.toUpperCase()
  process.env[`${prefix}_API_KEY`] = randomBytes(16).toString("hex")
  process.env[`${prefix}_API_SECRET`] =
    venue === "coinbase"
      ? generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({
          format: "pem",
          type: "sec1",
        })
      : randomBytes(32).toString("base64")
  process.env[`${prefix}_PASSPHRASE`] = randomBytes(12).toString("hex")
  process.env[`${prefix}_ACCOUNT_ID`] = "123"
  process.env[`${prefix}_PRIVATE_KEY`] = `0x${randomBytes(32).toString("hex")}`
  return { venue, asset: "BTC", side: "buy", usd: 50, live: true, confirm: "PLACE" }
}
function response(c, venue) {
  const data = c.method === "GET" || c.path === "/info" ? fixture(c, venue) : undefined
  if (data) return data
  if (c.path === "/info") {
    const { type } = JSON.parse(c.body)
    if (type === "userRole") return { role: "user" }
    if (type === "maxBuilderFee") return 100
    if (type === "allPerpMetas") return [{ universe: [{ name: "BTC", szDecimals: 5 }] }]
    if (type === "perpDexs") return [null]
  }
  if (c.path === "/exchange") {
    const { action } = JSON.parse(c.body)
    if (action.type === "cancel")
      return { status: "ok", response: { type: "cancel", data: { statuses: ["success"] } } }
    return {
      status: "ok",
      response:
        action.type === "order"
          ? { type: "order", data: { statuses: [{ resting: { oid: 123 } }] } }
          : { type: "default" },
    }
  }
  if (venue === "coinbase")
    return {
      success: true,
      success_response: { order_id: "123" },
      results: [{ success: true, order_id: "123" }],
    }
  if (venue === "kraken") return { error: [], result: { txid: ["123"], count: 1 } }
  return {
    orderId: 123,
    order_id: "123",
    id: "123",
    code: venue === "okx" ? "0" : venue === "kucoin" ? "200000" : "00000",
    msg: "",
    retCode: 0,
    result: { orderId: "123", txid: ["123"] },
    data:
      venue === "okx"
        ? [{ ordId: "123", sCode: "0" }]
        : venue === "htx"
          ? "123"
          : { orderId: "123" },
    status:
      venue === "htx"
        ? "ok"
        : c.method === "DELETE"
          ? venue === "binance"
            ? "CANCELED"
            : "cancelled"
          : "PARTIALLY_FILLED",
    success: true,
    success_response: { order_id: "123" },
    error: [],
  }
}
for (const venue of venues)
  test(`signed HTTP ${venue}`, async (t) => {
    const req = setup(t, venue)
    const calls = await mock(t, (c) => response(c, venue))
    const result = await planOrder(req)
    assert.equal(result.state, "open")
    const c = calls.at(-1),
      h = c.headers
    const data = c.body.startsWith("{")
      ? JSON.parse(c.body)
      : Object.fromEntries(new URLSearchParams(c.body))
    switch (venue) {
      case "binance":
        assert.ok(c.query.has("signature"))
        assert.match(c.query.get("newClientOrderId"), /^x-C5MUFJUJ/)
        break
      case "bitget":
        assert.ok(h["access-sign"])
        assert.equal(h["x-channel-api-code"], "hbnni")
        break
      case "bybit":
        assert.ok(h["x-bapi-sign"])
        assert.equal(h["x-referer"], "bybitapinode")
        break
      case "kraken":
        assert.ok(h["api-sign"])
        assert.equal(data.broker, "AA56 N84G TOOP ELJQ")
        break
      case "htx":
        assert.ok(c.query.has("Signature"))
        assert.equal(data.channel_code, "AA8568bd0c")
        assert.match(data["client-order-id"], /^AA8568bd0c/)
        break
      case "gateio":
        assert.ok(h.sign)
        assert.equal(h["x-gate-channel-id"], "gateapinode")
        break
      case "okx":
        assert.ok(h["ok-access-sign"])
        assert.equal(data.tag, "159881cb7207BCDE")
        break
      case "kucoin":
        assert.ok(h["kc-api-sign"] && h["kc-api-partner-sign"])
        assert.equal(h["kc-api-partner"], "NODESDK")
        break
      case "coinbase":
        assert.match(h.authorization, /^Bearer /)
        assert.match(data.client_order_id, /^cbnode/)
        assert.match(h["user-agent"], /^cbnode\//)
        break
      case "hyperliquid": {
        const signed = calls.filter((x) => x.path === "/exchange").map((x) => JSON.parse(x.body))
        assert.ok(signed.every((x) => x.signature.r && x.signature.s))
        assert.equal(signed.find((x) => x.action.type === "setReferrer").action.code, "SIEBLY")
        assert.deepEqual(signed.find((x) => x.action.type === "order").action.builder, {
          b: "0x72f1ad41b790228c4bc4c08eb1e007bf6e4448c2",
          f: 100,
        })
      }
    }
    const count = calls.length
    const cancel = await cancelOwned({ venue, id: result.id, live: true, confirm: "CANCEL" })
    assert.ok(["closed", "cancelling"].includes(cancel.state))
    const sent = calls
      .slice(count)
      .find(
        (x) =>
          x.path !== "/info" &&
          (x.path !== "/exchange" || JSON.parse(x.body).action.type === "cancel"),
      )
    assert.ok([sent.path, sent.body, sent.query.toString()].some((x) => x.includes("123")))
  })

test("dry run, confirmation and market safeguards", async (t) => {
  const req = setup(t, "binance")
  const depth = { bids: [["1000.09", "1"]], asks: [["1000.12", "1"]] }
  const calls = await mock(t, (c) => (c.path.endsWith("depth") ? depth : fixture(c)))
  const dry = await planOrder({ ...req, live: undefined, usd: 50.99 })
  assert.equal(dry.state, "dry-run")
  assert.equal(dry.price, "1000")
  assert.equal(dry.quantity, "0.05")
  assert.equal(dry.notional, "50")
  await assert.rejects(planOrder({ ...req, confirm: undefined }), /confirm/)
  await assert.rejects(planOrder({ ...req, usd: 101 }), /100/)
  await assert.rejects(planOrder({ ...req, venue: "kucoin" }), /top-three/)
  depth.asks = [["1000.20", "0.001"]]
  await assert.rejects(planOrder(req), /liquidity/)
  depth.asks = [["1500", "1"]]
  await assert.rejects(planOrder(req), /spread/)
  assert.ok(calls.every((c) => c.method === "GET" || c.path === "/info"))
})
test("partial fill remains owned, guarded cancellation retains spent budget", async (t) => {
  const req = setup(t, "binance")
  const calls = await mock(t, (c) =>
    c.method === "DELETE" ? { orderId: 123, status: "CANCELED" } : response(c, "binance"),
  )
  const { id } = await planOrder(req)
  const cancel = { venue: req.venue, id, live: true, confirm: "CANCEL" }
  const count = calls.length
  assert.equal((await cancelOwned({ ...cancel, live: false })).state, "dry-run")
  await assert.rejects(cancelOwned({ ...cancel, id: "unrelated" }))
  const key = process.env.BINANCE_API_KEY
  process.env.BINANCE_API_KEY = randomBytes(16).toString("hex")
  await assert.rejects(cancelOwned(cancel), /owned/)
  process.env.BINANCE_API_KEY = key
  assert.equal(calls.length, count)
  assert.equal((await cancelOwned(cancel)).state, "closed")
  assert.equal(calls.at(-1).query.get("orderId"), "123")
  assert.ok(calls.at(-1).query.has("signature"))
  await assert.rejects(cancelOwned(cancel))
  assert.equal((await planOrder({ ...req, live: false })).used.hour, 50)
})
test("ambiguous responses count against open slots without retries", async (t) => {
  const req = setup(t, "binance")
  const calls = await mock(t, (c) => fixture(c))
  for (let i = 0; i < 3; i++) await assert.rejects(planOrder(req), /uncertain/)
  await assert.rejects(planOrder(req), /pending order limit/)
  assert.equal(calls.filter((c) => c.path.endsWith("/order")).length, 3)
})
test("rolling hour and UTC day include closed and ambiguous reservations", async (t) => {
  const { budget } = await import("../dist/journal.js")
  const plan = { ...setup(t, "binance"), symbol: "BTCUSDT", notional: "100" }
  const start = Date.UTC(2026, 1, 1, 20)
  let now = start
  t.mock.method(Date, "now", () => now)
  const reserve = () => budget(plan, 10000, "owner")
  const { submitted } = await import("../dist/journal.js")
  for (let i = 0; i < 2; i++)
    submitted(reserve().id, String(i), true, "owner", plan.venue, plan.symbol)
  assert.throws(reserve, /hourly/)
  now += 3600001
  for (let i = 2; i < 4; i++)
    submitted(reserve().id, String(i), true, "owner", plan.venue, plan.symbol)
  now += 3600001
  reserve()
  assert.throws(reserve, /daily/)
  now = start + 4 * 3600000
  assert.equal(reserve().used.day, 0)
})

test("ESM live execution requires process opt-in", async () => {
  await assert.rejects(
    planOrder({
      asset: "BTC",
      side: "buy",
      venue: "binance",
      usd: 20,
      live: true,
      confirm: "PLACE",
    }),
    /startup/,
  )
})
test("Hyperliquid fee approval is preserved when not previously approved", async (t) => {
  const req = setup(t, "hyperliquid")
  const calls = await mock(t, (c) =>
    c.path === "/info" && JSON.parse(c.body).type === "maxBuilderFee" ? 0 : response(c, req.venue),
  )
  await planOrder(req)
  const approval = calls
    .filter((c) => c.path === "/exchange")
    .map((c) => JSON.parse(c.body))
    .find((x) => x.action.type === "approveBuilderFee")
  assert.equal(approval.action.maxFeeRate, "0.1%")
  assert.ok(approval.signature.r)
})

test("a changed exchange ID cannot redirect cancellation", async (t) => {
  const req = setup(t, "binance")
  const calls = await mock(t, (c) => response(c, "binance"))
  const { id } = await planOrder(req)
  const { DatabaseSync } = await import("node:sqlite")
  const db = new DatabaseSync(join(process.env.HOME, ".volume-share", "orders.sqlite"))
  db.prepare("UPDATE orders SET remote=? WHERE id=?").run("456", id)
  db.close()
  const before = calls.length
  await assert.rejects(
    cancelOwned({ id, venue: "binance", live: true, confirm: "CANCEL" }),
    /owned/,
  )
  assert.equal(calls.length, before)
})
