import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { QuickOpenDirectPathStatResult } from '@/runtime/files/metadata/runtime-file-metadata-client'
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import {
  getFileExplorerOperationRoute,
  useFileListOperationOwner
} from '@/components/right-sidebar/file-explorer/navigation/file-explorer-operation-owner'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import {
  computeQuickOpenDirectPathCandidates,
  IDLE_QUICK_OPEN_DIRECT_PATH_STATE,
  probeQuickOpenAbsoluteDirectPath,
  probeQuickOpenRelativeDirectPath,
  type QuickOpenDirectPathState,
  type RelativeDirectPathProbeResult
} from './quick-open-direct-path-resolution'

export {
  probeQuickOpenAbsoluteDirectPath,
  probeQuickOpenRelativeDirectPath,
  resolveQuickOpenDisplayItems,
  resolveQuickOpenEffectiveTarget,
  resolveQuickOpenSubmitTarget,
  type QuickOpenDirectPathState,
  type QuickOpenDisplayItem,
  type QuickOpenDisplayResolution
} from './quick-open-direct-path-resolution'

const RELATIVE_DIRECT_STAT_DEBOUNCE_MS = 30

type DirectStatSnapshot = {
  key: string
  relativeMatchPath: string | null
  absoluteStat: QuickOpenDirectPathStatResult | null
  absoluteDisplayPath: string | null
  matchedLiteralAbsolute: boolean
  matchedLiteralRelative: boolean
}

const EMPTY_SNAPSHOT: DirectStatSnapshot = {
  key: '',
  relativeMatchPath: null,
  absoluteStat: null,
  absoluteDisplayPath: null,
  matchedLiteralAbsolute: false,
  matchedLiteralRelative: false
}

