import type {
  GitContributor,
  GitContributorScope
} from '../../../../../shared/git/contributors/git-contributor'
import type { GitWorktreeListEntry } from '../../../../../shared/git/worktrees/git-worktree-list-entry'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import {
  GIT_CONTRIBUTORS_RUNTIME_CAPABILITY,
  GIT_VIEW_UPDATE_REQUIRED_MESSAGE,
  GIT_WORKTREE_LIST_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { RuntimeGitContext } from './runtime-git-client-context'
import { GIT_READ_TIMEOUT_MS } from '../../../../../shared/git/commands/git-command-timeout'
import { assertRuntimeGitCapability } from './runtime-git-commit-actions-client'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'

type RepositoryViewContext = Pick<RuntimeGitContext, 'target' | 'worktreeId'>

// Each outlasts its host-side Git deadline so the host's error, not a client timeout, is shown.
const WORKTREE_LIST_TIMEOUT_MS = 35_000
const CONTRIBUTORS_TIMEOUT_MS = GIT_READ_TIMEOUT_MS + 10_000

/** Older hosts lack these RPCs, so refuse before sending instead. */
async function callRuntimeGitRepositoryView<TResult>(
  context: RepositoryViewContext,
  capability: RuntimeCapability,
  method: string,
  params: Record<string, unknown>,
  timeoutMs: number
): Promise<TResult> {
  if (!context.worktreeId) {
    throw new Error('Missing worktree selector')
  }
  const pinned = await assertRuntimeGitCapability(
    context,
    capability,
    GIT_VIEW_UPDATE_REQUIRED_MESSAGE
  )
  return callRuntimeRpc<TResult>(
    context.target,
    method,
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), ...params },
    { timeoutMs, ...pinned }
  )
}

/** `wakeWslDistro`: a user act that may start a stopped WSL distro. */
export function listRuntimeGitWorktrees(
  context: RepositoryViewContext,
  wakeWslDistro = false
): Promise<GitWorktreeListEntry[]> {
  return callRuntimeGitRepositoryView(
    context,
    GIT_WORKTREE_LIST_RUNTIME_CAPABILITY,
    'git.worktreeList',
    wakeWslDistro ? { wakeWslDistro: true } : {},
    WORKTREE_LIST_TIMEOUT_MS
  )
}

/** `wakeWslDistro`: a user act that may start a stopped WSL distro. */
export function listRuntimeGitContributors(
  context: RepositoryViewContext,
  scope?: GitContributorScope,
  wakeWslDistro = false
): Promise<GitContributor[]> {
  return callRuntimeGitRepositoryView(
    context,
    GIT_CONTRIBUTORS_RUNTIME_CAPABILITY,
    'git.contributors',
    { ...(scope ? { scope } : {}), ...(wakeWslDistro ? { wakeWslDistro: true } : {}) },
    CONTRIBUTORS_TIMEOUT_MS
  )
}
