import type { GitPushRefTarget } from '../../../../shared/git/commands/git-ref-actions'
import type { GitRemoteEntry } from '../../../../shared/git/remotes/git-remote-entry'
import { requireRuntimeGitProvider, type RuntimeGitCommandHost } from './runtime-git-command-target'

export class RuntimeGitRemoteCommands {
  constructor(private readonly host: RuntimeGitCommandHost) {}

  async listRuntimeGitRemotes(worktreeSelector: string): Promise<GitRemoteEntry[]> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    return requireRuntimeGitProvider(target).listRemotes(target.worktree.path)
  }

  async addRuntimeGitRemote(
    worktreeSelector: string,
    name: string,
    url: string
  ): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).addRemote(target.worktree.path, name, url)
    return { ok: true }
  }

  async removeRuntimeGitRemote(worktreeSelector: string, name: string): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).removeRemote(target.worktree.path, name)
    return { ok: true }
  }

  async fetchRuntimeGitRemote(worktreeSelector: string, name: string): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).fetchNamedRemote(target.worktree.path, name)
    return { ok: true }
  }

  async pruneRuntimeGitRemote(worktreeSelector: string, name: string): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).pruneRemote(target.worktree.path, name)
    return { ok: true }
  }

  async pushRuntimeGitRef(
    worktreeSelector: string,
    remote: string,
    ref: GitPushRefTarget,
    setUpstream?: boolean
  ): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).pushRef(target.worktree.path, remote, ref, {
      setUpstream
    })
    return { ok: true }
  }

  async deleteRuntimeGitRemoteRef(
    worktreeSelector: string,
    remote: string,
    ref: GitPushRefTarget
  ): Promise<{ ok: true }> {
    const target = await this.host.resolveRuntimeGitTarget(worktreeSelector)
    await requireRuntimeGitProvider(target).deleteRemoteRef(target.worktree.path, remote, ref)
    return { ok: true }
  }
}
