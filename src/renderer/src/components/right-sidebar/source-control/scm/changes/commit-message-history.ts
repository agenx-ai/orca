// Commit messages are per-device typing history, so they live in localStorage like VS Code's input history.
const STORAGE_KEY = 'orca.scm.commitHistory.v1'
const MAX_MESSAGES = 50
const MAX_REPOS = 100

type HistoryMap = Record<string, string[]>

/** The same worktree id names different repos on different hosts. */
export function commitHistoryKey(hostId: string | undefined, worktreeId: string): string {
  return `${hostId ?? 'local'}::${worktreeId}`
}

function readMap(): HistoryMap {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return {}
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: entriesOf re-checks every value read from it.
    return parsed as HistoryMap
  } catch {
    return {}
  }
}

/** Newest first. */
function entriesOf(map: HistoryMap, repoKey: string): string[] {
  const entries: unknown = map[repoKey]
  return Array.isArray(entries)
    ? entries.filter((entry): entry is string => typeof entry === 'string')
    : []
}

export function readCommitMessageHistory(repoKey: string): string[] {
  return entriesOf(readMap(), repoKey)
}

export function recordCommitMessage(repoKey: string, message: string): void {
  const trimmed = message.trim()
  if (!trimmed) {
    return
  }
  const map = readMap()
  const next = [trimmed, ...entriesOf(map, repoKey).filter((m) => m !== trimmed)]
  delete map[repoKey]
  const kept = Object.entries(map).slice(-(MAX_REPOS - 1))
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries([...kept, [repoKey, next.slice(0, MAX_MESSAGES)]]))
    )
  } catch {
    // Quota failures only lose typing history.
  }
}
