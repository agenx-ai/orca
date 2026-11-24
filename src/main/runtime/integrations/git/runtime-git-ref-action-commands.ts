import type { GitCommitActionResult } from '../../../../shared/git/commands/git-commit-action'
import type { GitResetMode } from '../../../../shared/git/commands/git-ref-actions'
import { isFolderNestedGitSelector } from '../../../../shared/folder-workspaces/folder-nested-git'
import { requireRuntimeGitProvider, type RuntimeGitCommandHost } from './runtime-git-command-target'

export class RuntimeGitRefActionCommands {
  constructor(private readonly host: RuntimeGitCommandHost) {}

  async undoRuntimeGitCommit(worktreeSelector: string, commitId: string): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).undoCommit(target.worktree.path, commitId)
    return { ok: true }
  }

  async resetRuntimeGit(
    worktreeSelector: string,
    commitId: string,
    mode: GitResetMode
  ): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).resetToCommit(target.worktree.path, commitId, mode)
    return { ok: true }
  }

  async mergeRuntimeGitRef(worktreeSelector: string, ref: string): Promise<GitCommitActionResult> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    return requireRuntimeGitProvider(target).mergeRef(target.worktree.path, ref)
  }

  async rebaseRuntimeGitOntoRef(
    worktreeSelector: string,
    ref: string
  ): Promise<GitCommitActionResult> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    return requireRuntimeGitProvider(target).rebaseOntoRef(target.worktree.path, ref)
  }

  async deleteRuntimeGitBranch(
    worktreeSelector: string,
    name: string,
    force?: boolean
  ): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).deleteBranch(target.worktree.path, name, { force })
    return { ok: true }
  }

  async renameRuntimeGitBranch(
    worktreeSelector: string,
    name: string,
    newName: string
  ): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    const { renamedCurrent } = await requireRuntimeGitProvider(target).renameBranch(
      target.worktree.path,
      name,
      newName
    )
    // Same bookkeeping as an in-app switch; synthetic nested selectors own no metadata row.
    if (renamedCurrent && !isFolderNestedGitSelector(worktreeSelector)) {
      this.host.recordBranchSwitched?.(target.worktree)
    }
    return { ok: true }
  }
}
