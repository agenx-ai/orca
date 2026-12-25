import type {
  GitStashApplyResult,
  GitStashCreateOptions,
  GitStashDropManyResult,
  GitStashEntry
} from '../../../../shared/git/stash/git-stash'
import { requireRuntimeGitProvider, type RuntimeGitCommandHost } from './runtime-git-command-target'
import { readRuntimeGitUnlessWslStopped } from './runtime-wsl-background-read-gate'

export class RuntimeGitStashCommands {
  constructor(private readonly host: RuntimeGitCommandHost) {}

  async listRuntimeGitStashes(
    worktreeSelector: string,
    wakeWslDistro = false
  ): Promise<GitStashEntry[]> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    return readRuntimeGitUnlessWslStopped(
      target,
      () => requireRuntimeGitProvider(target).listStashes(target.worktree.path),
      wakeWslDistro
    )
  }

  async createRuntimeGitStash(
    worktreeSelector: string,
    options: GitStashCreateOptions
  ): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).createStash(target.worktree.path, options)
    return { ok: true }
  }

  /** A commit id identifies the entry even if other stashes changed the index since the list was read. */
  async applyRuntimeGitStash(
    worktreeSelector: string,
    index: number,
    pop: boolean,
    commit?: string
  ): Promise<{ ok: true } & GitStashApplyResult> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    const result = await requireRuntimeGitProvider(target).applyStash(target.worktree.path, index, {
      pop,
      ...(commit ? { commit } : {})
    })
    return { ok: true, ...result }
  }

  async dropRuntimeGitStash(
    worktreeSelector: string,
    index: number,
    commit?: string
  ): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).dropStash(target.worktree.path, index, commit)
    return { ok: true }
  }

  async dropRuntimeGitStashes(
    worktreeSelector: string,
    commits: readonly string[]
  ): Promise<GitStashDropManyResult> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    return requireRuntimeGitProvider(target).dropStashes(target.worktree.path, commits)
  }
}
