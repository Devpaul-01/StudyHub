type Cell = string | number | boolean | null | undefined

/**
 * One CSV cell. Quotes are doubled, and a value that starts with `=`, `+`, `-` or `@` gets a leading
 * apostrophe so a spreadsheet shows it as text instead of running it as a formula (post titles are user text).
 */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return ''
  let s = String(value)
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(rows: Record<string, Cell>[]): string {
  if (rows.length === 0) return ''
  const headers = Object.keys(rows[0]!)
  return [headers.map(csvCell).join(','), ...rows.map((r) => headers.map((h) => csvCell(r[h])).join(','))].join('\r\n')
}

/** Hand a string to the browser as a file download. */
export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.append(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}
