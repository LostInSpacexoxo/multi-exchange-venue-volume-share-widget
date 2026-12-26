import { fixture } from "./mock.js"

// The subprocess exercises the real CLI with deterministic public inputs.
global.fetch = async (url, init) => {
  const { pathname: path, searchParams: query } = new URL(url)
  if (init.method !== "GET" && path !== "/info") throw Error("Unexpected request")
  const data = fixture({ path, body: init.body, query }, "binance")
  return Response.json(data ?? {}, { status: data ? 200 : 404 })
}
