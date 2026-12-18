import { initializeNewRootProjectGroupOrder } from './project-group-update-persistence'
import type { StateCreator } from 'zustand'
import { toast } from 'sonner'
import type { AppState } from '../types'
import type {
  NestedRepoScanResult,
  ProjectGroupImportResult
} from '../../../../shared/project/groups/project-group-types'
import { callRuntimeRpc } from '../../runtime/rpc/calls/runtime-rpc-call'
import {
  getRuntimeTargetHostId,
  runtimeTargetForOwnerEnvironment
} from '../../runtime/rpc/targets/runtime-client-target'
import { translate } from '@/i18n/i18n'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import type { RepoSlice } from '../repos/repo-state'
import { getRepoRowIdentity, isSameRepoRow } from '../repos/repo-host-identity'
import type { Repo } from '../../../../shared/repository/repo-types'
import { getRepoExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { adoptFromEndpoint } from '../host-catalog/endpoint-catalog-adoption'
import { fetchRepoRowsForTarget } from '../repos/repo-catalog-merge'
import { mergeByIdentity } from '@/lib/catalog-reconciliation/catalog-identity'
import { mergeProjectCompatibilityForHostRepoChange } from '../repos/repo-catalog-identity'
import { persistProjectGroupMembership } from './project-group-mutations'

export function normalizeNestedRepoScanResult(scan: NestedRepoScanResult): NestedRepoScanResult {
  return {
    ...scan,
    stopped: scan.stopped ?? false,
    maxDepth: scan.maxDepth ?? 3,
    maxRepos: scan.maxRepos ?? 100,
    timeoutMs: scan.timeoutMs ?? null
  }
}

export function createNestedRepositoryActions(
  set: Parameters<StateCreator<AppState>>[0],
  get: Parameters<StateCreator<AppState>>[1]
): Pick<RepoSlice, 'scanNestedRepos' | 'cancelNestedRepoScan' | 'importNestedRepos'> {
  return {
    scanNestedRepos: async (path, connectionId, controls) => {
      try {
        // Why: Add Project scans on the host the user picked; there is no row yet.
        const target = runtimeTargetForOwnerEnvironment(controls.runtimeEnvironmentId)
        if (target.kind === 'local') {
          const unsubscribe =
            controls.scanId && controls.onProgress
              ? window.api.projectGroups.onNestedScanProgress(({ scanId, scan }) => {
                  if (scanId === controls.scanId) {
                    controls.onProgress?.(normalizeNestedRepoScanResult(scan))
                  }
                })
              : undefined
          try {
            return normalizeNestedRepoScanResult(
              await window.api.projectGroups.scanNested({
                path,
                connectionId,
                scanId: controls.scanId,
                options: { reportProgress: Boolean(unsubscribe) }
              })
            )
          } finally {
            unsubscribe?.()
          }
        }
        return normalizeNestedRepoScanResult(
          await callRuntimeRpc<NestedRepoScanResult>(
            target,
            'projectGroup.scanNested',
            { path },
            // Why: older runtime servers can't stream or cancel scans; keep a bounded failure path for large folders.
            { timeoutMs: 20_000 }
          )
        )
      } catch (err) {
        console.error('Failed to scan nested repos:', err)
        return null
      }
    },

    cancelNestedRepoScan: async (scanId, options) => {
      try {
        const target = runtimeTargetForOwnerEnvironment(options.runtimeEnvironmentId)
        if (target.kind !== 'local') {
          return false
        }
        return await window.api.projectGroups.cancelNestedScan({ scanId })
      } catch (err) {
        console.error('Failed to cancel nested repo scan:', err)
        return false
      }
    },

    importNestedRepos: async ({ projectGroupId, ...args }) => {
      try {
        const target = runtimeTargetForOwnerEnvironment(args.runtimeEnvironmentId)
        const mode = projectGroupId ? 'separate' : args.mode
        const knownGroupIds = new Set(get().projectGroups.map((group) => group.id))
        const result =
          target.kind === 'local'
            ? await window.api.projectGroups.importNested({ ...args, mode })
            : await callRuntimeRpc<ProjectGroupImportResult>(
                target,
                'projectGroup.importNested',
                {
                  parentPath: args.parentPath,
                  groupName: args.groupName,
                  projectPaths: args.projectPaths,
                  scanId: args.scanId,
                  mode
                },
                { timeoutMs: 60_000 }
              )
        if (result.group && !knownGroupIds.has(result.group.id)) {
          result.group = await initializeNewRootProjectGroupOrder(target, result.group, get())
        }
        const connectionId = args.connectionId ?? null
        const executionHostId =
          target.kind === 'local'
            ? getRepoExecutionHostId({ connectionId })
            : getRuntimeTargetHostId(target)
        const movedRepos: Repo[] = []
        if (projectGroupId) {
          const projectIds = new Set(result.projects.flatMap((entry) => entry.projectId ?? []))
          // Read existing ranks without relying on whether a concurrent refresh commits to the store.
          const knownRepos = result.alreadyKnownCount
            ? await fetchRepoRowsForTarget(target).catch((err: unknown) => {
                console.warn('Failed to read the existing project group order:', err)
                return get().repos
              })
            : []
          let failedToGroup = false
          for (const id of projectIds) {
            const project = { id, executionHostId, connectionId }
            const known = knownRepos.find((candidate) => isSameRepoRow(candidate, project))
            const order =
              known?.projectGroupId === projectGroupId ? known.projectGroupOrder : undefined
            try {
              const moved = await persistProjectGroupMembership(
                target,
                project,
                projectGroupId,
                order
              )
              if (moved) {
                movedRepos.push(adoptFromEndpoint(target, { kind: 'repo', row: moved }))
              }
              failedToGroup ||= moved?.projectGroupId !== projectGroupId
            } catch (err) {
              console.error('Failed to move imported project to group:', err)
              failedToGroup = true
            }
          }
          if (failedToGroup) {
            toast.error(
              translate(
                'auto.store.slices.repos.nestedImportGroupingFailed',
                'Some repositories could not be added to the selected group'
              )
            )
          }
        }
        const catalogOptions = { runtimeEnvironmentId: args.runtimeEnvironmentId }
        await get().fetchProjectGroups(catalogOptions)
        await get().fetchFolderWorkspaces(catalogOptions)
        await (args.runtimeEnvironmentId
          ? get().fetchRuntimeEnvironmentRepos(args.runtimeEnvironmentId)
          : get().fetchRepos(catalogOptions))
        set((s) => {
          if (movedRepos.length === 0) {
            return { folderWorkspacePathStatuses: {} }
          }
          // The move responses make completion independent of a superseded repo catalog refresh.
          const repos = mergeByIdentity(s.repos, movedRepos, getRepoRowIdentity)
          return {
            repos,
            ...mergeProjectCompatibilityForHostRepoChange({
              previous: s,
              nextRepos: repos,
              hostId: executionHostId
            }),
            folderWorkspacePathStatuses: {}
          }
        })
        return result
      } catch (err) {
        console.error('Failed to import nested repos:', err)
        toast.error(
          translate('auto.store.slices.repos.6d3318e813', 'Failed to import repositories'),
          {
            description: readIpcErrorDetail(err) ?? String(err)
          }
        )
        return null
      }
    }
  }
}
