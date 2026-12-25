import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { runtimeTargetForWorkspaceOwner } from '@/lib/workspace/ownership/resolve-owner'
import { resolveReviewRepository } from '@/lib/source-control/review/review-owner'
import {
  selectScmPersistKey,
  selectScmScopeKey,
  useScmViewStore
} from '@/lib/source-control/scm-view/scm-view-store'
import type { AppState } from '@/store/types'
import {
  FOLDER_REPOS_RUNTIME_CAPABILITY,
  FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
} from '../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  getExecutionHostLabel,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../../../shared/execution-host/execution-host'
import {
  FOLDER_ROOT_REPO_PATH,
  type FolderNestedRepo,
  type FolderNestedRepoScanResult
} from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import { folderNestedRepoScope } from '../../folder/folder-nested-repo-scope'
import { folderReposRootKey } from '../../folder/folder-repos-cache'
import { useFolderReposScan } from '../../folder/use-folder-repos'
import { useRuntimeTargetCapability } from '../../folder/use-runtime-target-capability'
import { useSourceControlScopeOwner, type SourceControlScope } from '../../panel/worktree-scope'
import { buildScmRepoList } from './scm-repo-list'
import type { ScmNestedReposSupport, ScmRepo } from './scm-repo-types'
import { useScmFolderRoot, type ScmFolderRoot } from './use-scm-folder-root'
import { useScmHostReachable } from './use-scm-repo-reachable'
import { targetFromKey, targetKey, useScmSingleRepoSource } from './use-scm-single-repo'
import type { ScmFolderRefreshSettings } from './use-scm-status-refresh'

const EMPTY_NESTED: readonly FolderNestedRepo[] = []

export type ScmFolderScanState = ReturnType<typeof useFolderReposScan>

export type ScmRepositoriesModel = {
  repos: ScmRepo[]
  /** Identity of the active workspace the list belongs to; null without one. */
  scopeKey: string | null
  folder: ScmFolderRoot | null
  nestedSupport: ScmNestedReposSupport
  rootRepoSupported: boolean | null
  /** Folder scan state; null outside folder workspaces or when the scan cannot run. */
  scan: ScmFolderScanState | null
  /** The workspace's own host is unreachable. Per-repo reachability: useScmRepoReachable. */
  disconnected: boolean
  /**
   * Last verified root settings, used as a fallback for scan rows without scoped settings.
   */
  refreshSettings: ScmFolderRefreshSettings | null
}

function ownerTargetKey(state: AppState, owner: SourceControlScope): string {
  return targetKey(
    runtimeTargetForWorkspaceOwner(state, {
      workspaceId: owner.worktreeId,
      ...(owner.worktree.hostId ? { hostId: owner.executionHostId } : {})
    })
  )
}

/**
 * Every repository the Source Control panel shows for the active workspace, as one list. Inside a
 * Task Folder member's scope that is the picked member alone.
 */
