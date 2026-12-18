import { useCallback, useRef, useState } from 'react'
import { track } from '@/diagnostics/telemetry/telemetry'
import { toast } from 'sonner'
import { statUserOpenedPath } from '@/lib/files/access/user-opened-local-path'
import { getFolderWorkspacePathStatusTitle } from '@/lib/workspace/paths/folder-workspace-path-status'
import { isGitRepoKind } from '../../../../../../shared/repository/repo-kind'
import {
  buildNestedRepoScanTelemetry,
  createNestedRepoTelemetryAttemptId,
  type NestedRepoTelemetryRuntimeKind
} from '../../../../../../shared/telemetry/nested-repo-telemetry'
import type { NestedRepoScanResult } from '../../../../../../shared/project/groups/project-group-types'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { WorktreeFetchOptions } from '@/store/slices/worktrees/listing/worktree-fetch-options'
import {
  createNestedRepoScanId,
  type AddRepoDirectoryEntry,
  type AddRepoProjectGroupChoice
} from './add-repo-dialog-types'
import type { CompleteGitRepoAdd } from '../completion/use-complete-git-repo-add'
import { worktreeRefreshOptions } from '../host-selection/add-repo-runtime-owner'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import {
  wslHostWindowsDriveRefusalForLinuxPath,
  type WslHostWindowsDriveRefusal
} from '../../../../../../shared/remote-runtime/wsl-hosts/wsl-host-windows-drive-refusal'
import { getWindowsPathAccess } from '@/lib/files/os-open/windows-path-access'
import { showWslHostWindowsDriveRefusal } from '@/lib/workspace/creation/wsl-host-windows-drive-refusal-toast'
import type { AddRepoPathOptions } from '@/store/repos/repo-state'
import { addRepoBusyLabels } from './add-repo-busy-labels'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ShowNestedRepoReviewArgs } from '../nested-import/useAddRepoNestedReviewState'

