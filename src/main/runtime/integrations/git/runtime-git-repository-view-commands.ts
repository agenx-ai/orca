import type {
  GitContributor,
  GitContributorScope
} from '../../../../shared/git/contributors/git-contributor'
import type { GitWorktreeListEntry } from '../../../../shared/git/worktrees/git-worktree-list-entry'
import { requireRuntimeGitProvider, type RuntimeGitCommandHost } from './runtime-git-command-target'
import { readRuntimeGitUnlessWslStopped } from './runtime-wsl-background-read-gate'

export class RuntimeGitRepositoryViewCommands {
  constructor(private readonly host: RuntimeGitCommandHost) {}

  async listRuntimeGitWorktrees(
    worktreeSelector: string,
    wakeWslDistro = false
  ): Promise<GitWorktreeListEntry[]> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    return readRuntimeGitUnlessWslStopped(
      target,
      () => requireRuntimeGitProvider(target).listWorktreeEntries(target.worktree.path),
      wakeWslDistro
    )
  }

  async listRuntimeGitContributors(
    worktreeSelector: string,
    scope?: GitContributorScope,
    wakeWslDistro = false
  ): Promise<GitContributor[]> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    return readRuntimeGitUnlessWslStopped(
      target,
      () => requireRuntimeGitProvider(target).listContributors(target.worktree.path, scope),
      wakeWslDistro
    )
  }
}
