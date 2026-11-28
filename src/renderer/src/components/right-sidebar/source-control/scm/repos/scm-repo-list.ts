import type { Repo } from '../../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../../shared/worktree/types'
import type { ExecutionHostId } from '../../../../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { normalizeRuntimePathForComparison } from '../../../../../../../shared/file-access/cross-platform-path'
import { FOLDER_ROOT_REPO_PATH } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import { attachedWorktreeOwnerKey } from '../../../folder-workspaces/folder-workspace-attached-worktrees'
import type { FolderNestedRepoScopeEntry } from '../../folder/folder-nested-repo-scope'
import type { SourceControlScope } from '../../panel/worktree-scope'
import { sourceControlSshConnectionId } from '../../sync/source-control-ssh-owner'
import type { ScmRepo, ScmRepoKind } from './scm-repo-types'

export type ScmRepoListInput = {
  workspaceHostId: ExecutionHostId
  /** The ordinary single-repo workspace; exclusive with the folder sources. */
  single: {
    worktree: Worktree
    repo: Repo
    executionHostId: ExecutionHostId
    target: RuntimeClientTarget | null
  } | null
  nested: FolderNestedRepoScopeEntry[]
  owners: { scope: SourceControlScope; target: RuntimeClientTarget | null }[]
  hostLabel: (hostId: ExecutionHostId) => string
}

const REFS_HEADS = 'refs/heads/'

/** Catalog rows carry `refs/heads/<name>`; scans carry the short name. */
export function shortBranchName(branch: string | null | undefined): string | null {
  if (!branch) {
    return null
  }
  return branch.startsWith(REFS_HEADS) ? branch.slice(REFS_HEADS.length) : branch
}

function pathIdentity(hostId: ExecutionHostId, path: string): string {
  return `${hostId}\0${normalizeRuntimePathForComparison(path)}`
}

function nestedKind(entry: FolderNestedRepoScopeEntry): ScmRepoKind {
  if (entry.repo.isSubmodule) {
    return 'submodule'
  }
  return entry.repo.isWorktree ? 'worktree' : 'repository'
}

type Draft = Omit<ScmRepo, 'parentKey' | 'discoveryIndex'> & { parentRelativePath: string | null }

/**
 * Single repo, folder scan and project-group owners as one list in discovery order: scan order,
 * then owners by attach time. An owner at a scanned checkout's host and path replaces that row in
 * place (it carries PRs and file watching) and inherits the scan's kind and parent.
 */
export function buildScmRepoList(input: ScmRepoListInput): ScmRepo[] {
  const { workspaceHostId, hostLabel } = input
  const labelFor = (hostId: ExecutionHostId): string | null =>
    hostId === workspaceHostId ? null : hostLabel(hostId)

  if (input.single) {
    const { worktree, repo, executionHostId, target } = input.single
    return [
      {
        key: `${executionHostId}::${worktree.id}`,
        origin: 'workspace',
        kind: 'repository',
        scope: null,
        worktreeId: worktree.id,
        worktreePath: worktree.path,
        executionHostId,
        connectionId: sourceControlSshConnectionId(worktree, repo, executionHostId),
        target,
        name: repo.displayName,
        pathLabel: worktree.path,
        hostLabel: labelFor(executionHostId),
        parentKey: null,
        discoveryIndex: 0,
        supportsHostedReview: true,
        nested: null,
        initialBranch: shortBranchName(worktree.branch)
      }
    ]
  }

  const ownerDrafts = input.owners.map(({ scope, target }): Draft => ({
    key: attachedWorktreeOwnerKey(scope),
    origin: 'owner',
    kind: 'worktree',
    scope,
    worktreeId: scope.worktreeId,
    worktreePath: scope.worktree.path,
    executionHostId: scope.executionHostId,
    connectionId: sourceControlSshConnectionId(scope.worktree, scope.repo, scope.executionHostId),
    target,
    name: scope.worktree.displayName || scope.repo.displayName,
    pathLabel: scope.worktree.path,
    hostLabel: labelFor(scope.executionHostId),
    supportsHostedReview: true,
    nested: null,
    initialBranch: shortBranchName(scope.worktree.branch),
    parentRelativePath: null
  }))
  const ownersByPath = new Map<string, Draft>()
  for (const owner of ownerDrafts) {
    const identity = pathIdentity(owner.executionHostId, owner.worktreePath)
    if (!ownersByPath.has(identity)) {
      ownersByPath.set(identity, owner)
    }
  }

  const placedOwners = new Set<Draft>()
  const drafts: Draft[] = []
  for (const entry of input.nested) {
    const { scope, repo: nested } = entry
    const kind = nestedKind(entry)
    const parentRelativePath = nested.parentRelativePath ?? null
    const isRoot = nested.relativePath === FOLDER_ROOT_REPO_PATH
    const owner = ownersByPath.get(pathIdentity(scope.executionHostId, scope.worktree.path))
    if (owner && !placedOwners.has(owner)) {
      placedOwners.add(owner)
      drafts.push({
        ...owner,
        kind,
        nested,
        parentRelativePath,
        ...(isRoot ? { name: nested.displayName } : {})
      })
      continue
    }
    drafts.push({
      key: `${scope.executionHostId}::${scope.worktreeId}`,
      origin: 'nested',
      kind,
      scope,
      worktreeId: scope.worktreeId,
      worktreePath: scope.worktree.path,
      executionHostId: scope.executionHostId,
      connectionId: sourceControlSshConnectionId(scope.worktree, scope.repo, scope.executionHostId),
      target: scope.gitCopy?.transport ?? null,
      name: nested.displayName,
      pathLabel: isRoot ? scope.worktree.path : nested.relativePath,
      hostLabel: labelFor(scope.executionHostId),
      supportsHostedReview: false,
      nested,
      initialBranch: nested.branch,
      parentRelativePath
    })
  }
  for (const owner of ownerDrafts) {
    if (!placedOwners.has(owner)) {
      drafts.push(owner)
    }
  }

  const keyByRelativePath = new Map<string, string>()
  for (const draft of drafts) {
    if (draft.nested) {
      keyByRelativePath.set(draft.nested.relativePath, draft.key)
    }
  }
  return drafts.map(({ parentRelativePath, ...repo }, discoveryIndex) => ({
    ...repo,
    parentKey:
      parentRelativePath === null ? null : (keyByRelativePath.get(parentRelativePath) ?? null),
    discoveryIndex
  }))
}