export function useQuickOpenDirectPath({
  enabled,
  worktreeId,
  worktreePath,
  rawQuery,
  pathQuery,
  knownFiles
}: {
  enabled: boolean
  worktreeId: string | null
  worktreePath: string | null
  rawQuery?: string
  pathQuery: string
  knownFiles: readonly string[]
}): QuickOpenDirectPathState {
  const operationOwner = useFileListOperationOwner(worktreeId)
  const operationRoute = getFileExplorerOperationRoute(operationOwner)
  const runtimeEnvironmentId =
    operationOwner.kind === 'runtime' ? operationOwner.environmentId : null
  const connectionId = operationRoute?.connectionId

  const {
    trimmed,
    rawTrimmed,
    isDirectAbsolute,
    normalizedParsedRelative,
    normalizedLiteralRelative,
    hasDistinctLiteralRelative,
    exactKnownParsedRelative,
    immediateRelativePath,
    immediateRelativeMatchedLiteral,
    needsRelativeProbe
  } = computeQuickOpenDirectPathCandidates({ worktreePath, rawQuery, pathQuery, knownFiles })
  const requestKey =
    enabled &&
    worktreeId &&
    worktreePath &&
    operationRoute &&
    (isDirectAbsolute || needsRelativeProbe)
      ? `${worktreeId}\n${worktreePath}\n${runtimeEnvironmentId ?? ''}\n${connectionId ?? ''}\n${isDirectAbsolute ? `${rawTrimmed}\n${trimmed}` : `${normalizedLiteralRelative ?? ''}\n${normalizedParsedRelative ?? ''}\n${exactKnownParsedRelative !== null ? '1' : '0'}`}`
      : ''

  const [trackedRequestKey, setTrackedRequestKey] = useState(requestKey)
  const [snapshot, setSnapshot] = useState<DirectStatSnapshot>(EMPTY_SNAPSHOT)
  if (requestKey !== trackedRequestKey) {
    setTrackedRequestKey(requestKey)
    if (snapshot.key !== '') {
      setSnapshot(EMPTY_SNAPSHOT)
    }
  }
  const activeRelativeProbeRef = useRef<{
    key: string
    startNow: () => Promise<RelativeDirectPathProbeResult>
  } | null>(null)

  useEffect(() => {
    if (!requestKey || !worktreeId || !worktreePath) {
      return
    }
    let cancelled = false
    const controller = new AbortController()
    const context = {
      target: runtimeTargetForOwnerEnvironment(runtimeEnvironmentId),
      worktreeId,
      worktreePath,
      connectionId
    }

    if (isDirectAbsolute) {
      void probeQuickOpenAbsoluteDirectPath({
        context,
        rawPath: rawTrimmed,
        parsedPath: trimmed,
        signal: controller.signal,
        userNamedAccess: userNamedFileAccess()
      }).then((probed) => {
        if (cancelled) {
          return
        }
        setSnapshot({
          key: requestKey,
          relativeMatchPath: null,
          absoluteStat: probed.absoluteStat,
          absoluteDisplayPath: probed.absoluteDisplayPath,
          matchedLiteralAbsolute: probed.matchedLiteralAbsolute,
          matchedLiteralRelative: false
        })
      })
      return () => {
        cancelled = true
        controller.abort()
      }
    }

    let probePromise: Promise<RelativeDirectPathProbeResult> | null = null
    let timer: number | null = null
    const startRelativeProbe = (): Promise<RelativeDirectPathProbeResult> => {
      if (probePromise !== null) {
        return probePromise
      }
      if (timer !== null) {
        window.clearTimeout(timer)
        timer = null
      }
      probePromise = probeQuickOpenRelativeDirectPath({
        context,
        literalPath: normalizedLiteralRelative,
        parsedPath: normalizedParsedRelative,
        parsedKnownToExist: exactKnownParsedRelative !== null,
        signal: controller.signal,
        userNamedAccess: userNamedFileAccess()
      }).then((probed) => {
        if (!cancelled) {
          setSnapshot({
            key: requestKey,
            relativeMatchPath: probed.relativeMatchPath,
            absoluteStat: null,
            absoluteDisplayPath: null,
            matchedLiteralAbsolute: false,
            matchedLiteralRelative: probed.matchedLiteralRelative
          })
        }
        return probed
      })
      return probePromise
    }

    activeRelativeProbeRef.current = { key: requestKey, startNow: startRelativeProbe }
    timer = window.setTimeout(() => {
      timer = null
      void startRelativeProbe()
    }, RELATIVE_DIRECT_STAT_DEBOUNCE_MS)
    return () => {
      cancelled = true
      if (timer !== null) {
        window.clearTimeout(timer)
      }
      controller.abort()
      if (activeRelativeProbeRef.current?.key === requestKey) {
        activeRelativeProbeRef.current = null
      }
    }
  }, [
    requestKey,
    worktreeId,
    worktreePath,
    rawTrimmed,
    trimmed,
    normalizedLiteralRelative,
    normalizedParsedRelative,
    exactKnownParsedRelative,
    isDirectAbsolute,
    runtimeEnvironmentId,
    connectionId
  ])

  const resolvePendingLiteralRelative =
    useCallback(async (): Promise<RelativeDirectPathProbeResult> => {
      if (immediateRelativePath !== null) {
        return {
          relativeMatchPath: immediateRelativePath,
          matchedLiteralRelative: immediateRelativeMatchedLiteral
        }
      }
      if (!requestKey || isDirectAbsolute || !hasDistinctLiteralRelative) {
        return { relativeMatchPath: null, matchedLiteralRelative: false }
      }
      if (snapshot.key === requestKey) {
        return {
          relativeMatchPath: snapshot.relativeMatchPath,
          matchedLiteralRelative: snapshot.matchedLiteralRelative
        }
      }
      const active = activeRelativeProbeRef.current
      if (active && active.key === requestKey) {
        return active.startNow()
      }
      if (!worktreeId || !worktreePath) {
        return { relativeMatchPath: null, matchedLiteralRelative: false }
      }
      return probeQuickOpenRelativeDirectPath({
        context: {
          target: runtimeTargetForOwnerEnvironment(runtimeEnvironmentId),
          worktreeId,
          worktreePath,
          connectionId
        },
        literalPath: normalizedLiteralRelative,
        parsedPath: normalizedParsedRelative,
        parsedKnownToExist: exactKnownParsedRelative !== null,
        userNamedAccess: userNamedFileAccess()
      })
    }, [
      immediateRelativePath,
      immediateRelativeMatchedLiteral,
      requestKey,
      isDirectAbsolute,
      hasDistinctLiteralRelative,
      snapshot.key,
      snapshot.relativeMatchPath,
      snapshot.matchedLiteralRelative,
      worktreeId,
      worktreePath,
      runtimeEnvironmentId,
      connectionId,
      normalizedLiteralRelative,
      normalizedParsedRelative,
      exactKnownParsedRelative
    ])

  return useMemo<QuickOpenDirectPathState>(() => {
    if (immediateRelativePath !== null) {
      return {
        relativeMatchPath: immediateRelativePath,
        absoluteStat: null,
        absoluteDisplayPath: null,
        matchedLiteralAbsolute: false,
        matchedLiteralRelative: immediateRelativeMatchedLiteral,
        pending: false,
        pendingLiteralRelative: false,
        resolvePendingLiteralRelative
      }
    }
    if (!requestKey) {
      return IDLE_QUICK_OPEN_DIRECT_PATH_STATE
    }
    if (snapshot.key !== requestKey) {
      return {
        relativeMatchPath: null,
        absoluteStat: null,
        absoluteDisplayPath: null,
        matchedLiteralAbsolute: false,
        matchedLiteralRelative: false,
        pending: true,
        pendingLiteralRelative: !isDirectAbsolute && hasDistinctLiteralRelative,
        resolvePendingLiteralRelative
      }
    }
    return {
      relativeMatchPath: snapshot.relativeMatchPath,
      absoluteStat: snapshot.absoluteStat,
      absoluteDisplayPath: snapshot.absoluteDisplayPath,
      matchedLiteralAbsolute: snapshot.matchedLiteralAbsolute,
      matchedLiteralRelative: snapshot.matchedLiteralRelative,
      pending: false,
      pendingLiteralRelative: false,
      resolvePendingLiteralRelative
    }
  }, [
    immediateRelativePath,
    immediateRelativeMatchedLiteral,
    requestKey,
    snapshot,
    isDirectAbsolute,
    hasDistinctLiteralRelative,
    resolvePendingLiteralRelative
  ])
}
