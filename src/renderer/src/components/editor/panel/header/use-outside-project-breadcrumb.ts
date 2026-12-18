import { useEffect, useState } from 'react'
import { getRuntimeTargetForFileOwner } from '@/lib/files/access/file-owner-runtime-target'
import { getRelativePathInsideRoot } from '@/lib/path'
import { useRuntimeHostStatusSelector } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { isWindowsAbsolutePathLike } from '../../../../../../shared/file-access/cross-platform-path'
import type { FilesystemPathFlavor } from '../../../../../../shared/file-access/filesystem-path-flavor'
import type { RuntimeEnvironmentStatus } from '../../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { lastVerifiedRuntimeStatus } from '../../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { isBreadcrumbEligibleFile } from './editor-path-breadcrumbs'
import {
  canBrowseOutsideProjectPath,
  normalizeOutsideProjectPath
} from './editor-path-breadcrumbs-outside'
import {
  cachedOutsideProjectPathFlavor,
  environmentToProbeForOutsideProjectPathFlavor,
  probeOutsideProjectPathFlavor
} from './outside-project-path-flavor-cache'

function selectHostPathFlavor(
  entry: RuntimeEnvironmentStatus | undefined
): FilesystemPathFlavor | null {
  const platform = lastVerifiedRuntimeStatus(entry)?.hostPlatform
  return platform === undefined ? null : platform === 'win32' ? 'win32' : 'posix'
}

/**
 * Resolves whether the active file lies outside the project after lexical `.`/`..` normalization,
 * which host lists its folders, and in which path flavor those folders are spelled.
 */
export function useOutsideProjectBreadcrumb(args: {
  activeFile: OpenFile
  worktreePath: string | null
}) {
  const { activeFile, worktreePath } = args
  const targetKind = useAppStore(
    (state) =>
      getRuntimeTargetForFileOwner(state, activeFile.worktreeId, activeFile.runtimeEnvironmentId)
        ?.kind ?? null
  )
  const ownerEnvironmentId = useAppStore((state) => {
    const target = getRuntimeTargetForFileOwner(
      state,
      activeFile.worktreeId,
      activeFile.runtimeEnvironmentId
    )
    return target?.kind === 'environment' ? target.environmentId : null
  })
  const statusPathFlavor = useRuntimeHostStatusSelector(
    targetKind === 'environment' ? ownerEnvironmentId : null,
    selectHostPathFlavor
  )
  const localPathFlavor: FilesystemPathFlavor =
    window.api?.platform?.get().platform === 'win32' ? 'win32' : 'posix'
  const worktreePathFlavor: FilesystemPathFlavor =
    worktreePath !== null && isWindowsAbsolutePathLike(worktreePath) ? 'win32' : 'posix'
  const filePathFlavor: FilesystemPathFlavor = isWindowsAbsolutePathLike(activeFile.filePath)
    ? 'win32'
    : worktreePathFlavor
  const [probedPathFlavor, setProbedPathFlavor] = useState<{
    environmentId: string
    flavor: FilesystemPathFlavor
  } | null>(null)
  const cachedPathFlavor =
    ownerEnvironmentId === null ? null : cachedOutsideProjectPathFlavor(ownerEnvironmentId)
  const resolutionPathFlavor =
    targetKind === 'environment'
      ? (statusPathFlavor ?? cachedPathFlavor ?? filePathFlavor)
      : filePathFlavor
  const normalizedFilePath = normalizeOutsideProjectPath(activeFile.filePath, resolutionPathFlavor)
  const isOutsideProjectPath =
    worktreePath !== null && getRelativePathInsideRoot(normalizedFilePath, worktreePath) === null
  const outsideProjectPathSupported = canBrowseOutsideProjectPath({
    isOutsideProjectPath,
    targetKind,
    ...(activeFile.externalSshTargetId === undefined
      ? {}
      : { externalSshTargetId: activeFile.externalSshTargetId })
  })
  const eligibleForBreadcrumbs = isBreadcrumbEligibleFile(activeFile, {
    allowOutsideProjectPath: outsideProjectPathSupported
  })

  const environmentIdToProbe = environmentToProbeForOutsideProjectPathFlavor({
    eligibleForBreadcrumbs,
    outsideProjectPathSupported,
    targetKind,
    environmentId: ownerEnvironmentId,
    statusPathFlavor
  })

  useEffect(() => {
    if (environmentIdToProbe === null) {
      return
    }
    let stale = false
    void probeOutsideProjectPathFlavor(environmentIdToProbe)
      .then((flavor) => {
        if (!stale) {
          setProbedPathFlavor({ environmentId: environmentIdToProbe, flavor })
        }
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [activeFile.id, activeFile.filePath, environmentIdToProbe])

  const outsideProjectPathFlavor =
    targetKind === 'environment'
      ? (statusPathFlavor ??
        cachedPathFlavor ??
        (probedPathFlavor?.environmentId === ownerEnvironmentId ? probedPathFlavor.flavor : null))
      : localPathFlavor

  return {
    isOutsideProjectPath,
    normalizedFilePath,
    outsideProjectPathSupported,
    outsideProjectPathFlavor,
    outsideProjectEnvironmentId: targetKind === 'environment' ? ownerEnvironmentId : null,
    eligibleForBreadcrumbs
  }
}
