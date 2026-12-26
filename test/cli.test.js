import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import test from "node:test"
import { csv } from "../dist/format.js"

const run = (...args) => spawnSync(process.execPath, ["dist/cli.js", ...args], { encoding: "utf8" })
test("output modes and strict command options", () => {
  assert.match(run("--help").stdout, /plan-order/)
  assert.match(run("embed").stdout, /<script/)
  assert.match(run("embed", "--format", "csv").stdout, /"script","iframe"/)
  assert.match(JSON.parse(run("embed", "--format", "json").stdout).iframe, /iframe/)
  assert.equal(run("snapshot", "--market", "futures").status, 1)
  assert.equal(run("plan-order", "--api-key", "placeholder").status, 1)
  const live = run("plan-order", "--venue", "binance", "--side", "buy", "--usd", "10", "--live")
  assert.equal(live.status, 1)
  assert.match(live.stderr, /0.1% builder fee/)
  assert.match(live.stderr, /confirm/)
})
test("spreadsheet formula escaping covers header and cells", () => {
  for (const value of ["=sum(1)", " +2", "-1", "@1", "\tX", "\rX"]) {
    assert.equal(csv([{ [value]: value }]), `"'${value}"\r\n"'${value}"`)
  }
  assert.equal(csv([{ name: 'hello,"x"' }]), '"name"\r\n"hello,""x"""')
})

test("snapshot, completed history and order planning from the CLI", () => {
  function cli(...args) {
    const output = spawnSync(
      process.execPath,
      ["--import", "./test/cli-fixtures.js", "dist/cli.js", ...args, "--format", "json"],
      { encoding: "utf8" },
    )
    assert.equal(output.status, 0, output.stderr)
    return JSON.parse(output.stdout)
  }
  assert.equal(cli("snapshot").covered, 10)
  assert.equal(cli("history", "--hours", "1")[0].totalBase, 4)
  const dry = cli("plan-order", "--venue", "binance", "--side", "sell", "--usd", "30")
  assert.equal(dry.state, "dry-run")
  assert.equal(dry.price, "1000.2")
  assert.equal(dry.quantity, "0.029")
})
