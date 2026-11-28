import type {
  GitHistoryExecutor,
  GitHistoryItemRef,
  GitHistoryOptions,
  GitHistoryRefs
} from './git-history-types'
import { gitHistoryRefFromFullName } from './git-history-log-parser'

export function isGitHistoryRefName(name: string): boolean {
  return (
    /^refs\/(heads|remotes|tags)\/[^\s~^:?*[\\]+$/.test(name) &&
    [...name].every((character) => character.charCodeAt(0) > 32 && character.charCodeAt(0) !== 127)
  )
}

/** A full SHA-1 or SHA-256 object id, as `refs` accepts for a commit (a detached HEAD). */
export function isGitHistoryCommitId(ref: string): boolean {
  return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(ref)
}

export function getFixedGitHistoryRange({
  branchOnly,
  refs,
  baseRef
}: GitHistoryOptions): { tip: string; base: string } | undefined {
  if (
    branchOnly &&
    Array.isArray(refs) &&
    refs.length === 1 &&
    isGitHistoryCommitId(refs[0]) &&
    baseRef &&
    isGitHistoryCommitId(baseRef)
  ) {
    return { tip: refs[0].toLowerCase(), base: baseRef.toLowerCase() }
  }
  return undefined
}

export async function resolveCommit(
  git: GitHistoryExecutor,
  cwd: string,
  ref: string
): Promise<string | null> {
  if (!ref || ref.startsWith('-')) {
    return null
  }
  try {
    const { stdout } = await git(
      ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`],
      cwd
    )
    const oid = stdout.trim()
    return oid || null
  } catch {
    return null
  }
}

async function resolveSymbolicFullName(
  git: GitHistoryExecutor,
  cwd: string,
  ref: string
): Promise<string | null> {
  if (!ref || ref.startsWith('-')) {
    return null
  }
  try {
    const { stdout } = await git(
      ['rev-parse', '--symbolic-full-name', '--end-of-options', ref],
      cwd
    )
    // --symbolic-full-name echoes --end-of-options; skip it or branches/tags fall through ref-prefix checks as commits.
    return (
      stdout
        .trim()
        .split(/\r?\n/)
        .find((line) => line && line !== '--end-of-options') ?? null
    )
  } catch {
    return null
  }
}

export async function resolveNamedRef(
  git: GitHistoryExecutor,
  cwd: string,
  ref: string | null | undefined
): Promise<GitHistoryItemRef | undefined> {
  const normalized = ref?.trim()
  if (!normalized || normalized.startsWith('-')) {
    return undefined
  }
  const [revision, fullName] = await Promise.all([
    resolveCommit(git, cwd, normalized),
    resolveSymbolicFullName(git, cwd, normalized)
  ])
  return revision ? gitHistoryRefFromFullName(fullName, normalized, revision) : undefined
}

export function isGitHistoryRef(ref: string): boolean {
  return isGitHistoryRefName(ref) || isGitHistoryCommitId(ref)
}

export function validateHistoryRefs(refs: GitHistoryRefs): void {
  if (Array.isArray(refs) && (refs.length > 1000 || refs.some((ref) => !isGitHistoryRef(ref)))) {
    throw new Error('Expected full branch or tag ref names or commit ids')
  }
}

/** The requested commit ids that name commits here, lowercased; others are dropped like unknown refs. */
export async function resolveGitHistoryCommitIds(
  git: GitHistoryExecutor,
  cwd: string,
  refs: readonly string[]
): Promise<string[]> {
  const ids = [...new Set(refs.filter(isGitHistoryCommitId).map((ref) => ref.toLowerCase()))]
  if (!ids.length) {
    return []
  }
  const { stdout } = await git(
    ['cat-file', '--batch-check=%(objectname) %(objecttype)'],
    cwd,
    ids.map((id) => `${id}\n`).join('')
  )
  const lines = stdout.trimEnd().split('\n')
  // Exact echo only: a SHA-1-length id in a SHA-256 repository would otherwise resolve as a prefix.
  return ids.filter((id, index) => lines[index] === `${id} commit`)
}

export async function loadGitHistoryRefs(
  git: GitHistoryExecutor,
  cwd: string,
  query?: string
): Promise<GitHistoryItemRef[]> {
  const { stdout } = await git(
    [
      'for-each-ref',
      '--format=%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)%00%(symref)%00%(refname)%00%(worktreepath)%00%(committerdate:unix)%00',
      'refs/heads',
      'refs/remotes',
      'refs/tags'
    ],
    cwd
  )
  const search = query?.toLowerCase()
  const rows = stdout
    .split('\0\n')
    .filter(Boolean)
    .map((line) => line.split('\0'))
    .filter((row) => !search || row[5]?.toLowerCase().includes(search))
  const nested = rows.filter((row) => !row[4] && row[3] === 'tag')
  const peeled = new Map<string, string>()
  if (nested.length) {
    const result = await git(
      ['cat-file', '--batch-check=%(objectname) %(objecttype)'],
      cwd,
      nested.map((row) => `${row[0]}^{commit}\n`).join('')
    )
    result.stdout
      .trimEnd()
      .split('\n')
      .forEach((line, index) => {
        const [oid, type] = line.split(' ')
        const name = nested[index]?.[5]
        if (name && oid && type === 'commit') {
          peeled.set(name, oid)
        }
      })
  }
  const refs: GitHistoryItemRef[] = []
  for (const [oid, type, peeledOid, peeledType, symref, name, worktreePath, committed] of rows) {
    if (!name || symref) {
      continue
    }
    const revision =
      type === 'commit' ? oid : peeledType === 'commit' ? peeledOid : peeled.get(name)
    if (!revision || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(revision)) {
      continue
    }
    const committedAt = type === 'commit' ? Number(committed) * 1000 : 0
    refs.push({
      ...gitHistoryRefFromFullName(name, name, revision),
      ...(worktreePath ? { worktreePath } : {}),
      ...(committedAt > 0 ? { committedAt } : {})
    })
  }
  return refs
}
