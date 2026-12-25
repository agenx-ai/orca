import type { GitPushRefTarget } from '../../../../../shared/git/commands/git-ref-actions'
import type { GitRemoteEntry } from '../../../../../shared/git/remotes/git-remote-entry'
import {
  GIT_BRANCH_FAST_FORWARD_RUNTIME_CAPABILITY,
  GIT_PUSH_TO_COMMIT_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { RuntimeGitContext } from './runtime-git-client-context'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'
import { callRuntimeGitRefAction } from './runtime-git-ref-actions-client'

const MUTATION_TIMEOUT_MS = 60_000
const FETCH_TIMEOUT_MS = 180_000

function worktree(context: Pick<RuntimeGitContext, 'worktreeId'>): string {
  if (!context.worktreeId) {
    throw new Error('Missing worktree selector')
  }
  return toRuntimeWorktreeSelector(context.worktreeId)
}

/** `wakeWslDistro`: a user act that may start a stopped WSL distro. */
export async function listRuntimeGitRemotes(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  wakeWslDistro = false
): Promise<GitRemoteEntry[]> {
  return callRuntimeRpc<GitRemoteEntry[]>(
    context.target,
    'git.remoteList',
    { worktree: worktree(context), ...(wakeWslDistro ? { wakeWslDistro: true } : {}) },
    { timeoutMs: 15_000 }
  )
}

export async function addRuntimeGitRemote(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  name: string,
  url: string
): Promise<void> {
  await callRuntimeRpc(
    context.target,
    'git.remoteAdd',
    { worktree: worktree(context), name, url },
    { timeoutMs: MUTATION_TIMEOUT_MS }
  )
}

export async function removeRuntimeGitRemote(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  name: string
): Promise<void> {
  await callRuntimeRpc(
    context.target,
    'git.remoteRemove',
    { worktree: worktree(context), name },
    { timeoutMs: MUTATION_TIMEOUT_MS }
  )
}

export async function fetchRuntimeGitRemote(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  name: string
): Promise<void> {
  await callRuntimeRpc(
    context.target,
    'git.remoteFetch',
    { worktree: worktree(context), name },
    { timeoutMs: FETCH_TIMEOUT_MS }
  )
}

export async function pruneRuntimeGitRemote(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  name: string
): Promise<void> {
  await callRuntimeGitRefAction(context, 'git.remotePrune', { name }, FETCH_TIMEOUT_MS)
}

export async function pushRuntimeGitRef(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  remote: string,
  ref: GitPushRefTarget,
  options?: { setUpstream?: boolean }
): Promise<void> {
  await callRuntimeGitRefAction(
    context,
    'git.pushRef',
    { remote, ref, ...(options?.setUpstream ? { setUpstream: true } : {}) },
    FETCH_TIMEOUT_MS
  )
}

/** Deletes `ref` on `remote` (`git push <remote> --delete`); older hosts lack the method. */
export async function deleteRuntimeGitRemoteRef(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  remote: string,
  ref: GitPushRefTarget
): Promise<void> {
  await callRuntimeGitRefAction(
    context,
    'git.remoteRefDelete',
    { remote, ref },
    FETCH_TIMEOUT_MS,
    GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY
  )
}

/**
 * Fetches `<remote>`'s branch `remoteBranch` (short name on the remote, no remote prefix); with
 * `branch`, also fast-forwards that existing local branch to it. Git's text explains a refusal.
 */
export async function fastForwardRuntimeGitBranch(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  target: { remote: string; remoteBranch: string; branch?: string }
): Promise<void> {
  await callRuntimeGitRefAction(
    context,
    'git.branchFastForward',
    {
      remote: target.remote,
      remoteBranch: target.remoteBranch,
      ...(target.branch === undefined ? {} : { branch: target.branch })
    },
    FETCH_TIMEOUT_MS,
    GIT_BRANCH_FAST_FORWARD_RUNTIME_CAPABILITY
  )
}

/** Pushes `<remote>`'s existing branch `remoteBranch` (short name, no remote prefix) up to `commitId`. */
export async function pushRuntimeGitCommit(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  target: { remote: string; commitId: string; remoteBranch: string }
): Promise<void> {
  await callRuntimeGitRefAction(
    context,
    'git.pushToCommit',
    { remote: target.remote, commitId: target.commitId, remoteBranch: target.remoteBranch },
    FETCH_TIMEOUT_MS,
    GIT_PUSH_TO_COMMIT_RUNTIME_CAPABILITY
  )
}
