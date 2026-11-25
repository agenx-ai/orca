/** Epoch milliseconds of a Git date (`%ci` or ISO 8601 strict); null when absent or unreadable. */
export function gitDateMs(date: string | null | undefined): number | null {
  if (!date) {
    return null
  }
  // `%ci` reads "2024-01-02 03:04:05 +0800"; make it ISO 8601 so parsing does not rest on engine leniency.
  const iso = date.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)$/, '$1T$2$3:$4')
  const ms = Date.parse(iso)
  return Number.isFinite(ms) ? ms : null
}
