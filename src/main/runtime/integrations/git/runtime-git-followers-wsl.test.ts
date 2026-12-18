import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import * as gitExecFileModule from '../../../git/command-runner/git-exec-file'
import * as localProviderModule from '../../../providers/git/local-provider'
import type { RuntimeGitCommandHost, RuntimeGitTarget } from './runtime-git-command-target'
import { RuntimeGitStatusCommands } from './runtime-git-status-commands'
import { RuntimeGitRepositoryViewCommands } from './runtime-git-repository-view-commands'
import * as wslAccessGate from '../../../wsl/filesystem/wsl-unc-access-gate'

const WSL_PATH = String.raw`\\wsl.localhost\Ubuntu\home\me\repo`

function targetFor(
  path: string,
  hosts: { repo?: ExecutionHostId; target: ExecutionHostId } = { target: 'local' }
): RuntimeGitTarget {
  const git = { path, head: 'HEAD', branch: '', isBare: false, isMainWorktree: true }
  return {
    worktree: {
      ...git,
      git,
      id: `repo-1::${path}`,
      repoId: 'repo-1',
      displayName: 'project',
      comment: '',
      linkedIssue: null,
      linkedPR: null,
      linkedLinearIssue: null,
      isArchived: false,
      isUnread: false,
      isPinned: false,
      sortOrder: 0,
      lastActivityAt: 0
    },
    repo: {
      id: 'repo-1',
      path,
      displayName: 'project',
      badgeColor: '',
      addedAt: 0,
      kind: 'git',
      ...(hosts.repo ? { executionHostId: hosts.repo } : {})
    },
    executionHostId: hosts.target,
    localGitOptions: { wslDistro: 'Ubuntu' }
  }
}

function hostFor(target: RuntimeGitTarget): RuntimeGitCommandHost {
  return {
    resolveRuntimeGitTarget: async () => target,
    getRuntimeSettings: () => ({})
  }
}

const stopped = new wslAccessGate.WslDistroStoppedError('Ubuntu')

afterEach(() => {
  vi.restoreAllMocks()
})

describe('Git follower reads stay background on a stopped WSL distro', () => {
  it.each([
    {
      label: 'history',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitStatusCommands(host).getRuntimeGitHistory('id:repo-1', {
          path: 'src/app.ts'
        })
    },
    {
      label: 'contributors',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitRepositoryViewCommands(host).listRuntimeGitContributors('id:repo-1', 'all')
    },
    {
      label: 'worktree list',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitRepositoryViewCommands(host).listRuntimeGitWorktrees('id:repo-1')
    }
  ])('refuses $label before touching Git or waking a stopped distro', async ({ run }) => {
    const assertWsl = vi.spyOn(wslAccessGate, 'assertWslUncPathRunning').mockRejectedValue(stopped)
    const createProvider = vi
      .spyOn(localProviderModule, 'createLocalGitProvider')
      .mockImplementation(() => {
        throw new Error('A stopped WSL distro must not create a Git provider')
      })
    const runGit = vi
      .spyOn(gitExecFileModule, 'gitExecFileAsync')
      .mockRejectedValue(new Error('A stopped WSL distro must not run Git'))
    const target = targetFor(WSL_PATH)

    await expect(run(hostFor(target))).rejects.toMatchObject({
      code: 'WSL_DISTRO_STOPPED',
      distro: 'Ubuntu'
    })
    expect(assertWsl).toHaveBeenCalledExactlyOnceWith(WSL_PATH, 'Ubuntu')
    expect(createProvider).not.toHaveBeenCalled()
    expect(runGit).not.toHaveBeenCalled()
  })
})
