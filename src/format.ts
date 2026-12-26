type RecordRow = Record<string, unknown>
function cell(value: unknown) {
  const s =
    typeof value === "object" && value !== null ? JSON.stringify(value) : String(value ?? "")
  return `"${(/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(s) ? "'" : "") + s.replaceAll('"', '""')}"`
}
export function csv(rows: RecordRow[]) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  return [keys, ...rows.map((row) => keys.map((key) => row[key]))]
    .map((row) => row.map(cell).join(","))
    .join("\r\n")
}
