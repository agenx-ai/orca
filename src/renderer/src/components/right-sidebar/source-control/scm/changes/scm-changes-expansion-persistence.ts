// Disclosure state is per-device cosmetics, so it lives in localStorage like the pane layout.
const STORAGE_KEY = 'orca.scm.changes.v1'
const MAX_SCOPES = 200
const MAX_REPOS_PER_SCOPE = 100
const MAX_KEYS = 500

/** Only what the user collapsed; everything defaults to expanded. */
export type ScmChangesRepoExpansion = {
  collapsed: boolean
  sections: string[]
  dirs: string[]
}

type ExpansionMap = Record<string, Record<string, Partial<ScmChangesRepoExpansion>>>

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readMap(): ExpansionMap {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: readers re-check each scope and entry as unknown.
    return isPlainObject(parsed) ? (parsed as ExpansionMap) : {}
  } catch {
    return {}
  }
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string')
    : []
}

export function loadScmChangesExpansion(
  persistKey: string,
  repoKey: string
): ScmChangesRepoExpansion {
  const scope: unknown = readMap()[persistKey]
  const entry: unknown = isPlainObject(scope) ? scope[repoKey] : undefined
  if (!isPlainObject(entry)) {
    return { collapsed: false, sections: [], dirs: [] }
  }
  return {
    collapsed: entry.collapsed === true,
    sections: strings(entry.sections),
    dirs: strings(entry.dirs)
  }
}

/** Most recently written scopes and repos survive the caps. */
export function saveScmChangesExpansion(
  persistKey: string,
  repoKey: string,
  expansion: ScmChangesRepoExpansion
): void {
  const map = readMap()
  const scope = isPlainObject(map[persistKey]) ? { ...map[persistKey] } : {}
  delete scope[repoKey]
  delete map[persistKey]
  const entry: Partial<ScmChangesRepoExpansion> = {
    ...(expansion.collapsed ? { collapsed: true } : {}),
    ...(expansion.sections.length ? { sections: expansion.sections.slice(-MAX_KEYS) } : {}),
    ...(expansion.dirs.length ? { dirs: expansion.dirs.slice(-MAX_KEYS) } : {})
  }
  const repos = Object.entries(scope).slice(-(MAX_REPOS_PER_SCOPE - 1))
  if (Object.keys(entry).length > 0) {
    repos.push([repoKey, entry])
  }
  const scopes = Object.entries(map).slice(-(MAX_SCOPES - 1))
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(Object.fromEntries([...scopes, [persistKey, Object.fromEntries(repos)]]))
    )
  } catch {
    // Quota failures only lose disclosure state.
  }
}
