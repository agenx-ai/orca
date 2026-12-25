import type { ExecutionHostId } from '../../../../../../../shared/execution-host/execution-host'
import type { FolderNestedRepo } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import type { GitConflictOperation } from '../../../../../../../shared/git/status/git-status-types'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { SourceControlScope } from '../../panel/worktree-scope'

export type ScmRepoKind = 'repository' | 'submodule' | 'worktree'
/** workspace = the ordinary single-repo workspace; nested = found by the folder scan; owner = project group member or a Task Folder's picked member. */
export type ScmRepoOrigin = 'workspace' | 'nested' | 'owner'

export type ScmRepo = {
  /** `${executionHostId}::${worktreeId}`; owners append their instance id (attachedWorktreeOwnerKey). */
  key: string
  origin: ScmRepoOrigin
  kind: ScmRepoKind
  /** Null for the ordinary single-repo workspace, which keeps the global (provider-less) panel path. */
  scope: SourceControlScope | null
  /** Git RPC selector: a catalog worktree id or a `nested:*` selector. */
  worktreeId: string
  worktreePath: string
  executionHostId: ExecutionHostId
  connectionId: string | null
  target: RuntimeClientTarget | null
  name: string
  /** Folder-relative path for scanned repos, absolute path otherwise. */
  pathLabel: string
  /** Set only when the repo runs on another host than the workspace. */
  hostLabel: string | null
  parentKey: string | null
  discoveryIndex: number
  supportsHostedReview: boolean
  /** Scan record (relative path, submodule flags) when the folder scan found this checkout. */
  nested: FolderNestedRepo | null
  /** False while a folder scan row's root is not yet confirmed by the host; absent means verified. */
  rootVerified?: boolean
  /** Branch known when the list was built; live reads go through the summary. */
  initialBranch: string | null
}

/** Live per-repo state, read from the app store by worktree id so rows never show snapshot data. */
export type ScmRepoSummary = {
  /** Short branch name; before the first status read, the list's snapshot (scan or catalog). */
  branch: string | null
  /** Null until a status read reported HEAD: whether HEAD is detached is unknown until then. */
  detached: boolean | null
  head: string | null
  ahead: number
  behind: number
  hasUpstream: boolean
  changeCount: number
  stagedCount: number
  /** Unstaged and untracked entries. */
  workingTreeCount: number
  conflictCount: number
  operation: GitConflictOperation
  readError: string | null
  huge: boolean
  statusKnown: boolean
}

/**
 * Whether the folder scan can run: direct-SSH folders have no runtime to scan on, older paired
 * hosts lack the RPC, and the capability probe may still be pending.
 */
export type ScmNestedReposSupport = 'none' | 'checking' | 'ready' | 'direct-ssh' | 'host-upgrade'
