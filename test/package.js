import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import pkg from "../package.json" with { type: "json" }

const { name } = pkg
const dir = mkdtempSync(join(tmpdir(), "volume-consumer-"))
const run = (file, args, cwd = dir) => execFileSync(file, args, { cwd, encoding: "utf8" })
try {
  const [{ filename, files }] = JSON.parse(
    run("npm", ["pack", "--silent", "--json", "--pack-destination", dir], process.cwd()),
  )
  const tar = join(dir, filename)
  const paths = run("tar", ["-tzf", tar]).trim().split("\n")
  assert.equal(paths.length, files.length)
  const forbidden = [
    /\/(?:workspace|home|root|tmp|Users|private|var\/folders)(?:\/|\b)/im,
    /[a-z]:[\\/](?:Users|Documents and Settings)[\\/]/i,
    /-----BEGIN [^-]*PRIVATE KEY-----|\b(?:AKIA[A-Z0-9]{16}|gh[pousr]_[a-z0-9]{30,}|github_pat_\w+|npm_\w{30,}|sk-[a-z0-9_-]{20,})/i,
    /(?:api[_-]?(?:secret|key)|private[_-]?key|secret|password|passphrase|token|_authToken)["']?\s*[:=]\s*["'][^"'\n]{6,}["']/i,
    /\bBearer\s+[\w.-]{15,}|https?:\/\/[^/\s]+:[^/\s]+@/i,
  ]
  for (const path of paths) {
    assert.match(
      path,
      /^package\/(?:dist\/[\w.-]+\.(?:js|d\.ts)|public\/(?:index.html|widget.js)|LICENSE|README.md|package.json)$/,
    )
    const content = run("tar", ["-xOzf", tar, path])
    if (forbidden.some((r) => r.test(content)))
      throw Error(`Potential secret or private path in ${path}`)
  }
  console.log("Scanned", paths.length, "packed files")
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "volume-consumer", private: true, type: "module" }),
  )
  run("npm", [
    "install",
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    tar,
    "typescript@7.1.2",
    "@types/node@24",
  ])
  assert.match(run("node_modules/.bin/volume-share", ["--help"]), /plan-order/)
  run("node", [
    "--input-type=module",
    "-e",
    `import {snapshot,history,serve,embed,planOrder,cancelOwned} from "${name}"; if(!embed("https://example.org").script) process.exit(1)`,
  ])
  writeFileSync(
    join(dir, "consumer.ts"),
    `import {snapshot,history,serve,embed,planOrder,cancelOwned,type Snapshot} from "${name}"
 const current: Promise<Snapshot> = snapshot({ asset:"BTC", market:"spot" })
 const plan = planOrder({ asset:"BTC",venue:"okx",side:"buy",usd:20 })
 const past = history({asset:"ETH",market:"perp"}, 2)
 const frame:string = embed("https://example.org").iframe
 `,
  )
  run("node_modules/.bin/tsc", [
    "--strict",
    "--noEmit",
    "--types",
    "node",
    "--target",
    "es2023",
    "--module",
    "nodenext",
    "consumer.ts",
  ])
  console.log("Isolated install, CLI, ESM and strict TypeScript passed")
} finally {
  rmSync(dir, { recursive: true, force: true })
}
