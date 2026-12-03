import type { DirEntry } from '../../../../../../shared/file-listing/directory-entry'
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
import {
  FOLDER_ROOT_REPO_PATH,
  type FolderNestedRepo
} from '../../../../../../shared/folder-workspaces/folder-nested-git'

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

function affectsKnownRepo(
  relativePath: string,
  knownRepoPaths: readonly string[],
  caseInsensitive: boolean
): boolean {
  const candidate = repoPathKey(relativePath, caseInsensitive)
  return knownRepoPaths.some((repoPath) => {
    const repoKey = repoPathKey(repoPath, caseInsensitive)
    return repoKey === candidate || repoKey.startsWith(`${candidate}/`)
  })
}

function isGitDirMarker(relativePath: string): boolean {
  return relativePath === '.git' || relativePath.endsWith('/.git')
}

/** A directory arrival can hide a moved checkout: native watches may emit only its outer path. */
export function classifyFolderRepoLayoutChanges(
  payload: FsChangedPayload,
  folderPath: string,
  knownRepoPaths: readonly string[]
): { rescan: boolean; followUp: boolean; directories: string[] } {
  let rescan = false
  let followUp = false
  const directories: string[] = []
  const caseInsensitive = isCaseInsensitiveRuntimeRoot(folderPath)
  for (const event of payload.events) {
    if (event.kind === 'overflow') {
      rescan = true
      continue
    }
    const paths = eventRelativePaths(event, folderPath)
    if (paths.length === 0) {
      continue
    }
    const marker = paths.find(isGitDirMarker)
    const markerRepo =
      marker === '.git' ? FOLDER_ROOT_REPO_PATH : marker?.slice(0, marker.lastIndexOf('/'))
    const markerArrived =
      markerRepo !== undefined &&
      (event.kind === 'create' ||
        event.kind === 'rename' ||
        // Desktop batches can collapse a new .git file's create + update into just update.
        (event.kind === 'update' &&
          event.isDirectory !== true &&
          !knownRepoPaths.some(
            (repo) =>
              repoPathKey(repo, caseInsensitive) === repoPathKey(markerRepo, caseInsensitive)
          )))
    if (markerArrived) {
      rescan = true
      followUp = true
      continue
    }
    if (paths.some((path) => path === '.gitmodules' || path.endsWith('/.gitmodules'))) {
      rescan = true
      continue
    }
    if (event.kind !== 'create' && event.kind !== 'rename' && event.kind !== 'delete') {
      continue
    }
    if (
      marker !== undefined ||
      paths.includes('') ||
      paths.some((path) => affectsKnownRepo(path, knownRepoPaths, caseInsensitive))
    ) {
      rescan = true
    } else if (
      event.isDirectory === true &&
      event.kind !== 'delete' &&
      Boolean(relativePathInsideRoot(folderPath, event.absolutePath))
    ) {
      directories.push(event.absolutePath)
    }
  }
  return { rescan, followUp, directories }
}

function isInsideKnownRepo(
  relativePath: string,
  knownRepoPaths: readonly string[],
  caseInsensitive: boolean
): boolean {
  if (relativePath === '') {
    return false
  }
  const candidate = repoPathKey(relativePath, caseInsensitive)
  return knownRepoPaths.some((repoPath) => {
    if (repoPath === FOLDER_ROOT_REPO_PATH) {
      return true
    }
    const repoKey = repoPathKey(repoPath, caseInsensitive)
    return candidate.startsWith(`${repoKey}/`)
  })
}

/**
 * While a scan is in flight, a newly discovered checkout (not yet in `knownRepoPaths`) may be
 * deleted or moved out of the folder root; native watches prune `.git` and may only report the
 * outer directory. Ordinary file deletes (`isDirectory === false`) and paths inside already-known
 * repos are skipped so active working-tree churn does not loop rescans.
 */
export function payloadMayRemoveInFlightRepo(
  payload: FsChangedPayload,
  folderPath: string,
  knownRepoPaths: readonly string[]
): boolean {
  const caseInsensitive = isCaseInsensitiveRuntimeRoot(folderPath)
  return payload.events.some((event) => {
    if (event.isDirectory === false) {
      return false
    }
    if (event.kind === 'delete') {
      const paths = eventRelativePaths(event, folderPath)
      return paths.some((path) => !isInsideKnownRepo(path, knownRepoPaths, caseInsensitive))
    }
    if (event.kind === 'rename' && event.oldAbsolutePath) {
      const oldRelative = relativePathInsideRoot(folderPath, event.oldAbsolutePath)
      const newRelative = relativePathInsideRoot(folderPath, event.absolutePath)
      if (oldRelative === null || newRelative !== null) {
        return false
      }
      const normalizedOld = isWindowsAbsolutePathLike(folderPath)
        ? normalizeRuntimePathSeparators(oldRelative)
        : oldRelative
      return !isInsideKnownRepo(normalizedOld, knownRepoPaths, caseInsensitive)
    }
    return false
  })
}

/** A leaf with no marker cannot contain a checkout; deeper or linked paths stay ambiguous. */
export function directoryMayContainRepo(entries: readonly DirEntry[]): boolean {
  return entries.some(
    (entry) => entry.isDirectory || entry.isSymlink || isGitDirMarker(entry.name.toLowerCase())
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

export type WatchedFolderRepo = Pick<
  FolderNestedRepo,
  'relativePath' | 'isSubmodule' | 'parentRelativePath'
>

/**
 * Repo relative paths whose working trees this payload touched; an overflow touches them all. A
 * touched submodule also touches its parents, whose status shows its edits as modified content.
 */
export function payloadAffectedRepoPaths(
  payload: FsChangedPayload,
  folderPath: string,
  repos: readonly WatchedFolderRepo[]
): Set<string> {
  const caseInsensitive = isCaseInsensitiveRuntimeRoot(folderPath)
  const repoKeys = repos.map(({ relativePath: path }) => ({
    path,
    key: path === FOLDER_ROOT_REPO_PATH ? '' : repoPathKey(path, caseInsensitive)
  }))
  const affected = new Set<string>()
  for (const event of payload.events) {
    if (event.kind === 'overflow') {
      return new Set(repos.map((repo) => repo.relativePath))
    }
    for (const relativePath of eventRelativePaths(event, folderPath)) {
      const owner = owningRepoPath(relativePath, repoKeys, caseInsensitive)
      if (owner !== null) {
        affected.add(owner)
      }
    }
  }
  const submoduleParents = new Map<string, string>()
  for (const repo of repos) {
    if (repo.isSubmodule === true && repo.parentRelativePath !== undefined) {
      submoduleParents.set(repo.relativePath, repo.parentRelativePath)
    }
  }
  for (const owner of affected) {
    let parent = submoduleParents.get(owner)
    while (parent !== undefined && !affected.has(parent)) {
      affected.add(parent)
      parent = submoduleParents.get(parent)
    }
  }
  return affected
}
