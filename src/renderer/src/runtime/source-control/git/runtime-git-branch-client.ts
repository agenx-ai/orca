import { translate } from '@/i18n/i18n'
import type { BranchSwitchTarget } from '../../../../../shared/git/branch-switch-target'
import type {
  RuntimeGitLocalBranches,
  RuntimeGitSwitchResult,
  RuntimeRepoSearchRefs
} from '../../../../../shared/worktree/catalog/runtime-worktree-contracts'
import type { RuntimeGitContext } from './runtime-git-client-context'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '../../rpc/calls/runtime-rpc-result'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'
import { runtimeEnvironmentSupportsCapability } from '../../rpc/compatibility/runtime-capability-proof'
import { REPO_SEARCH_REFS_WORKTREE_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'

export async function switchRuntimeGitBranch(
  context: RuntimeGitContext,
  target: BranchSwitchTarget,
  hostLabel = context.target.kind === 'environment'
    ? context.target.environmentId
    : translate('sourceControl.branchPicker.thisComputer', 'this computer'),
  beforeSend?: () => void
): Promise<RuntimeGitSwitchResult> {
  try {
    const params = { worktree: toRuntimeWorktreeSelector(context.worktreeId ?? ''), target }
    return await (beforeSend
      ? callRuntimeRpc<RuntimeGitSwitchResult>(context.target, 'git.switchBranch', params, {
          beforeSend
        })
      : callRuntimeRpc<RuntimeGitSwitchResult>(context.target, 'git.switchBranch', params))
  } catch (error) {
    if (error instanceof RuntimeRpcCallError && error.code === 'method_not_found') {
      throw new Error(
        translate(
          'sourceControl.branchPicker.updateHost',
          'Update Orca on {{host}} to switch branches from here.',
          { host: hostLabel }
        )
      )
    }
    throw error
  }
}
/** `wakeWslDistro`: a user act that may start a stopped WSL distro. */
export function listRuntimeGitBranches(
  context: RuntimeGitContext,
  wakeWslDistro = false
): Promise<RuntimeGitLocalBranches> {
  return callRuntimeRpc(context.target, 'git.localBranches', {
    worktree: toRuntimeWorktreeSelector(context.worktreeId ?? ''),
    ...(wakeWslDistro ? { wakeWslDistro: true } : {})
  })
}
export function searchRuntimeRemoteBranches(
  context: RuntimeGitContext,
  repoId: string,
  query: string
): Promise<RuntimeRepoSearchRefs> {
  return callRuntimeRpc(context.target, 'repo.searchRefs', {
    repo: repoId,
    query,
    limit: 50,
    namespace: 'remote'
  })
}
/** Remote branches of a repo addressed by its worktree (a nested repo has no catalog row); null
 *  when the host predates worktree-addressed search, so only local branches are offered. */
export async function searchRuntimeWorktreeRemoteBranches(
  context: RuntimeGitContext,
  query: string
): Promise<RuntimeRepoSearchRefs | null> {
  const worktreeId = context.worktreeId ?? ''
  if (
    context.target.kind === 'environment' &&
    !(await runtimeEnvironmentSupportsCapability(
      context.target.environmentId,
      REPO_SEARCH_REFS_WORKTREE_RUNTIME_CAPABILITY
    ))
  ) {
    return null
  }
  return callRuntimeRpc(context.target, 'repo.searchRefs', {
    repo: worktreeId,
    worktree: toRuntimeWorktreeSelector(worktreeId),
    query,
    limit: 50,
    namespace: 'remote'
  })
}
export function branchSwitchExistingBranch(error: unknown): string | null {
  if (!(error instanceof RuntimeRpcCallError)) {
    return null
  }
  const data = error.response.error.data
  return typeof data === 'object' &&
    data !== null &&
    'existingBranch' in data &&
    typeof data.existingBranch === 'string'
    ? data.existingBranch
    : null
}
