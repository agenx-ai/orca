import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { FolderNestedRepoScanResult } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import { createNonSecureContextUuid } from '../../../../../../shared/identifiers/non-secure-context-uuid'
import { useSourceControlWatchConsumer } from '@/components/editor/external-changes/watching/source-control-watch-consumers'
import {
  folderReposResultSettings,
  folderReposResultWithBranch,
  folderReposScanResultToShow,
  isPartialFolderReposScan,
  loadFolderRepos,
  peekFolderRepos,
  updateFolderRepoBranch,
  type SettingsIdentity
} from './folder-repos-cache'
import { useFolderReposScanProgress } from './use-folder-repos-scan-progress'
import { useFolderReposSettingsRecheck } from './use-folder-repos-settings-recheck'
import { useFolderReposWatch } from './use-folder-repos-watch'
import { useFolderReposDisconnected, useFolderReposTransportReady } from './use-folder-repo-actions'

// Roots whose cached scan went stale while hidden or unmounted; the next scan must bypass freshness.
const staleFolderReposRoots = new Set<string>()

export function useFolderReposScan(args: {
  enabled: boolean
  includeRootRepo: boolean
  rootKey: string | null
  folderWorktree: string | null
  folderPath: string | null
  connectionId?: string | null
  target: RuntimeClientTarget | null
}) {
  const {
    enabled,
    includeRootRepo,
    rootKey,
    folderWorktree,
    folderPath,
    connectionId,
    target: rawTarget
  } = args
  const targetKind = rawTarget?.kind ?? null
  const runtimeEnvironmentId = rawTarget?.kind === 'environment' ? rawTarget.environmentId : null
  // Stabilize by value so parent re-renders with a fresh target object do not re-trigger scans or watch teardown.
  const target = useMemo<RuntimeClientTarget | null>(() => {
    if (targetKind === 'local') {
      return { kind: 'local' }
    }
    if (targetKind === 'environment' && runtimeEnvironmentId !== null) {
      return { kind: 'environment', environmentId: runtimeEnvironmentId }
    }
    return null
  }, [runtimeEnvironmentId, targetKind])
  const scanControl = useFolderReposScanProgress({ target, folderWorktree })
  const { startPreflight, begin: beginScan, end: endScan } = scanControl
  const [result, setResult] = useState<FolderNestedRepoScanResult | null>(() =>
    rootKey ? (peekFolderRepos(rootKey)?.result ?? null) : null
  )
  const [resultRootKey, setResultRootKey] = useState<string | null>(rootKey)
  const [settingsVerified, setSettingsVerified] = useState(false)
  const [rootVerified, setRootVerified] = useState(false)
  const [loading, setLoading] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [stopped, setStopped] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rescanVersion, setRescanVersion] = useState(0)
  const requestToken = useRef(0)
  const runningToken = useRef<number | null>(null)
  const manualRescanPending = useRef(false)
  // Last settings seen or used, so a failed scan can still notice later edits or a moved root.
  const settingsBaseline = useRef<SettingsIdentity | 'partial' | null>(null)
  const scopedSettingsChangeVersion = useRef(0)
  const runRef = useRef<((force: boolean) => Promise<void>) | null>(null)
  // Set while the host was unreachable or a scan failed before it was ready; cleared by the one rescan on return.
  const reconnectRescanPending = useRef(false)
  const transportReady = useFolderReposTransportReady(target, connectionId ?? null)
  const transportReadyRef = useRef(transportReady)
  useEffect(() => {
    transportReadyRef.current = transportReady
  })
  // Lets the watch handler decide which deletes removed a checkout without rescanning for file churn.
  const knownRepoPaths = useRef<readonly string[]>([])
  knownRepoPaths.current =
    resultRootKey === rootKey ? (result?.repos.map((repo) => repo.relativePath) ?? []) : []

  // Watch the folder root so a new or removed checkout appears without Rescan.
  useSourceControlWatchConsumer(
    `folder-repos-scan:${rootKey ?? folderWorktree ?? ''}`,
    enabled && folderWorktree && folderPath
      ? {
          worktreeId: folderWorktree,
          worktreePath: folderPath,
          connectionId: connectionId ?? undefined,
          runtimeEnvironmentId
        }
      : null
  )

  const {
    beginScan: beginWatchScan,
    clearKnownAtStart: clearWatchKnownAtStart,
    settleScan: settleWatchScan
  } = useFolderReposWatch({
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
    staleRoots: staleFolderReposRoots
  })

  const applyResult = useCallback((key: string, next: FolderNestedRepoScanResult): void => {
    setResult(next)
    setResultRootKey(key)
  }, [])

  const run = useCallback(
    async (force: boolean): Promise<void> => {
      if (!enabled || !rootKey || !folderWorktree || !target) {
        return
      }
      const token = ++requestToken.current
      runningToken.current = token
      const preflight = startPreflight()
      setSettingsVerified(false)
      setRootVerified(false)
      let cached = peekFolderRepos(rootKey)
      beginWatchScan(
        cached ? cached.result.repos.map((repo) => repo.relativePath) : knownRepoPaths.current
      )
      let settledResult: FolderNestedRepoScanResult | null = null
      let preflightSettings: SettingsIdentity | null = null
      if (cached) {
        applyResult(rootKey, cached.result)
      }
      setLoading(cached === undefined)
      // Non-forced checks against a cached list return without scanning when fresh; mark scanning once a real scan starts.
      setScanning(cached === undefined || force)
      setStopped(false)
      setError(null)
      try {
        // Always verify the cached entry's settings fingerprint, even while it is fresh.
        const loaded = await loadFolderRepos({
          rootKey,
          target,
          folderWorktree,
          options: { includeRootRepo },
          force,
          signal: preflight,
          scanId: createNonSecureContextUuid(),
          onScanId: (scanId) => {
            if (token === requestToken.current) {
              setScanning(true)
              beginScan(scanId)
            }
          },
          onRootChecked: (sameRoot, settings) => {
            if (token !== requestToken.current) {
              return
            }
            preflightSettings = settings
            if (!sameRoot && cached) {
              // Another real folder's list: drop it now, never as a fallback for a failed scan.
              cached = undefined
              clearWatchKnownAtStart()
              setResult(null)
              setResultRootKey(rootKey)
              setLoading(true)
              setScanning(true)
            }
            setRootVerified(true)
          }
        })
        const next = loaded.result
        if (token === requestToken.current) {
          const shown = folderReposScanResultToShow(next, cached?.result)
          settledResult = shown
          applyResult(rootKey, shown)
          setStopped(next.stopped)
          const partial = isPartialFolderReposScan(next)
          settingsBaseline.current = partial
            ? (preflightSettings ?? settingsBaseline.current ?? 'partial')
            : folderReposResultSettings(next)
          setSettingsVerified(!partial)
          setRootVerified(true)
          if (force && !partial) {
            staleFolderReposRoots.delete(rootKey)
          }
          if (manualRescanPending.current) {
            manualRescanPending.current = false
            if (!partial) {
              setRescanVersion((version) => version + 1)
            }
          }
        }
      } catch (scanError) {
        if (token === requestToken.current) {
          manualRescanPending.current = false
          const message = scanError instanceof Error ? scanError.message : 'Repository scan failed'
          const cancelled = preflight.aborted || message === 'request_aborted'
          if (cancelled) {
            settingsBaseline.current = preflightSettings ?? settingsBaseline.current ?? 'partial'
          }
          setStopped(cancelled)
          setError(cancelled ? null : message)
        }
        if (!transportReadyRef.current) {
          reconnectRescanPending.current = true
        }
      }
      // Why not `finally`: React Compiler skips functions with one; the catch above never throws.
      if (token === requestToken.current) {
        endScan()
        runningToken.current = null
        setLoading(false)
        setScanning(false)
        settleWatchScan(rootKey, settledResult)
      }
    },
    [
      applyResult,
      beginScan,
      beginWatchScan,
      clearWatchKnownAtStart,
      enabled,
      endScan,
      folderWorktree,
      includeRootRepo,
      rootKey,
      settleWatchScan,
      startPreflight,
      target
    ]
  )
  runRef.current = run

  // Resets presentation state when the folder root changes and seeds it from the shared cache.
  useEffect(() => {
    setSettingsVerified(false)
    setRootVerified(false)
    const cached = rootKey ? peekFolderRepos(rootKey) : undefined
    settingsBaseline.current = cached ? folderReposResultSettings(cached.result) : null
    if (cached) {
      applyResult(rootKey!, cached.result)
    } else {
      setResult(null)
      setResultRootKey(rootKey)
    }
    setError(null)
    setLoading(false)
    manualRescanPending.current = false
    reconnectRescanPending.current = false
    if (!enabled || !rootKey || !folderWorktree || !target) {
      return
    }
    // A fresh cache renders immediately; the settings fingerprint still decides whether to rescan.
    void run(staleFolderReposRoots.has(rootKey))
  }, [applyResult, enabled, folderWorktree, rootKey, target, run])

  const rescan = useCallback((): void => {
    manualRescanPending.current = true
    void run(true)
  }, [run])

  const updateRepoBranch = useCallback(
    (relativePath: string, branch: string | null): void => {
      if (!rootKey || resultRootKey !== rootKey) {
        return
      }
      updateFolderRepoBranch(rootKey, relativePath, branch)
      setResult((prev) => (prev ? folderReposResultWithBranch(prev, relativePath, branch) : null))
    },
    [resultRootKey, rootKey]
  )

  useFolderReposSettingsRecheck({
    enabled,
    rootKey,
    folderWorktree,
    target,
    runningToken,
    requestToken,
    settingsBaseline,
    scopedSettingsChangeVersion,
    run
  })

  // A scan missed while the host was unreachable keeps the same fingerprint; rescan once it answers again.
  const disconnected = useFolderReposDisconnected(target, connectionId ?? null)
  useEffect(() => {
    if (disconnected) {
      reconnectRescanPending.current = true
    }
  }, [disconnected])
  useEffect(() => {
    if (!transportReady || !reconnectRescanPending.current) {
      return
    }
    reconnectRescanPending.current = false
    void runRef.current?.(true)
  }, [transportReady])

  return {
    result: resultRootKey === rootKey ? result : null,
    /** The shown result's settings fingerprint came back from the runtime. */
    settingsVerified,
    /** The host confirmed the shown list belongs to this real root. */
    rootVerified,
    loading,
    /** Includes background rescans with a cached result. */
    scanning,
    scanProgress: scanControl.progress,
    stopped,
    error,
    rescan,
    rescanVersion,
    cancelScan: scanControl.cancel,
    updateRepoBranch
  }
}
