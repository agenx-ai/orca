import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  FolderNestedRepoScanOptions,
  FolderNestedRepoScanResult
} from '../../../../../../shared/folder-workspaces/folder-nested-git'
import {
  isCaseInsensitiveRuntimeRoot,
  normalizeRuntimePathSeparators
} from '../../../../../../shared/file-access/cross-platform-path'
import { parseWslUncPath } from '../../../../../../shared/file-access/wsl-paths'
import {
  getFolderReposSettings,
  scanFolderNestedRepos
} from '@/runtime/source-control/folder-repos/folder-repos-client'

/** Results stay shareable across panel remounts and workspace switches; switching back must not rescan. */
export const FOLDER_REPOS_FRESH_MS = 5 * 60_000
const MAX_CACHED_FOLDERS = 20

export type FolderReposCacheEntry = {
  result: FolderNestedRepoScanResult
  fetchedAt: number
}

const cache = new Map<string, FolderReposCacheEntry>()
/** What folderRepos.settings says about the root; older hosts omit the real path. */
type SettingsIdentity = { fingerprint: string; folderPath?: string }

const inFlight = new Map<
  string,
  {
    promise: Promise<FolderNestedRepoScanResult>
    fingerprint: Promise<SettingsIdentity | null>
    scanId: string | null
  }
>()
const latestRequestByRoot = new Map<string, number>()
let requestSequence = 0

/**
 * Only Windows drive/UNC roots fold case; Unicode spellings stay distinct, as Linux and NTFS keep them.
 * A WSL share folds its alias and distro name but keeps the Linux tail exact.
 */
export function folderReposRootKey(hostId: string, folderPath: string): string {
  const wsl = parseWslUncPath(folderPath)
  const pathKey = wsl
    ? `//wsl/${wsl.distro.toLowerCase()}${wsl.linuxPath}`
    : isCaseInsensitiveRuntimeRoot(folderPath)
      ? normalizeRuntimePathSeparators(folderPath).toLowerCase()
      : folderPath
  return `${hostId}\0${pathKey}`
}

function sameSettings(a: SettingsIdentity | null, b: SettingsIdentity | null): boolean {
  return (
    a !== null && b !== null && a.fingerprint === b.fingerprint && a.folderPath === b.folderPath
  )
}

/** True when the host names a different real root than the cached scan; older hosts cannot tell. */
function rootMoved(result: FolderNestedRepoScanResult, settings: SettingsIdentity): boolean {
  return settings.folderPath !== undefined && settings.folderPath !== result.folderPath
}

export function peekFolderRepos(rootKey: string): FolderReposCacheEntry | undefined {
  return cache.get(rootKey)
}

/** A checkout changes one repo's branch without changing the folder layout, so patch the cached row. */
export function updateFolderRepoBranch(
  rootKey: string,
  relativePath: string,
  branch: string | null
): void {
  const entry = cache.get(rootKey)
  if (!entry) {
    return
  }
  const repos = entry.result.repos.map((repo) =>
    repo.relativePath === relativePath ? { ...repo, branch } : repo
  )
  remember(rootKey, { ...entry.result, repos })
}

function folderReposAreFresh(entry: FolderReposCacheEntry, now = Date.now()): boolean {
  return now - entry.fetchedAt < FOLDER_REPOS_FRESH_MS
}

function remember(rootKey: string, result: FolderNestedRepoScanResult): void {
  cache.delete(rootKey)
  cache.set(rootKey, { result, fetchedAt: Date.now() })
  while (cache.size > MAX_CACHED_FOLDERS) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) {
      break
    }
    cache.delete(oldest)
  }
}

export async function loadFolderRepos(args: {
  rootKey: string
  target: RuntimeClientTarget
  folderWorktree: string
  options?: FolderNestedRepoScanOptions
  /** Rescan starts a new scan even when stale revalidation is already in flight. */
  force?: boolean
  /** Lets the caller poll progress and cancel this scan from the runtime. */
  scanId?: string
  /** Fires as soon as the scan id is known, including when this call joined another in-flight scan. */
  onScanId?: (scanId: string) => void
  /**
   * Fires once the host answered for the root: false means the cached list belonged to another
   * real folder and was dropped, so it must not stay on screen or serve as a fallback.
   */
  onRootChecked?: (sameRoot: boolean) => void
}): Promise<{ result: FolderNestedRepoScanResult; scanId: string | null }> {
  const readFingerprint = async (): Promise<SettingsIdentity | null> =>
    getFolderReposSettings(args.target, args.folderWorktree).then(
      (settings) => ({
        fingerprint: settings.fingerprint,
        ...(settings.folderPath !== undefined ? { folderPath: settings.folderPath } : {})
      }),
      () => null
    )
  const checkRoot = (settings: SettingsIdentity | null): void => {
    if (!settings) {
      return
    }
    const cached = cache.get(args.rootKey)
    const moved = cached !== undefined && rootMoved(cached.result, settings)
    if (moved) {
      cache.delete(args.rootKey)
    }
    args.onRootChecked?.(!moved)
  }
  const fingerprint = args.force ? undefined : await readFingerprint()
  if (fingerprint !== undefined) {
    checkRoot(fingerprint)
  }
  const existing = inFlight.get(args.rootKey)
  if (
    existing &&
    !args.force &&
    fingerprint !== undefined &&
    sameSettings(await existing.fingerprint, fingerprint)
  ) {
    if (existing.scanId) {
      args.onScanId?.(existing.scanId)
    }
    return { result: await existing.promise, scanId: existing.scanId }
  }
  const sequence = ++requestSequence
  latestRequestByRoot.set(args.rootKey, sequence)
  const fingerprintPromise: Promise<SettingsIdentity | null> =
    fingerprint === undefined ? readFingerprint() : Promise.resolve(fingerprint)
  const request = (async (): Promise<FolderNestedRepoScanResult> => {
    // Settings live on the execution host; a fingerprint check keeps folder switches cheap while
    // still invalidating a fresh cache when .vscode/settings.json changed.
    const settings = await fingerprintPromise
    if (fingerprint === undefined) {
      checkRoot(settings)
    }
    const cached = cache.get(args.rootKey)
    // Older hosts omit the real root; within one root key their fingerprint alone decides.
    if (
      !args.force &&
      settings &&
      cached &&
      folderReposAreFresh(cached) &&
      cached.result.settingsFingerprint === settings.fingerprint
    ) {
      return cached.result
    }
    const result = await scanFolderNestedRepos(
      args.target,
      args.folderWorktree,
      args.options,
      args.scanId
    )
    // A forced scan may finish before the stale one it superseded; only the latest request writes.
    // A stopped scan is a partial list, so it must not replace a complete cached result.
    if (latestRequestByRoot.get(args.rootKey) === sequence && !result.stopped) {
      remember(args.rootKey, result)
    }
    return result
  })().finally(() => {
    if (inFlight.get(args.rootKey)?.promise === request) {
      inFlight.delete(args.rootKey)
    }
  })
  const entry = { promise: request, fingerprint: fingerprintPromise, scanId: args.scanId ?? null }
  inFlight.set(args.rootKey, entry)
  return { result: await request, scanId: entry.scanId }
}
