import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useRepoById } from '@/store/repos/use-repository-catalog'
import { runtimeTargetForWorkspaceOwner } from '@/lib/workspace/ownership/resolve-owner'
import { getExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { resolveReviewRepository } from '@/lib/source-control/review/review-owner'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import {
  selectScmPersistKey,
  selectScmScopeKey,
  useScmViewStore
} from '@/lib/source-control/scm-view/scm-view-store'
import type { AppState } from '@/store/types'
import { FOLDER_REPOS_RUNTIME_CAPABILITY } from '../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  getExecutionHostLabel,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isGitRepoKind } from '../../../../../../../shared/repository/repo-kind'
import type { FolderNestedRepo } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import { folderNestedRepoScope } from '../../folder/folder-nested-repo-scope'
import { folderReposRootKey } from '../../folder/folder-repos-cache'
import { useFolderReposScan } from '../../folder/use-folder-repos'
import { useRuntimeTargetCapability } from '../../folder/use-runtime-target-capability'
import type { SourceControlScope } from '../../panel/worktree-scope'
import { buildScmRepoList } from './scm-repo-list'
import type { ScmNestedReposSupport, ScmRepo } from './scm-repo-types'
import { useScmFolderRoot, type ScmFolderRoot } from './use-scm-folder-root'
import { useScmHostReachable } from './use-scm-repo-reachable'
import type { ScmFolderRefreshSettings } from './use-scm-status-refresh'

const EMPTY_NESTED: readonly FolderNestedRepo[] = []

function sameSettings(
  current: ScmFolderRefreshSettings | null,
  next: ScmFolderRefreshSettings
): boolean {
  return (
    current !== null &&
    current.autorefresh === next.autorefresh &&
    current.autofetch === next.autofetch &&
    current.autofetchPeriod === next.autofetchPeriod
  )
}

export type ScmFolderScanState = ReturnType<typeof useFolderReposScan>

export type ScmRepositoriesModel = {
  repos: ScmRepo[]
  /** Identity of the active workspace the list belongs to; null without one. */
  scopeKey: string | null
  folder: ScmFolderRoot | null
  nestedSupport: ScmNestedReposSupport
  /** Folder scan state; null outside folder workspaces or when the scan cannot run. */
  scan: ScmFolderScanState | null
  /** The workspace's own host is unreachable. Per-repo reachability: useScmRepoReachable. */
  disconnected: boolean
  /**
   * Folder git.autorefresh/autofetch settings from the last scan that verified them; a rescan keeps
   * them until it verifies different ones. Input to useScmStatusRefresh.
   */
  refreshSettings: ScmFolderRefreshSettings | null
}

function targetKey(target: RuntimeClientTarget | null): string {
  return target ? (target.kind === 'environment' ? `env:${target.environmentId}` : 'local') : ''
}

function targetFromKey(key: string): RuntimeClientTarget | null {
  return key === '' ? null : runtimeTargetForOwnerEnvironment(key === 'local' ? null : key.slice(4))
}

function ownerTargetKey(state: AppState, owner: SourceControlScope): string {
  return targetKey(
    runtimeTargetForWorkspaceOwner(state, {
      workspaceId: owner.worktreeId,
      ...(owner.worktree.hostId ? { hostId: owner.executionHostId } : {})
    })
  )
}

/** Every repository the Source Control panel shows for the active workspace, as one list. */
export function useScmRepositories(): ScmRepositoriesModel {
  const scopeKey = useAppStore(selectScmScopeKey)
  const persistKey = useAppStore(selectScmPersistKey)
  const { root: folder, resolution } = useScmFolderRoot()
  const catalogRepos = useAppStore((state) => state.repos)
  const runtimeEnvironments = useAppStore((state) => state.runtimeEnvironments)

  // Ordinary single-repo workspace: the active catalog worktree of a git repo.
  const activeWorktree = useAppStore((state) =>
    !folder && state.activeWorktreeId
      ? (state.getKnownWorktreeById(state.activeWorktreeId) ?? null)
      : null
  )
  const activeRepo = useRepoById(activeWorktree?.repoId ?? null)
  const singleHostId = useAppStore((state) =>
    getExecutionHostIdForWorktree(state, activeWorktree?.id ?? null)
  )
  const singleTargetKey = useAppStore((state) =>
    activeWorktree
      ? targetKey(runtimeTargetForWorkspaceOwner(state, { workspaceId: activeWorktree.id }))
      : ''
  )

  const owners = useMemo((): SourceControlScope[] => {
    const folderWorkspace = resolution.folderWorkspace
    if (!folderWorkspace) {
      return []
    }
    return resolution.owners.flatMap((owner) => {
      const repo = resolveReviewRepository(catalogRepos, owner.worktree)
      return repo ? [{ ...owner, repo, placementWorkspaceId: `folder:${folderWorkspace.id}` }] : []
    })
  }, [catalogRepos, resolution])
  const ownerTargetKeys = useAppStore((state) =>
    owners.map((owner) => ownerTargetKey(state, owner)).join('\n')
  )

  const folderTarget = folder?.target ?? null
  const capability = useRuntimeTargetCapability(folderTarget, FOLDER_REPOS_RUNTIME_CAPABILITY)
  const nestedSupport: ScmNestedReposSupport = !folder
    ? 'none'
    : folder.directSsh
      ? 'direct-ssh'
      : capability === null
        ? 'checking'
        : capability
          ? 'ready'
          : 'host-upgrade'
  const rootKey = folder ? folderReposRootKey(folder.executionHostId, folder.folderPath) : null
  const scan = useFolderReposScan({
    enabled: nestedSupport === 'ready',
    rootKey,
    folderWorktree: folder?.folderWorktree.id ?? null,
    folderPath: folder?.folderPath ?? null,
    connectionId: folder?.folderRepo.connectionId ?? null,
    target: nestedSupport === 'ready' ? folderTarget : null
  })
  const scannedRepos =
    nestedSupport === 'ready' ? (scan.result?.repos ?? EMPTY_NESTED) : EMPTY_NESTED
  // Nested scopes carry the live branch, so Changes, Publish and branch compare never use the scan's.
  const statusBranches = useAppStore((state) => state.gitStatusBranchByWorktree)
  // Rows show other hosts' labels relative to where this workspace's own repos run.
  const workspaceHostId = folder ? folder.executionHostId : singleHostId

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
      ? scannedRepos.flatMap((repo) => {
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
    return buildScmRepoList({
      workspaceHostId,
      single:
        !folder && activeWorktree && activeRepo && isGitRepoKind(activeRepo)
          ? {
              worktree: activeWorktree,
              repo: activeRepo,
              executionHostId: singleHostId,
              target: targetFromKey(singleTargetKey)
            }
          : null,
      nested,
      owners: owners.map((scope, index) => ({
        scope,
        target: targetFromKey(ownerTargets[index] ?? '')
      })),
      hostLabel
    })
  }, [
    activeRepo,
    activeWorktree,
    folder,
    ownerTargetKeys,
    owners,
    runtimeEnvironments,
    scannedRepos,
    singleHostId,
    singleTargetKey,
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
  const verified = nestedSupport === 'ready' && scan.settingsVerified ? scan.result : null
  const [kept, setKept] = useState<{
    rootKey: string | null
    settings: ScmFolderRefreshSettings | null
  }>({ rootKey: null, settings: null })
  if (verified) {
    const next = {
      autorefresh: verified.autorefresh,
      autofetch: verified.autofetch,
      autofetchPeriod: verified.autofetchPeriod
    }
    if (kept.rootKey !== rootKey || !sameSettings(kept.settings, next)) {
      setKept({ rootKey, settings: next })
    }
  }
  const refreshSettings =
    nestedSupport === 'ready' && kept.rootKey === rootKey ? kept.settings : null
  return {
    repos,
    scopeKey,
    folder,
    nestedSupport,
    scan: nestedSupport === 'ready' ? scan : null,
    disconnected: !reachable,
    refreshSettings
  }
}