export function useScmRepositories(): ScmRepositoriesModel {
  const scopeKey = useAppStore(selectScmScopeKey)
  const persistKey = useAppStore(selectScmPersistKey)
  const { root, resolution } = useScmFolderRoot()
  const member = useSourceControlScopeOwner()
  const folder = member ? null : root
  const catalogRepos = useAppStoreKey('repos')
  const runtimeEnvironments = useAppStoreKey('runtimeEnvironments')

  // Ordinary single-repo workspace: the active catalog worktree of a git repo.
  const singleWorktreeId = useAppStoreKey('activeWorktreeId', (activeWorktreeId) =>
    folder || member ? null : activeWorktreeId
  )
  const { single, hostId: singleHostId } = useScmSingleRepoSource(singleWorktreeId)

  const owners = useMemo((): SourceControlScope[] => {
    if (member) {
      return [member]
    }
    const folderWorkspace = resolution.folderWorkspace
    if (!folderWorkspace) {
      return []
    }
    return resolution.owners.flatMap((owner) => {
      const repo = resolveReviewRepository(catalogRepos, owner.worktree)
      return repo ? [{ ...owner, repo, placementWorkspaceId: `folder:${folderWorkspace.id}` }] : []
    })
  }, [catalogRepos, member, resolution])
  const ownerTargetKeys = useAppStore((state) =>
    owners.map((owner) => ownerTargetKey(state, owner)).join('\n')
  )

  const folderTarget = folder?.target ?? null
  const capability = useRuntimeTargetCapability(folderTarget, FOLDER_REPOS_RUNTIME_CAPABILITY)
  const rootRepoSupported = useRuntimeTargetCapability(
    folderTarget,
    FOLDER_ROOT_REPO_RUNTIME_CAPABILITY
  )
  const nestedSupport: ScmNestedReposSupport = !folder
    ? 'none'
    : folder.directSsh
      ? 'direct-ssh'
      : capability === null || (capability && rootRepoSupported === null)
        ? 'checking'
        : capability
          ? 'ready'
          : 'host-upgrade'
  const includeRootRepo = rootRepoSupported === true
  const rootKey = folder
    ? folderReposRootKey(folder.executionHostId, folder.folderPath, includeRootRepo)
    : null
  const scan = useFolderReposScan({
    enabled: nestedSupport === 'ready',
    includeRootRepo,
    rootKey,
    folderWorktree: folder?.folderWorktree.id ?? null,
    folderPath: folder?.folderPath ?? null,
    connectionId: folder?.folderRepo.connectionId ?? null,
    target: nestedSupport === 'ready' ? folderTarget : null
  })
  const scannedRepos =
    nestedSupport === 'ready' ? (scan.result?.repos ?? EMPTY_NESTED) : EMPTY_NESTED
  const verified = nestedSupport === 'ready' && scan.settingsVerified ? scan.result : null
  const [kept, setKept] = useState<{
    rootKey: string | null
    result: FolderNestedRepoScanResult
  } | null>(null)
  if (verified && (kept?.rootKey !== rootKey || kept.result !== verified)) {
    setKept({ rootKey, result: verified })
  }
  const verifiedScan =
    nestedSupport === 'ready' &&
    kept?.rootKey === rootKey &&
    kept.result.folderPath === scan.result?.folderPath
      ? kept.result
      : null
  const refreshByRepoPath = useMemo(
    () => new Map(verifiedScan?.repos.map((repo) => [repo.relativePath, repo.refreshSettings])),
    [verifiedScan]
  )
  // Nested scopes carry the live branch, so Changes, Publish and branch compare never use the scan's.
  const statusBranches = useAppStoreKey('gitStatusBranchByWorktree')
  // Rows show other hosts' labels relative to where this workspace's own repos run.
  const workspaceHostId = member?.executionHostId ?? folder?.executionHostId ?? singleHostId

  const repos = useMemo(() => {
    const hostLabel = (hostId: ExecutionHostId): string => {
      const parsed = parseExecutionHostId(hostId)
      const environmentId = parsed?.kind === 'runtime' ? parsed.environmentId : null
      return (
        (environmentId &&
          runtimeEnvironments.find((environment) => environment.id === environmentId)?.name) ||
        getExecutionHostLabel(hostId)
      )
    }
    const nested = folder
      ? scannedRepos.flatMap((scannedRepo) => {
          // A cached scan may have come from a newer build of this host.
          if (scannedRepo.relativePath === FOLDER_ROOT_REPO_PATH && rootRepoSupported !== true) {
            return []
          }
          const refreshSettings = refreshByRepoPath.get(scannedRepo.relativePath)
          const repo =
            scannedRepo.refreshSettings === refreshSettings
              ? scannedRepo
              : { ...scannedRepo, refreshSettings }
          const scope = folderNestedRepoScope({
            folderRepo: folder.folderRepo,
            folderWorktree: folder.folderWorktree,
            folderPath: folder.folderPath,
            repo,
            target: folder.target,
            executionHostId: folder.executionHostId
          })
          if (!scope) {
            return []
          }
          // undefined = not read yet (keep the scan's); null = detached.
          const statusBranch = Object.hasOwn(statusBranches, scope.worktreeId)
            ? statusBranches[scope.worktreeId]
            : undefined
          return [
            {
              repo,
              scope:
                statusBranch === undefined
                  ? scope
                  : { ...scope, worktree: { ...scope.worktree, branch: statusBranch ?? '' } }
            }
          ]
        })
      : []
    const ownerTargets = ownerTargetKeys.split('\n')
    const listed = buildScmRepoList({
      workspaceHostId,
      single: folder ? null : single,
      nested,
      owners: owners.map((scope, index) => ({
        scope,
        target: targetFromKey(ownerTargets[index] ?? '')
      })),
      hostLabel
    })
    // Cached folder rows stay visible until the host confirms the root, but take no actions meanwhile.
    if (folder === null || scan.rootVerified !== false) {
      return listed
    }
    return listed.map((repo) => (repo.nested !== null ? { ...repo, rootVerified: false } : repo))
  }, [
    folder,
    ownerTargetKeys,
    owners,
    refreshByRepoPath,
    rootRepoSupported,
    runtimeEnvironments,
    scan.rootVerified,
    scannedRepos,
    single,
    statusBranches,
    workspaceHostId
  ])

  const publishRepos = useScmViewStore((state) => state.publishRepos)
  useEffect(() => {
    publishRepos(scopeKey === null ? null : { key: scopeKey, persistKey }, repos)
  }, [persistKey, publishRepos, repos, scopeKey])

  const reachable = useScmHostReachable(
    folder ? folderTarget : (repos[0]?.target ?? null),
    folder ? (folder.folderRepo.connectionId ?? null) : (repos[0]?.connectionId ?? null)
  )
  return {
    repos,
    scopeKey,
    folder,
    nestedSupport,
    rootRepoSupported,
    scan: nestedSupport === 'ready' ? scan : null,
    disconnected: !reachable,
    refreshSettings: verifiedScan
  }
}
