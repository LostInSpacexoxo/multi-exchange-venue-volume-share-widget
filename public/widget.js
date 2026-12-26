;(() => {
  const script = document.currentScript
  const origin = new URL(script.src).origin
  const labels = {
    binance: "Binance",
    bitget: "Bitget",
    bybit: "Bybit",
    coinbase: "Coinbase",
    gateio: "Gate.io",
    htx: "HTX",
    hyperliquid: "Hyperliquid",
    kraken: "Kraken",
    kucoin: "KuCoin",
    okx: "OKX",
  }
  const fmt = (n, d = 2) =>
    n == null ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d })
  const percent = (n) => `${fmt(n * 100)}%`
  function mount(host, options = {}) {
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" })
    root.innerHTML = `
 <style>
 :host{display:block;color-scheme:light;--surface:#fff;--ink:#172e38;--muted:#516875;--line:#e1e9ed;--tint:#f1f6f7;--bar:#08786f;--alert:#a33716}
 :host([data-theme="dark"]){color-scheme:dark;--surface:#18252e;--ink:#edf6f7;--muted:#b0c5ce;--line:#314653;--tint:#20333e;--bar:#5cd9bd;--alert:#ffb48e}
 *{box-sizing:border-box}
 section{container-type:inline-size;border-radius:18px;border:1px solid var(--line);font:14px/1.45 system-ui,sans-serif;background:var(--surface);color:var(--ink);box-shadow:0 6px 24px #172e3809;font-variant-numeric:tabular-nums;padding:20px}
 header,nav,footer{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
 header,footer{justify-content:space-between}
 h2{font-size:20px;letter-spacing:-.6px;margin:0;font-weight:700}
 h2 svg{color:var(--bar);vertical-align:-2px;margin-right:8px}
 select,button{font:inherit;color:inherit;cursor:pointer;background:var(--surface);border:1px solid var(--line);border-radius:8px;padding:6px 10px}
 button:hover,select:hover{color:var(--bar)}
 :focus-visible{outline:2px solid var(--bar);outline-offset:1px}
 dl{display:grid;grid-template-columns:1.4fr 1fr 1fr 1fr;background:var(--tint);padding:16px;border-radius:12px;gap:12px;margin:16px 0}
 dt,footer,p,small,th{font-size:12px;color:var(--muted)}
 dd{font-size:20px;font-weight:650;margin:2px 0 0;letter-spacing:-.4px}
 p{margin:8px 0}
 p[data-alert]{color:var(--alert)}
 .scroll{overflow:auto}
 table{width:100%;border-spacing:0;text-align:right;white-space:nowrap;font-size:13px}
 th,td{border-bottom:1px solid var(--line);padding:9px 6px}
 th button{padding:0;border:none;background:none;font-weight:600}
 th[aria-sort=descending] button:after{content:" ↓"}
 th[aria-sort=ascending] button:after{content:" ↑"}
 th:first-child,td:first-child{text-align:left}
 td:first-child{font-weight:600}
 tr:hover,tr:focus-within{background:var(--tint)}
 td:nth-child(2){width:40%}
 .share{display:flex;align-items:center;gap:10px}
 .share svg{min-width:55px;flex:1;background:var(--line);border-radius:3px;color:var(--bar)}
 .share span{min-width:62px;font-weight:600}
 small{display:inline-block;min-width:24px;font-weight:400}
 footer{margin-top:14px}
 output{display:block;color:var(--muted);font-size:12px;margin-top:8px;min-height:18px}
 @container(max-width:580px){dl{grid-template-columns:1fr 1fr}dd{font-size:17px}td,th{padding:9px 4px}small{display:none}table{font-size:12px}}
 </style>
 <section aria-label="Venue volume share">
 <header><h2><svg width="20" height="19" aria-hidden="true" fill="currentColor"><rect y="10" width="5" height="9" rx="1"/><rect x="7" width="5" height="19" rx="1"/><rect x="14" y="5" width="5" height="14" rx="1"/></svg>Venue volume share</h2>
 <nav aria-label="Chart options">
 <select aria-label="Asset"><option>BTC</option><option>ETH</option><option>SOL</option></select>
 <select aria-label="Market"><option value="spot">Spot</option><option value="perp">Perpetual</option></select>
 <button id="theme" type="button">Dark</button></nav></header>
 <p role="status" aria-live="polite"></p>
 <dl><div><dt>24h volume</dt><dd>—</dd></div><div><dt>Top share</dt><dd>—</dd></div><div><dt title="Herfindahl-Hirschman Index, 0 to 10,000">HHI</dt><dd>—</dd></div><div><dt>Effective venues</dt><dd>—</dd></div></dl>
 <div class="scroll"><table aria-label="Volume by venue, sortable"><thead><tr></tr></thead><tbody></tbody></table></div>
 <output>Focus a venue for conversion details.</output>
 <footer><span>Estimated USD · USDT and USDC at 1:1</span><button type="button" id="refresh">Refresh</button></footer>
 </section>`
    const get = (s) => root.querySelector(s)
    const [asset, market] = root.querySelectorAll("select")
    const status = get("p"),
      body = get("tbody"),
      tip = get("output")
    asset.value = options.asset || "BTC"
    market.value = options.market || "spot"
    function theme(dark) {
      host.dataset.theme = dark ? "dark" : "light"
      get("#theme").textContent = dark ? "Light" : "Dark"
      get("#theme").setAttribute("aria-label", dark ? "Use light theme" : "Use dark theme")
    }
    theme(options.theme === "dark")
    get("#theme").onclick = () => theme(host.dataset.theme !== "dark")
    let data,
      sort = "share",
      direction = -1,
      controller
    const columns = { venue: "Venue", share: "Share", base: "Base", usd: "Est. USD" }
    for (const [key, label] of Object.entries(columns)) {
      const th = document.createElement("th")
      th.scope = "col"
      const button = document.createElement("button")
      button.textContent = label
      button.type = "button"
      button.onclick = () => {
        direction = sort === key ? -direction : key === "venue" ? 1 : -1
        sort = key
        draw()
      }
      th.append(button)
      get("thead tr").append(th)
    }
    function draw() {
      root.querySelectorAll("th").forEach((th, i) => {
        th.setAttribute(
          "aria-sort",
          sort === Object.keys(columns)[i]
            ? direction === 1
              ? "ascending"
              : "descending"
            : "none",
        )
      })
      const metrics = data
        ? [
            `${fmt(data.totalBase)} ${asset.value}`,
            percent(data.topShare),
            fmt(data.hhi, 0),
            fmt(data.effectiveVenues),
          ]
        : []
      root.querySelectorAll("dd").forEach((dd, i) => {
        dd.textContent = metrics[i] ?? "—"
      })
      body.replaceChildren()
      tip.textContent = "Focus a venue for conversion details."
      if (!data) return
      const rows = [...data.rows].sort((a, b) => {
        if (a.status !== "ok" || b.status !== "ok")
          return Number(a.status !== "ok") - Number(b.status !== "ok")
        return direction * (sort === "venue" ? a.venue.localeCompare(b.venue) : a[sort] - b[sort])
      })
      for (const r of rows) {
        const tr = body.insertRow(),
          name = labels[r.venue] ?? r.venue
        const venue = tr.insertCell(),
          rank = document.createElement("small")
        rank.textContent = r.rank ?? "–"
        venue.append(rank, name)
        const bar = tr.insertCell()
        if (r.status !== "ok") {
          bar.colSpan = 3
          bar.textContent = r.status === "stale" ? "Stale · excluded" : "Unavailable · excluded"
          continue
        }
        const info = `${name} · ${r.symbol} · ${r.conversion}`
        venue.tabIndex = 0
        venue.title = info
        venue.onfocus = tr.onmouseenter = () => {
          tip.textContent = info
        }
        const container = document.createElement("div")
        container.className = "share"
        container.innerHTML =
          '<svg role="img" width="100%" height="10"><rect height="10" rx="3" fill="currentColor"/></svg><span></span>'
        container.firstChild.setAttribute("aria-label", `${name} ${percent(r.share)}`)
        container.querySelector("rect").setAttribute("width", percent(r.share))
        container.lastChild.textContent = percent(r.share)
        bar.append(container)
        tr.insertCell().textContent = fmt(r.base, 4)
        tr.insertCell().textContent = `$${fmt(r.usd, 0)}`
      }
    }
    function message(text, alert = false) {
      status.textContent = text
      status.toggleAttribute("data-alert", alert)
    }
    async function refresh() {
      controller?.abort()
      controller = new AbortController()
      const signal = controller.signal
      const q = new URLSearchParams({ asset: asset.value, market: market.value })
      message("Loading 24-hour volume…")
      try {
        const res = await fetch(`${origin}/api/snapshot?${q}`, { signal, credentials: "omit" })
        if (!res.ok) throw Error()
        const result = await res.json()
        if (signal.aborted) return
        data = result
        draw()
        const stale = Date.now() - data.asOf > 120000
        message(
          `${stale ? "Stale data · " : ""}${data.covered}/${data.expected} venues · ${new Date(data.asOf).toLocaleTimeString()} ${data.covered === 0 ? "· No fresh feeds" : data.totalBase === 0 ? "· Zero volume" : ""}`,
          stale || !data.covered,
        )
      } catch {
        if (!signal.aborted)
          message(
            data
              ? "Refresh failed · Displayed data may be stale"
              : "Unable to load public volume. Try Refresh.",
            true,
          )
      }
    }
    asset.onchange = market.onchange = () => {
      data = null
      draw()
      refresh()
    }
    get("#refresh").onclick = refresh
    draw()
    refresh()
    const timer = setInterval(() => (host.isConnected ? refresh() : destroy()), 60000)
    function destroy() {
      clearInterval(timer)
      controller.abort()
      root.replaceChildren()
    }
    return { refresh, destroy }
  }
  window.VolumeShare = { mount }
  if (!script.hasAttribute("data-manual")) {
    const host = document.createElement("div")
    script.before(host)
    mount(
      host,
      script.hasAttribute("data-demo")
        ? Object.fromEntries(new URLSearchParams(location.search))
        : script.dataset,
    )
  }
})()
