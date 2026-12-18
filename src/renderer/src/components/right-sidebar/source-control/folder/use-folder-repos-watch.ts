import { useCallback, useEffect, useRef } from 'react'
import { errnoCodeOrUnknown } from '../../../../../../shared/errors/errno-code'
import type { FolderNestedRepoScanResult } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import {
  ORCA_WORKTREE_FILE_CHANGE_EVENT,
  type WorktreeFileChangeEventDetail
} from '@/runtime/files/watching/worktree-file-change-event'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import {
  classifyFolderRepoLayoutChanges,
  createInFlightRepoRemovals,
  directoryMayContainRepo,
  inFlightRemovalsAffectNewRepos,
  recordInFlightRemovedPaths,
  resetInFlightRepoRemovals
} from './folder-repos-watch-filter'

const WATCH_RESCAN_DEBOUNCE_MS = 500
const MAX_WATCH_DIRECTORY_PROBES = 4
// A slow `git init` can still be writing after the first rescan, so look once more.
const WATCH_MARKER_FOLLOW_UP_MS = 1_500

function probeFailedWithMissingDirectory(error: unknown): boolean {
  const code = errnoCodeOrUnknown(error)
  if (code !== 'unknown') {
    return code === 'ENOENT'
  }
  // Desktop IPC and paired RPC preserve the Node message but not the original errno.
  return (
    error instanceof Error &&
    /^(?:Error invoking remote method 'fs:readDir': (?:Error: )?)?ENOENT: no such file or directory(?:,|$)/.test(
      error.message
    )
  )
}

