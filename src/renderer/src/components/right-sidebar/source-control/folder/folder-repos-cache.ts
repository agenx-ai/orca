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
import { waitForPromiseWithSignal } from '../../../../../../shared/concurrency/abort-signal-reason'
import {
  DEFAULT_FOLDER_REPOS_SCAN_TIMEOUT_MS,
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
export type SettingsIdentity = { fingerprint: string; folderPath?: string }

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
export function folderReposRootKey(
  hostId: string,
  folderPath: string,
  includeRootRepo = false
): string {
  const wsl = parseWslUncPath(folderPath)
  const pathKey = wsl
    ? `//wsl/${wsl.distro.toLowerCase()}${wsl.linuxPath}`
    : isCaseInsensitiveRuntimeRoot(folderPath)
      ? normalizeRuntimePathSeparators(folderPath).toLowerCase()
      : folderPath
  // A legacy scan is not proof of an empty root checkout after the capability is enabled.
  return `${hostId}\0${pathKey}${includeRootRepo ? '\0root' : ''}`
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

export function folderReposResultWithBranch(
  result: FolderNestedRepoScanResult,
  relativePath: string,
  branch: string | null
): FolderNestedRepoScanResult {
  return {
    ...result,
    repos: result.repos.map((repo) =>
      repo.relativePath === relativePath ? { ...repo, branch } : repo
    )
  }
}

export function folderReposResultSettings(result: FolderNestedRepoScanResult): SettingsIdentity {
  return { fingerprint: result.settingsFingerprint, folderPath: result.folderPath }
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
  remember(rootKey, folderReposResultWithBranch(entry.result, relativePath, branch))
}

export function isPartialFolderReposScan(result: FolderNestedRepoScanResult): boolean {
  return result.stopped || result.timedOut
}

export function folderReposScanResultToShow(
  result: FolderNestedRepoScanResult,
  complete?: FolderNestedRepoScanResult
): FolderNestedRepoScanResult {
  return isPartialFolderReposScan(result) && complete?.folderPath === result.folderPath
    ? { ...complete, stopped: result.stopped, timedOut: result.timedOut }
    : result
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
  signal?: AbortSignal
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
  onRootChecked?: (sameRoot: boolean, settings: SettingsIdentity) => void
}): Promise<{ result: FolderNestedRepoScanResult; scanId: string | null }> {
  const timeoutMs = args.options?.timeoutMs ?? DEFAULT_FOLDER_REPOS_SCAN_TIMEOUT_MS
  const expiresAt = performance.now() + timeoutMs
  const deadline = new AbortController()
  const timeoutError = new Error('Folder repository scan timed out')
  const timer = setTimeout(() => deadline.abort(timeoutError), timeoutMs)
  const signal = args.signal ? AbortSignal.any([args.signal, deadline.signal]) : deadline.signal
  const readFingerprint = async (): Promise<SettingsIdentity | null> =>
    waitForPromiseWithSignal(
      getFolderReposSettings(args.target, args.folderWorktree, { timeoutMs, signal }),
      signal
    ).then(
      (settings) => ({
        fingerprint: settings.fingerprint,
        ...(settings.folderPath !== undefined ? { folderPath: settings.folderPath } : {})
      }),
      () => {
        signal.throwIfAborted()
        return null
      }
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
    args.onRootChecked?.(!moved, settings)
  }
  try {
    signal.throwIfAborted()
    const fingerprint = args.force ? undefined : await readFingerprint()
    if (fingerprint !== undefined) {
      checkRoot(fingerprint)
    }
    const existing = inFlight.get(args.rootKey)
    if (
      existing &&
      !args.force &&
      fingerprint !== undefined &&
      sameSettings(
        await waitForPromiseWithSignal(
          existing.fingerprint.catch(() => null),
          signal
        ),
        fingerprint
      )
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
        args.scanId,
        {
          signal,
          startScan: () => {
            signal.throwIfAborted()
            const remaining = Math.ceil(expiresAt - performance.now())
            // The host's scan schema accepts a minimum of 500 ms.
            if (remaining < 500) {
              throw timeoutError
            }
            clearTimeout(timer)
            if (args.scanId) {
              args.onScanId?.(args.scanId)
            }
            return remaining
          }
        }
      )
      // A forced scan may finish before the stale one it superseded; only the latest request writes.
      if (latestRequestByRoot.get(args.rootKey) === sequence && !isPartialFolderReposScan(result)) {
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
  } finally {
    clearTimeout(timer)
  }
}
