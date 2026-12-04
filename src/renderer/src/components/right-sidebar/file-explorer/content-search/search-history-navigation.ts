/** History entries are oldest first; `cursor` indexes the entry the query shows, null when not browsing. */
export type SearchHistoryStep = { history: string[]; cursor: number; value: string }

export function recordSearchHistory(history: readonly string[], value: string): string[] {
  if (!value.trim()) {
    return [...history]
  }
  return [...history.filter((entry) => entry !== value), value]
}

/** ↑: like VS Code's HistoryInputBox, an unrecorded query joins the history before stepping back. */
export function stepSearchHistoryBack(
  history: readonly string[],
  cursor: number | null,
  current: string
): SearchHistoryStep | null {
  const recorded =
    cursor === null && !history.includes(current)
      ? recordSearchHistory(history, current)
      : [...history]
  const from = cursor ?? (recorded.includes(current) ? recorded.indexOf(current) : recorded.length)
  const next = from - 1
  return next >= 0 ? { history: recorded, cursor: next, value: recorded[next] } : null
}

/** ↓: null once past the newest entry, where the query hands focus to the results. */
export function stepSearchHistoryForward(
  history: readonly string[],
  cursor: number | null
): SearchHistoryStep | null {
  if (cursor === null || cursor + 1 >= history.length) {
    return null
  }
  return { history: [...history], cursor: cursor + 1, value: history[cursor + 1] }
}