/** Watches the folder root so a new or removed checkout appears without Rescan. */
export function useFolderReposWatch(args: {
  enabled: boolean
  rootKey: string | null
  folderWorktree: string | null
  folderPath: string | null
  connectionId?: string | null
  target: RuntimeClientTarget | null
  runtimeEnvironmentId: string | null
  knownRepoPaths: { current: readonly string[] }
  runningToken: { current: number | null }
  runRef: { current: ((force: boolean) => Promise<void>) | null }
  scopedSettingsChangeVersion: { current: number }
  staleRoots: Set<string>
}): {
  beginScan: (knownAtStart: readonly string[]) => void
  clearKnownAtStart: () => void
  settleScan: (settledRootKey: string, shown: FolderNestedRepoScanResult | null) => void
} {
  const {
    enabled,
    rootKey,
    folderWorktree,
    folderPath,
    connectionId,
    target,
    runtimeEnvironmentId,
    knownRepoPaths,
    runningToken,
    runRef,
    scopedSettingsChangeVersion,
    staleRoots
  } = args
  // A root change seen mid-scan reruns once the current one settles.
  const watchRescanPending = useRef(false)
  const watchMissedWhileHidden = useRef(false)
  const knownAtStart = useRef<readonly string[]>([])
  const inFlightRemovals = useRef(createInFlightRepoRemovals())

  const beginScan = useCallback((known: readonly string[]): void => {
    knownAtStart.current = known
    resetInFlightRepoRemovals(inFlightRemovals.current)
  }, [])

  const clearKnownAtStart = useCallback((): void => {
    knownAtStart.current = []
  }, [])

  const settleScan = useCallback(
    (settledRootKey: string, shown: FolderNestedRepoScanResult | null): void => {
      if (
        shown &&
        inFlightRemovalsAffectNewRepos(
          inFlightRemovals.current,
          shown.folderPath,
          knownAtStart.current,
          shown.repos.map((repo) => repo.relativePath)
        )
      ) {
        watchRescanPending.current = true
        staleRoots.add(settledRootKey)
      }
      resetInFlightRepoRemovals(inFlightRemovals.current)
      if (!watchRescanPending.current) {
        return
      }
      watchRescanPending.current = false
      if (document.visibilityState !== 'visible') {
        watchMissedWhileHidden.current = true
      } else {
        // The marker change invalidates the cached scan, so bypass its freshness window.
        queueMicrotask(() => void runRef.current?.(true))
      }
    },
    [runRef, staleRoots]
  )

  useEffect(() => {
    if (!enabled || !rootKey || !folderPath || !folderWorktree || !target) {
      return
    }
    let timer: number | null = null
    let followUpTimer: number | null = null
    let scanGeneration = 0
    let rescanRequired = false
    let probing = false
    let disposed = false
    const directories = new Set<string>()
    const fileScope = {
      target,
      worktreeId: folderWorktree,
      worktreePath: folderPath,
      connectionId: connectionId ?? undefined
    }
    const rescan = (): void => {
      staleRoots.add(rootKey)
      if (document.visibilityState !== 'visible') {
        watchMissedWhileHidden.current = true
        return
      }
      scanGeneration += 1
      if (runningToken.current !== null) {
        watchRescanPending.current = true
      } else {
        void runRef.current?.(true)
      }
    }
    const schedule = (): void => {
      if (document.visibilityState !== 'visible' || timer !== null) {
        return
      }
      timer = window.setTimeout(() => {
        timer = null
        if (document.visibilityState !== 'visible') {
          return
        }
        if (rescanRequired) {
          rescanRequired = false
          directories.clear()
          rescan()
          return
        }
        if (probing || directories.size === 0) {
          return
        }
        const paths = [...directories]
        directories.clear()
        const probeGeneration = scanGeneration
        probing = true
        void Promise.all(
          paths.map((path) =>
            readRuntimeDirectory(fileScope, path, { followSymlinks: false }).then(
              directoryMayContainRepo,
              (error: unknown) => !probeFailedWithMissingDirectory(error)
            )
          )
        ).then((mayContainRepo) => {
          probing = false
          if (disposed) {
            return
          }
          if (
            probeGeneration === scanGeneration &&
            !rescanRequired &&
            mayContainRepo.includes(true)
          ) {
            rescan()
          }
          if (directories.size > 0) {
            schedule()
          }
        })
      }, WATCH_RESCAN_DEBOUNCE_MS)
    }
    const scheduleMarkerFollowUp = (): void => {
      if (followUpTimer !== null) {
        return
      }
      followUpTimer = window.setTimeout(() => {
        followUpTimer = null
        rescan()
      }, WATCH_MARKER_FOLLOW_UP_MS)
    }
    const handleFsChanged = (event: Event): void => {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the source-control watch only dispatches events of this detail shape.
      const detail = (event as CustomEvent<WorktreeFileChangeEventDetail>).detail
      if (!detail || (detail.runtimeEnvironmentId ?? null) !== runtimeEnvironmentId) {
        return
      }
      const payload = detail.payload
      if (
        normalizeRuntimePathForComparison(payload.worktreePath) !==
          normalizeRuntimePathForComparison(folderPath) ||
        (payload.connectionId ?? null) !== (connectionId ?? null)
      ) {
        return
      }
      // The watch prunes `.git`, so record paths removed mid-scan and match them against newly
      // discovered repos once the scan settles.
      if (runningToken.current !== null) {
        recordInFlightRemovedPaths(
          inFlightRemovals.current,
          payload,
          folderPath,
          knownRepoPaths.current
        )
      }
      const layout = classifyFolderRepoLayoutChanges(payload, folderPath, knownRepoPaths.current)
      if (layout.scopedSettingsChanged) {
        scopedSettingsChangeVersion.current += 1
      }
      if (layout.rescan) {
        rescanRequired = true
        staleRoots.add(rootKey)
      } else if (!rescanRequired) {
        for (const path of layout.directories) {
          directories.add(path)
          if (directories.size > MAX_WATCH_DIRECTORY_PROBES) {
            rescanRequired = true
            staleRoots.add(rootKey)
            break
          }
        }
      }
      if (layout.rescan || layout.directories.length > 0) {
        schedule()
      }
      if (layout.followUp) {
        scheduleMarkerFollowUp()
      }
    }
    const handleVisibility = (): void => {
      if (document.visibilityState !== 'visible') {
        return
      }
      if (watchMissedWhileHidden.current) {
        watchMissedWhileHidden.current = false
        rescanRequired = true
      }
      if (rescanRequired || directories.size > 0) {
        schedule()
      }
    }
    window.addEventListener(ORCA_WORKTREE_FILE_CHANGE_EVENT, handleFsChanged)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      disposed = true
      if (rescanRequired || probing || directories.size > 0) {
        staleRoots.add(rootKey)
        if (document.visibilityState !== 'visible') {
          watchMissedWhileHidden.current = true
        }
      }
      if (timer !== null) {
        window.clearTimeout(timer)
      }
      if (followUpTimer !== null) {
        window.clearTimeout(followUpTimer)
      }
      window.removeEventListener(ORCA_WORKTREE_FILE_CHANGE_EVENT, handleFsChanged)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [
    connectionId,
    enabled,
    folderPath,
    folderWorktree,
    knownRepoPaths,
    rootKey,
    runRef,
    runningToken,
    runtimeEnvironmentId,
    scopedSettingsChangeVersion,
    staleRoots,
    target
  ])

  return { beginScan, clearKnownAtStart, settleScan }
}
