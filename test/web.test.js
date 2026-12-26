import assert from "node:assert/strict"
import test from "node:test"
import { setTimeout as delay } from "node:timers/promises"
import { JSDOM } from "jsdom"
import { embed, serve } from "../dist/index.js"
import { fixture, mock } from "./mock.js"

async function app(t) {
  const calls = await mock(t, fixture)
  const server = await serve(0)
  t.after(() => server.close())
  assert.equal(server.address().address, "127.0.0.1")
  return { base: `http://127.0.0.1:${server.address().port}`, calls }
}
test("cached public endpoint validates query and has no trading routes", async (t) => {
  const { base, calls } = await app(t)
  for (const path of [
    "/api/snapshot?asset=foo",
    "/api/snapshot?market=options",
    "/api/snapshot?x=y",
    "/api/snapshot?asset=BTC&asset=ETH",
  ]) {
    assert.equal((await fetch(base + path)).status, 400)
  }
  assert.equal((await fetch(`${base}/plan-order`)).status, 404)
  assert.equal((await fetch(`${base}/api/snapshot`, { method: "POST" })).status, 405)
  assert.equal(calls.length, 0)
  const get = () => fetch(`${base}/api/snapshot`).then((r) => r.json())
  const [first, again] = await Promise.all([get(), get()])
  assert.equal(first.covered, 10)
  assert.deepEqual(first, again)
  const count = calls.length
  assert.deepEqual(await get(), first)
  assert.equal(calls.length, count)
  assert.throws(() => embed("javascript:alert(1)"))
})
async function until(fn) {
  for (let i = 0; i < 100; i++) {
    if (fn()) return
    await delay(20)
  }
  assert.fail("DOM did not reach expected state")
}
test("script mount, sorting, tooltips, theme, loading and error states", async (t) => {
  const { base } = await app(t)
  const { script } = embed(base, { asset: "BTC", market: "spot" }, "dark")
  const dom = new JSDOM(`<!doctype html><body>${script}</body>`, {
    url: `${base}/host`,
    runScripts: "dangerously",
    resources: "usable",
    beforeParse(w) {
      w.AbortController = AbortController
      w.fetch = fetch
    },
  })
  t.after(() => dom.window.close())
  const host = () => dom.window.document.querySelector("div")
  await until(() => host()?.shadowRoot?.querySelector("tbody tr"))
  const root = host().shadowRoot
  assert.equal(root.querySelectorAll('svg[role="img"]').length, 10)
  assert.equal(host().dataset.theme, "dark")
  root.querySelector("#theme").click()
  assert.equal(host().dataset.theme, "light")
  root.querySelector("th button").click()
  assert.equal(root.querySelector("th").getAttribute("aria-sort"), "ascending")
  root.querySelector("td").focus()
  assert.match(root.querySelector("output").textContent, /USDT/)
  const [, market] = root.querySelectorAll("select")
  market.value = "perp"
  market.dispatchEvent(new dom.window.Event("change"))
  assert.match(root.querySelector("p").textContent, /Loading/)
  await until(() => root.querySelector("tbody tr"))
  dom.window.fetch = async () => {
    throw Error()
  }
  root.querySelector("#refresh").click()
  await until(() => root.querySelector("p").textContent.includes("stale"))
})
test("iframe snippet loads standalone demo and honors settings", async (t) => {
  const { base } = await app(t)
  const { iframe } = embed(base, { asset: "ETH", market: "perp" }, "dark")
  const dom = new JSDOM(iframe, { url: base, runScripts: "dangerously", resources: "usable" })
  t.after(() => dom.window.close())
  const frame = dom.window.document.querySelector("iframe")
  await until(() => frame.contentDocument.querySelector("main div")?.shadowRoot)
  const host = frame.contentDocument.querySelector("main div")
  assert.equal(host.dataset.theme, "dark")
  assert.deepEqual(
    [...host.shadowRoot.querySelectorAll("select")].map((s) => s.value),
    ["ETH", "perp"],
  )
})

test("cache expires when an included venue becomes stale", async (t) => {
  let now = Date.now()
  t.mock.method(Date, "now", () => now)
  const timestamp = now - 119000
  await mock(t, (c) => {
    const data = fixture(c)
    return c.path.endsWith("24hr") ? { ...data, closeTime: timestamp } : data
  })
  const server = await serve(0)
  t.after(() => server.close())
  const read = async () =>
    (await fetch(`http://127.0.0.1:${server.address().port}/api/snapshot`)).json()
  assert.equal((await read()).covered, 10)
  now += 2000
  assert.equal((await read()).covered, 9)
})
