import type {
  GitRefWorkingTreeChanges,
  GitRefWorkingTreeDiffResult
} from '../../../../shared/git/diff/git-diff-compare-types'
import { assertGitDiffWithinTransportBudget } from '../../../../shared/git/diff/git-diff-transport-budget'
import { isLinkedWorktreeGitSelector } from '../../../../shared/git/worktrees/git-linked-worktree-selector'
import { remoteRpcResultExceedsContentBudget } from '../../../../shared/remote-runtime/rpc/remote-rpc-content-budget'
import {
  normalizeRuntimeGitRelativePath,
  requireRuntimeGitProvider,
  type RuntimeGitCommandHost
} from './runtime-git-command-target'
import { readRuntimeGitUnlessWslStopped } from './runtime-wsl-background-read-gate'

export class RuntimeGitRefWorkingTreeCommands {
  constructor(private readonly host: RuntimeGitCommandHost) {}

  // Why: a list past the reply budget becomes an explicit result instead of a failed send.
  async getRuntimeGitRefWorkingTreeChanges(
    worktreeSelector: string,
    ref: string,
    maxContentBytes?: number,
    wakeWslDistro = false
  ): Promise<GitRefWorkingTreeChanges> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector, {
      allowLinkedWorktree: true
    })
    const changes = await readRuntimeGitUnlessWslStopped(
      target,
      () => requireRuntimeGitProvider(target).getRefWorkingTreeChanges(target.worktree.path, ref),
      wakeWslDistro
    )
    return maxContentBytes !== undefined &&
      remoteRpcResultExceedsContentBudget(changes, maxContentBytes)
      ? {
          commitOid: changes.commitOid,
          entries: [],
          tooLarge: { entryCount: changes.entries.length }
        }
      : changes
  }

  // Why: cap the payload after execution-host dispatch.
  async getRuntimeGitRefWorkingTreeDiff(
    worktreeSelector: string,
    args: { commitOid: string; filePath: string; oldPath?: string },
    maxContentBytes?: number,
    wakeWslDistro = false
  ): Promise<GitRefWorkingTreeDiffResult> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector, {
      allowLinkedWorktree: true
    })
    const filePath = normalizeRuntimeGitRelativePath(args.filePath)
    const oldPath = args.oldPath ? normalizeRuntimeGitRelativePath(args.oldPath) : undefined
    const diff = await readRuntimeGitUnlessWslStopped(
      target,
      () =>
        requireRuntimeGitProvider(target).getRefWorkingTreeDiff(target.worktree.path, {
          commitOid: args.commitOid,
          filePath,
          ...(oldPath ? { oldPath } : {})
        }),
      wakeWslDistro
    )
    return assertGitDiffWithinTransportBudget(
      isLinkedWorktreeGitSelector(worktreeSelector)
        ? { ...diff, workingTreeEditable: false }
        : diff,
      maxContentBytes
    )
  }
}
