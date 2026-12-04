import type { FileSearchWorktreeState } from '../types/file-search-worktree-state'

// Search inputs and history are per-device UI memory, kept in localStorage like VS Code's search view memento.
// Keyed by Orca profile too: profiles share this localStorage, and a project moved between them keeps its ids.
const STORAGE_KEY = 'orca.fileSearch.viewState.v2'
const MAX_WORKTREES = 100
const MAX_HISTORY = 50

export type PersistedFileSearchFields = Pick<
  FileSearchWorktreeState,
  | 'query'
  | 'caseSensitive'
  | 'wholeWord'
  | 'useRegex'
  | 'includePattern'
  | 'excludePattern'
  | 'replaceText'
  | 'preserveCase'
  | 'replaceOpen'
>

const STRING_FIELDS = ['query', 'includePattern', 'excludePattern', 'replaceText'] as const
const BOOLEAN_FIELDS = [
  'caseSensitive',
  'wholeWord',
  'useRegex',
  'preserveCase',
  'replaceOpen'
] as const

type StoredMap = Record<string, unknown>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readMap(): StoredMap {
  if (typeof window === 'undefined') {
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? 'null')
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** Null until the active profile is known: nothing is restored or saved without one. */
export type FileSearchPersistenceScope = { profileId: string | null; worktreeId: string }

function scopeKey({ profileId, worktreeId }: FileSearchPersistenceScope): string | null {
  return profileId ? JSON.stringify([profileId, worktreeId]) : null
}

function writeEntry(scope: FileSearchPersistenceScope, entry: Record<string, unknown>): void {
  const key = scopeKey(scope)
  if (typeof window === 'undefined' || !key) {
    return
  }
  const map = readMap()
  delete map[key]
  const kept = Object.entries(map).slice(-(MAX_WORKTREES - 1))
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries([...kept, [key, entry]]))
    )
  } catch {
    // Quota failures only lose search memory.
  }
}

function readEntry(scope: FileSearchPersistenceScope): Record<string, unknown> {
  const key = scopeKey(scope)
  const entry = key ? readMap()[key] : undefined
  return isRecord(entry) ? entry : {}
}

export function readPersistedFileSearchFields(
  scope: FileSearchPersistenceScope | undefined
): Partial<PersistedFileSearchFields> {
  if (!scope) {
    return {}
  }
  const entry = readEntry(scope)
  const fields: Partial<PersistedFileSearchFields> = {}
  for (const key of STRING_FIELDS) {
    const value = entry[key]
    if (typeof value === 'string') {
      fields[key] = value
    }
  }
  for (const key of BOOLEAN_FIELDS) {
    const value = entry[key]
    if (typeof value === 'boolean') {
      fields[key] = value
    }
  }
  return fields
}

export function writePersistedFileSearchFields(
  scope: FileSearchPersistenceScope,
  fields: PersistedFileSearchFields
): void {
  writeEntry(scope, { ...readEntry(scope), ...fields })
}

/** Oldest first. */
export function readFileSearchHistory(scope: FileSearchPersistenceScope): string[] {
  const history = readEntry(scope).history
  return Array.isArray(history)
    ? history.filter((entry): entry is string => typeof entry === 'string')
    : []
}

export function writeFileSearchHistory(
  scope: FileSearchPersistenceScope,
  history: readonly string[]
): void {
  writeEntry(scope, { ...readEntry(scope), history: history.slice(-MAX_HISTORY) })
}
