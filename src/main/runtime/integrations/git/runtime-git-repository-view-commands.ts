import type {
  GitContributor,
  GitContributorScope
} from '../../../../shared/git/contributors/git-contributor'
import type { GitWorktreeListEntry } from '../../../../shared/git/worktrees/git-worktree-list-entry'
import { requireRuntimeGitProvider, type RuntimeGitCommandHost } from './runtime-git-command-target'
import { resolveGatedGitTarget } from './runtime-git-status-commands'

export class RuntimeGitRepositoryViewCommands {
  constructor(private readonly host: RuntimeGitCommandHost) {}

  async listRuntimeGitWorktrees(worktreeSelector: string): Promise<GitWorktreeListEntry[]> {
    const target = await resolveGatedGitTarget(this.host, worktreeSelector)
    return requireRuntimeGitProvider(target).listWorktreeEntries(target.worktree.path)
  }

  async listRuntimeGitContributors(
    worktreeSelector: string,
    scope?: GitContributorScope
  ): Promise<GitContributor[]> {
    const target = await resolveGatedGitTarget(this.host, worktreeSelector)
    return requireRuntimeGitProvider(target).listContributors(target.worktree.path, scope)
  }
}
