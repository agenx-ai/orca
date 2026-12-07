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
): { rescan: boolean; followUp: boolean; directories: string[]; scopedSettingsChanged: boolean } {
  let rescan = false
  let followUp = false
  let scopedSettingsChanged = false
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
    if (
      event.isDirectory !== true &&
      paths.some((path) => repoPathKey(path, caseInsensitive).endsWith('/.vscode/settings.json'))
    ) {
      scopedSettingsChanged = true
    }
    if (event.kind !== 'create' && event.kind !== 'rename' && event.kind !== 'delete') {
      continue
    }
    const settingsDirectories =
      event.isDirectory === false
        ? []
        : paths
            .map((path) => repoPathKey(path, caseInsensitive))
            .filter((path) => path === '.vscode' || path.endsWith('/.vscode'))
    if (settingsDirectories.some((path) => path !== '.vscode')) {
      scopedSettingsChanged = true
    }
    if (
      marker !== undefined ||
      paths.includes('') ||
      paths.some((path) => affectsKnownRepo(path, knownRepoPaths, caseInsensitive))
    ) {
      rescan = true
    } else if (
      settingsDirectories.length === 0 &&
      event.isDirectory === true &&
      event.kind !== 'delete' &&
      Boolean(relativePathInsideRoot(folderPath, event.absolutePath))
    ) {
      directories.push(event.absolutePath)
    }
  }
  return { rescan, followUp, directories, scopedSettingsChanged }
}

export const MAX_IN_FLIGHT_REMOVAL_PATHS = 256

export type InFlightRepoRemovals = {
  paths: Set<string>
  overflow: boolean
}

export function createInFlightRepoRemovals(): InFlightRepoRemovals {
  return { paths: new Set(), overflow: false }
}

export function resetInFlightRepoRemovals(removals: InFlightRepoRemovals): void {
  removals.paths.clear()
  removals.overflow = false
}

function isInsideKnownNestedRepo(
  relativePath: string,
  knownRepoPaths: readonly string[],
  caseInsensitive: boolean
): boolean {
  if (relativePath === '') {
    return false
  }
  const candidate = repoPathKey(relativePath, caseInsensitive)
  return knownRepoPaths.some((repoPath) => {
    // Do not treat the folder root repo as containing every subdirectory, or deletions of newly
    // discovered nested repos under a root repo would be skipped while a scan is in flight.
    if (repoPath === FOLDER_ROOT_REPO_PATH) {
      return false
    }
    const repoKey = repoPathKey(repoPath, caseInsensitive)
    return candidate.startsWith(`${repoKey}/`)
  })
}

/**
 * Record paths deleted or moved out of the folder root while a scan is in flight. Local delete
 * events omit `isDirectory`, so ordinary file churn cannot be distinguished upfront; once the scan
 * settles, `inFlightRemovalsAffectNewRepos` checks whether any newly discovered repo fell under
 * one of these paths.
 */
export function recordInFlightRemovedPaths(
  removals: InFlightRepoRemovals,
  payload: FsChangedPayload,
  folderPath: string,
  knownRepoPaths: readonly string[],
  maxPaths = MAX_IN_FLIGHT_REMOVAL_PATHS
): void {
  if (removals.overflow) {
    return
  }
  const caseInsensitive = isCaseInsensitiveRuntimeRoot(folderPath)
  const record = (relativePath: string): void => {
    if (
      removals.overflow ||
      relativePath === '' ||
      isInsideKnownNestedRepo(relativePath, knownRepoPaths, caseInsensitive)
    ) {
      return
    }
    const key = repoPathKey(relativePath, caseInsensitive)
    if (removals.paths.has(key)) {
      return
    }
    if (removals.paths.size >= maxPaths) {
      removals.overflow = true
      return
    }
    removals.paths.add(key)
  }
  for (const event of payload.events) {
    if (event.isDirectory === false) {
      continue
    }
    if (event.kind === 'delete') {
      for (const path of eventRelativePaths(event, folderPath)) {
        record(path)
      }
    } else if (event.kind === 'rename' && event.oldAbsolutePath) {
      const oldRelative = relativePathInsideRoot(folderPath, event.oldAbsolutePath)
      const newRelative = relativePathInsideRoot(folderPath, event.absolutePath)
      if (oldRelative === null || newRelative !== null) {
        continue
      }
      const normalizedOld = isWindowsAbsolutePathLike(folderPath)
        ? normalizeRuntimePathSeparators(oldRelative)
        : oldRelative
      record(normalizedOld)
    }
  }
}

/**
 * True when a repo newly discovered by the settled scan (absent at scan start) equals or lies
 * under a path removed mid-scan, or when the candidate cap overflowed with new repos present.
 */
export function inFlightRemovalsAffectNewRepos(
  removals: Readonly<InFlightRepoRemovals>,
  folderPath: string,
  knownRepoPathsAtStart: readonly string[],
  discoveredRepoPaths: readonly string[]
): boolean {
  if (!removals.overflow && removals.paths.size === 0) {
    return false
  }
  const caseInsensitive = isCaseInsensitiveRuntimeRoot(folderPath)
  const knownKeys = new Set(
    knownRepoPathsAtStart.map((repoPath) => repoPathKey(repoPath, caseInsensitive))
  )
  const newRepoKeys: string[] = []
  for (const repoPath of discoveredRepoPaths) {
    // Root repo removal is caught by `.git` / root events in `classifyFolderRepoLayoutChanges`.
    if (repoPath === FOLDER_ROOT_REPO_PATH) {
      continue
    }
    const repoKey = repoPathKey(repoPath, caseInsensitive)
    if (!knownKeys.has(repoKey)) {
      newRepoKeys.push(repoKey)
    }
  }
  if (newRepoKeys.length === 0) {
    return false
  }
  if (removals.overflow) {
    return true
  }
  return newRepoKeys.some((repoKey) => {
    for (const removed of removals.paths) {
      if (repoKey === removed || repoKey.startsWith(`${removed}/`)) {
        return true
      }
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
