import { useMemo } from 'react'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'

type UseFileExplorerTreeRuntimeValuesParams = {
  ownerRuntimeEnvironmentId: string | null
  activeWorktreeId: string | null
  worktreePath: string | null
  connectionId: string | undefined
}

export function useFileExplorerTreeRuntimeValues({
  ownerRuntimeEnvironmentId,
  activeWorktreeId,
  worktreePath,
  connectionId
}: UseFileExplorerTreeRuntimeValuesParams): {
  runtimeDownloadContext: RuntimeFileOperationArgs | null
  isWindows: boolean
} {
  const runtimeDownloadContext = useMemo(
    () =>
      ownerRuntimeEnvironmentId && activeWorktreeId && worktreePath
        ? {
            target: runtimeTargetForOwnerEnvironment(ownerRuntimeEnvironmentId),
            worktreeId: activeWorktreeId,
            worktreePath,
            connectionId
          }
        : null,
    [activeWorktreeId, connectionId, ownerRuntimeEnvironmentId, worktreePath]
  )
  const isWindows = useMemo(() => navigator.userAgent.includes('Windows'), [])

  return { runtimeDownloadContext, isWindows }
}