export function useAddRepoServerPathFlow({
  addRepoPath,
  addNonGitFolder,
  activeRuntimeEnvironmentId,
  directoryEntry,
  closeModal,
  fetchWorktrees,
  getNestedRepoRuntimeKind,
  scanNestedRepos,
  setActiveNestedScanId,
  setNestedScanInProgress,
  showNestedRepoReview,
  onGitRepoReady,
  setAddProjectBusyLabel,
  onWindowsDriveRefusal
}: {
  addRepoPath: (
    path: string,
    kind?: 'git' | 'folder',
    options?: AddRepoPathOptions
  ) => Promise<Repo | null>
  addNonGitFolder: (path: string, options?: AddRepoPathOptions) => Promise<Repo | null>
  activeRuntimeEnvironmentId: string | null
  directoryEntry?: AddRepoDirectoryEntry
  closeModal: () => void
  fetchWorktrees: (repoId: string, options?: WorktreeFetchOptions) => Promise<unknown>
  getNestedRepoRuntimeKind: (connectionId: string | null) => NestedRepoTelemetryRuntimeKind
  scanNestedRepos: (
    path: string,
    connectionId: string | undefined,
    controls: {
      scanId?: string
      onProgress?: (scan: NestedRepoScanResult) => void
      runtimeEnvironmentId: string | null
    }
  ) => Promise<NestedRepoScanResult | null>
  setActiveNestedScanId: (scanId: string | null, runtimeEnvironmentId?: string | null) => void
  setNestedScanInProgress: (inProgress: boolean) => void
  showNestedRepoReview: (args: ShowNestedRepoReviewArgs) => void
  onGitRepoReady: CompleteGitRepoAdd
  setAddProjectBusyLabel: (label: string | null) => void
  /** Shown inline by the dialog, whether this client or the host refused. */
  onWindowsDriveRefusal: (refusal: WslHostWindowsDriveRefusal) => void
}): {
  serverPath: string
  isAddingServerPath: boolean
  setServerPath: (path: string) => void
  resetServerPathFlow: () => void
  handleAddServerPath: (
    kind: 'git' | 'folder',
    projectGroup: AddRepoProjectGroupChoice | null
  ) => Promise<void>
} {
  const directoryEntryId = directoryEntry?.id
  const [pathEntryId, setPathEntryId] = useState(directoryEntryId)
  const [editedPath, setServerPath] = useState<string | null>(null)
  if (pathEntryId !== directoryEntryId) {
    setPathEntryId(directoryEntryId)
    setServerPath(null)
  }
  const serverPath = editedPath ?? directoryEntry?.path ?? ''
  const [isAddingServerPath, setIsAddingServerPath] = useState(false)
  const serverAddGenRef = useRef(0)

  const resetServerPathFlow = useCallback((): void => {
    serverAddGenRef.current++
    setServerPath(null)
    setIsAddingServerPath(false)
  }, [])

  const handleAddServerPath = useCallback(
    async (
      kind: 'git' | 'folder',
      projectGroup: AddRepoProjectGroupChoice | null
    ): Promise<void> => {
      let path = directoryEntry ? serverPath : serverPath.trim()
      if (!path.trim()) {
        return
      }
      // A WSL host refuses /mnt/<drive> up front, before a slow drvfs scan; the host re-checks by mount.
      const driveRefusal =
        activeRuntimeEnvironmentId &&
        getWindowsPathAccess(toRuntimeExecutionHostId(activeRuntimeEnvironmentId))
          ? wslHostWindowsDriveRefusalForLinuxPath(path)
          : null
      const reportDriveRefusal = directoryEntry
        ? showWslHostWindowsDriveRefusal
        : onWindowsDriveRefusal
      if (driveRefusal) {
        reportDriveRefusal(driveRefusal)
        return
      }
      const gen = ++serverAddGenRef.current
      setIsAddingServerPath(true)
      setAddProjectBusyLabel(
        kind === 'git'
          ? addRepoBusyLabels.scanningRepositories()
          : addRepoBusyLabels.openingFolder()
      )
      await runWithFinally(
        async () => {
          if (directoryEntry?.runtimeEnvironmentId === null && path !== directoryEntry.path) {
            const stat = await statUserOpenedPath(
              { target: { kind: 'local' }, worktreeId: null, worktreePath: null },
              path
            ).then(
              (result) => ({ ...result, reason: 'not-directory' as const }),
              (error: unknown) => ({
                isDirectory: false as const,
                reason: /\b(?:ENOENT|ENOTDIR)\b/.test(String(error))
                  ? ('missing' as const)
                  : ('unavailable' as const)
              })
            )
            if (gen !== serverAddGenRef.current) {
              return
            }
            if (!stat.isDirectory) {
              toast.error(
                getFolderWorkspacePathStatusTitle({ path, exists: false, reason: stat.reason }),
                {
                  description: path
                }
              )
              return
            }
            path = stat.resolvedPath ?? path
          }
          if (kind === 'git') {
            const attemptId = createNestedRepoTelemetryAttemptId()
            const runtimeKind = getNestedRepoRuntimeKind(null)
            const supportsStreamingScan = runtimeKind !== 'runtime'
            const scanId = supportsStreamingScan ? createNestedRepoScanId() : null
            if (scanId) {
              setActiveNestedScanId(scanId, activeRuntimeEnvironmentId)
              setNestedScanInProgress(true)
            }
            const scan = await scanNestedRepos(path, undefined, {
              runtimeEnvironmentId: activeRuntimeEnvironmentId,
              ...(scanId
                ? {
                    scanId,
                    onProgress: (progressScan: NestedRepoScanResult) => {
                      if (
                        gen !== serverAddGenRef.current ||
                        progressScan.selectedPathKind !== 'non_git_folder' ||
                        progressScan.repos.length === 0
                      ) {
                        return
                      }
                      showNestedRepoReview({
                        scan: progressScan,
                        selectedPath: path,
                        connectionId: null,
                        attemptId,
                        runtimeKind,
                        inProgress: true,
                        scanId,
                        runtimeEnvironmentId: activeRuntimeEnvironmentId,
                        projectGroup
                      })
                    }
                  }
                : {})
            })
            if (gen !== serverAddGenRef.current) {
              return
            }
            setNestedScanInProgress(false)
            setActiveNestedScanId(null)
            track(
              'add_repo_nested_scan_result',
              buildNestedRepoScanTelemetry({
                attemptId,
                surface: 'sidebar',
                runtimeKind,
                scan
              })
            )
            if (scan?.selectedPathKind === 'non_git_folder' && scan.repos.length > 0) {
              showNestedRepoReview({
                scan,
                selectedPath: path,
                connectionId: null,
                attemptId,
                runtimeKind,
                inProgress: false,
                scanId,
                runtimeEnvironmentId: activeRuntimeEnvironmentId,
                projectGroup
              })
              return
            }
          }
          setAddProjectBusyLabel(
            kind === 'git' ? addRepoBusyLabels.openingProject() : addRepoBusyLabels.openingFolder()
          )
          const options = {
            runtimeEnvironmentId: activeRuntimeEnvironmentId,
            ...(projectGroup ? { projectGroupId: projectGroup.id } : {}),
            onWindowsDriveRefusal: reportDriveRefusal
          }
          const repo =
            kind === 'folder'
              ? await addNonGitFolder(path, options)
              : await addRepoPath(path, kind, options)
          if (gen !== serverAddGenRef.current) {
            return
          }
          if (repo && isGitRepoKind(repo)) {
            // A persisted repo should still reveal after a transient non-authoritative refresh.
            const ownerOptions = worktreeRefreshOptions(activeRuntimeEnvironmentId ?? null)
            await fetchWorktrees(repo.id, ownerOptions)
            if (gen !== serverAddGenRef.current) {
              return
            }
            const source =
              directoryEntry && !activeRuntimeEnvironmentId
                ? 'local_folder_picker'
                : 'runtime_server_path'
            await onGitRepoReady(
              repo.id,
              source,
              ownerOptions.executionHostId,
              directoryEntry ? { selectedPath: path } : undefined
            )
          } else if (repo) {
            closeModal()
          }
        },
        () => {
          if (gen === serverAddGenRef.current) {
            setNestedScanInProgress(false)
            setActiveNestedScanId(null)
            setIsAddingServerPath(false)
            setAddProjectBusyLabel(null)
          }
        }
      )
    },
    [
      addRepoPath,
      addNonGitFolder,
      activeRuntimeEnvironmentId,
      closeModal,
      directoryEntry,
      fetchWorktrees,
      getNestedRepoRuntimeKind,
      onGitRepoReady,
      onWindowsDriveRefusal,
      scanNestedRepos,
      serverPath,
      setActiveNestedScanId,
      setAddProjectBusyLabel,
      setNestedScanInProgress,
      showNestedRepoReview
    ]
  )

  return { serverPath, isAddingServerPath, setServerPath, resetServerPathFlow, handleAddServerPath }
}
