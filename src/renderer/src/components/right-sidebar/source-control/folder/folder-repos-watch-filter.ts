import type {
  FsChangeEvent,
  FsChangedPayload
} from '../../../../../../shared/file-watch/filesystem-change-event'
import {
  isCaseInsensitiveRuntimeRoot,
  isWindowsAbsolutePathLike,
  normalizeRuntimePathSeparators,
  relativePathInsideRoot
} from '../../../../../../shared/file-access/cross-platform-path'

function eventRelativePaths(event: FsChangeEvent, folderPath: string): string[] {
  const absolutePaths = event.oldAbsolutePath
    ? [event.absolutePath, event.oldAbsolutePath]
    : [event.absolutePath]
  const relativePaths = absolutePaths
    .map((path) => relativePathInsideRoot(folderPath, path))
    .filter((path): path is string => path !== null)
  if (!isWindowsAbsolutePathLike(folderPath)) {
    return relativePaths
  }
  return relativePaths.map((path) => normalizeRuntimePathSeparators(path))
}

function affectsKnownRepo(relativePath: string, knownRepoPaths: readonly string[]): boolean {
  return knownRepoPaths.some(
    (repoPath) => repoPath === relativePath || repoPath.startsWith(`${relativePath}/`)
  )
}

function isGitDirMarker(relativePath: string): boolean {
  return relativePath === '.git' || relativePath.endsWith('/.git')
}

/** The shared watch prunes `.git` contents, so checkout layout changes surface as folder create/delete/move events. */
function isRepoLayoutChange(
  event: FsChangeEvent,
  folderPath: string,
  knownRepoPaths: readonly string[]
): boolean {
  if (event.kind === 'overflow') {
    return true
  }
  const relativePaths = eventRelativePaths(event, folderPath)
  if (relativePaths.length === 0) {
    return false
  }
  if (relativePaths.some((path) => path === '.gitmodules' || path.endsWith('/.gitmodules'))) {
    return true
  }
  if (event.kind !== 'create' && event.kind !== 'rename' && event.kind !== 'delete') {
    return false
  }
  return (
    relativePaths.some(isGitDirMarker) ||
    event.isDirectory === true ||
    relativePaths.some((path) => affectsKnownRepo(path, knownRepoPaths))
  )
}

export function payloadChangesRepoLayout(
  payload: FsChangedPayload,
  folderPath: string,
  knownRepoPaths: readonly string[]
): boolean {
  return payload.events.some((event) => isRepoLayoutChange(event, folderPath, knownRepoPaths))
}

/** A slow `git init` can finish after the first rescan; schedule one more look at a new marker. */
export function payloadCreatesGitMarker(payload: FsChangedPayload, folderPath: string): boolean {
  return payload.events.some(
    (event) =>
      (event.kind === 'create' || event.kind === 'rename') &&
      eventRelativePaths(event, folderPath).some(isGitDirMarker)
  )
}

/** Event paths keep the event's spelling; drive/UNC roots compare without case, POSIX and WSL tails with it. */
function repoPathKey(path: string, caseInsensitive: boolean): string {
  const normalized = path.normalize('NFC')
  return caseInsensitive ? normalized.toLowerCase() : normalized
}

/** The innermost known repo containing `relativePath`, as listed; '' is a repo at the folder root. */
function owningRepoPath(
  relativePath: string,
  repoKeys: readonly { path: string; key: string }[],
  caseInsensitive: boolean
): string | null {
  const candidate = repoPathKey(relativePath, caseInsensitive)
  let owner: { path: string; key: string } | null = null
  for (const repo of repoKeys) {
    const contains =
      repo.key === '' || candidate === repo.key || candidate.startsWith(`${repo.key}/`)
    if (contains && (owner === null || repo.key.length > owner.key.length)) {
      owner = repo
    }
  }
  return owner?.path ?? null
}

/** Repo relative paths whose working trees this payload touched; an overflow touches them all. */
export function payloadAffectedRepoPaths(
  payload: FsChangedPayload,
  folderPath: string,
  repoPaths: readonly string[]
): Set<string> {
  const caseInsensitive = isCaseInsensitiveRuntimeRoot(folderPath)
  const repoKeys = repoPaths.map((path) => ({ path, key: repoPathKey(path, caseInsensitive) }))
  const affected = new Set<string>()
  for (const event of payload.events) {
    if (event.kind === 'overflow') {
      return new Set(repoPaths)
    }
    for (const relativePath of eventRelativePaths(event, folderPath)) {
      const owner = owningRepoPath(relativePath, repoKeys, caseInsensitive)
      if (owner !== null) {
        affected.add(owner)
      }
    }
  }
  return affected
}
