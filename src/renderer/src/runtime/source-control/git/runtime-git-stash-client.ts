import type {
  GitStashApplyResult,
  GitStashCreateOptions,
  GitStashDropManyResult,
  GitStashEntry
} from '../../../../../shared/git/stash/git-stash'
import { GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { RuntimeGitContext } from './runtime-git-client-context'
import { callRuntimeGitRefAction } from './runtime-git-ref-actions-client'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'

const MUTATION_TIMEOUT_MS = 60_000

function worktree(context: Pick<RuntimeGitContext, 'worktreeId'>): string {
  if (!context.worktreeId) {
    throw new Error('Missing worktree selector')
  }
  return toRuntimeWorktreeSelector(context.worktreeId)
}

/** `wakeWslDistro`: a user act that may start a stopped WSL distro. */
export async function listRuntimeGitStashes(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  wakeWslDistro = false
): Promise<GitStashEntry[]> {
  return callRuntimeRpc<GitStashEntry[]>(
    context.target,
    'git.stashList',
    { worktree: worktree(context), ...(wakeWslDistro ? { wakeWslDistro: true } : {}) },
    { timeoutMs: 15_000 }
  )
}

export async function createRuntimeGitStash(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  options: GitStashCreateOptions
): Promise<void> {
  if (options.staged) {
    // Older hosts strip `staged` and would stash every change.
    await callRuntimeGitRefAction(
      context,
      'git.stashCreate',
      { ...options },
      MUTATION_TIMEOUT_MS,
      GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY
    )
    return
  }
  await callRuntimeRpc(
    context.target,
    'git.stashCreate',
    { worktree: worktree(context), ...options },
    { timeoutMs: MUTATION_TIMEOUT_MS }
  )
}

export async function applyRuntimeGitStash(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  index: number,
  pop: boolean,
  commit?: string
): Promise<GitStashApplyResult> {
  const result = await callRuntimeRpc<GitStashApplyResult | null>(
    context.target,
    'git.stashApply',
    { worktree: worktree(context), index, pop, ...(commit ? { commit } : {}) },
    { timeoutMs: MUTATION_TIMEOUT_MS }
  )
  return result?.stashKept ? { stashKept: true } : {}
}

export async function dropRuntimeGitStash(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  index: number,
  commit?: string
): Promise<void> {
  await callRuntimeRpc(
    context.target,
    'git.stashDrop',
    { worktree: worktree(context), index, ...(commit ? { commit } : {}) },
    { timeoutMs: MUTATION_TIMEOUT_MS }
  )
}

/** Drops these entries by commit; a stash pushed since they were listed is kept. */
export function dropRuntimeGitStashes(
  context: Pick<RuntimeGitContext, 'target' | 'worktreeId'>,
  commits: readonly string[]
): Promise<GitStashDropManyResult> {
  return callRuntimeGitRefAction(
    context,
    'git.stashDropMany',
    { commits },
    MUTATION_TIMEOUT_MS,
    GIT_REF_ACTIONS_V2_RUNTIME_CAPABILITY
  )
}
