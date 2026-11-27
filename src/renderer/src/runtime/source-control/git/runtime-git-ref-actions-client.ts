import type { GitCommitActionResult } from '../../../../../shared/git/commands/git-commit-action'
import type { GitResetMode } from '../../../../../shared/git/commands/git-ref-actions'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import {
  GIT_REF_ACTIONS_RUNTIME_CAPABILITY,
  GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { RuntimeGitContext } from './runtime-git-client-context'
import { assertRuntimeGitCapability } from './runtime-git-commit-actions-client'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'

type RefActionContext = Pick<RuntimeGitContext, 'target' | 'worktreeId'>

const MUTATION_TIMEOUT_MS = 60_000
// Merge and rebase rewrite the checkout; large repos and hooks need more than a ref edit.
const INTEGRATION_TIMEOUT_MS = 180_000

/** Older hosts have no ref-action RPCs, so refuse before sending instead. */
export async function callRuntimeGitRefAction<TResult>(
  context: RefActionContext,
  method: string,
  params: Record<string, unknown>,
  timeoutMs = MUTATION_TIMEOUT_MS,
  capability: RuntimeCapability = GIT_REF_ACTIONS_RUNTIME_CAPABILITY
): Promise<TResult> {
  if (!context.worktreeId) {
    throw new Error('Missing worktree selector')
  }
  const pinned = await assertRuntimeGitCapability(
    context,
    capability,
    GIT_REF_ACTIONS_UPDATE_REQUIRED_MESSAGE
  )
  return callRuntimeRpc<TResult>(
    context.target,
    method,
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), ...params },
    { timeoutMs, ...pinned }
  )
}

export async function undoRuntimeGitCommit(
  context: RefActionContext,
  commitId: string
): Promise<void> {
  await callRuntimeGitRefAction(context, 'git.undoCommit', { commitId })
}

export async function resetRuntimeGit(
  context: RefActionContext,
  commitId: string,
  mode: GitResetMode
): Promise<void> {
  await callRuntimeGitRefAction(context, 'git.reset', { commitId, mode })
}

export function mergeRuntimeGitRef(
  context: RefActionContext,
  ref: string
): Promise<GitCommitActionResult> {
  return callRuntimeGitRefAction(context, 'git.merge', { ref }, INTEGRATION_TIMEOUT_MS)
}

export function rebaseRuntimeGitOntoRef(
  context: RefActionContext,
  ref: string
): Promise<GitCommitActionResult> {
  return callRuntimeGitRefAction(context, 'git.rebase', { ref }, INTEGRATION_TIMEOUT_MS)
}

export async function deleteRuntimeGitBranch(
  context: RefActionContext,
  name: string,
  options?: { force?: boolean }
): Promise<void> {
  await callRuntimeGitRefAction(context, 'git.branchDelete', {
    name,
    ...(options?.force ? { force: true } : {})
  })
}

export async function renameRuntimeGitBranch(
  context: RefActionContext,
  name: string,
  newName: string
): Promise<void> {
  await callRuntimeGitRefAction(context, 'git.branchRename', { name, newName })
}
