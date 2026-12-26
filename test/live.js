if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Set RUN_LIVE_TESTS=1 for keyless network tests.")
  process.exitCode = 1
} else {
  const { serve, venues } = await import("../dist/index.js")
  const server = await serve(0)
  try {
    const res = await fetch(
      `http://127.0.0.1:${server.address().port}/api/snapshot?asset=BTC&market=spot`,
    )
    const data = await res.json()
    for (const venue of venues) {
      const row = data.rows.find((r) => r.venue === venue)
      const ok =
        res.ok &&
        row?.status === "ok" &&
        row.base >= 0 &&
        row.usd >= 0 &&
        Number.isFinite(row.share)
      console.log(venue, ok ? "PASS" : "FAIL", ok ? row.base : row?.status)
      if (!ok) process.exitCode = 1
    }
  } finally {
    server.close()
  }
}
