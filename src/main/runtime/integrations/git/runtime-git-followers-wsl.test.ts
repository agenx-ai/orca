import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import * as gitExecFileModule from '../../../git/command-runner/git-exec-file'
import * as localProviderModule from '../../../providers/git/local-provider'
import type { RuntimeGitCommandHost, RuntimeGitTarget } from './runtime-git-command-target'
import { RuntimeGitStatusCommands } from './runtime-git-status-commands'
import { RuntimeGitRepositoryViewCommands } from './runtime-git-repository-view-commands'
import { RuntimeGitDiffCommands } from './runtime-git-diff-commands'
import { RuntimeGitRefWorkingTreeCommands } from './runtime-git-ref-working-tree-commands'
import { RuntimeGitRemoteCommands } from './runtime-git-remote-commands'
import { RuntimeGitStashCommands } from './runtime-git-stash-commands'
import { RuntimeGitTagCommands } from './runtime-git-tag-commands'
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

function stoppedWslGates() {
  return {
    assert: vi.spyOn(wslAccessGate, 'assertWslUncPathRunning').mockRejectedValue(stopped),
    guard: vi.spyOn(wslAccessGate, 'guardWslUncPathAccess').mockRejectedValue(stopped)
  }
}

type WslGates = ReturnType<typeof stoppedWslGates>

function expectGuardedOnce(gates: WslGates): void {
  expect(gates.guard).toHaveBeenCalledExactlyOnceWith(WSL_PATH, expect.any(Function), {
    wake: false,
    wslDistro: 'Ubuntu'
  })
}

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
        }),
      gated: expectGuardedOnce
    },
    {
      label: 'contributors',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitRepositoryViewCommands(host).listRuntimeGitContributors('id:repo-1', 'all'),
      gated: expectGuardedOnce
    },
    {
      label: 'worktree list',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitRepositoryViewCommands(host).listRuntimeGitWorktrees('id:repo-1'),
      gated: expectGuardedOnce
    },
    {
      label: 'stash list',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitStashCommands(host).listRuntimeGitStashes('id:repo-1'),
      gated: expectGuardedOnce
    },
    {
      label: 'tag list',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitTagCommands(host).listRuntimeGitTags('id:repo-1'),
      gated: expectGuardedOnce
    },
    {
      label: 'remote list',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitRemoteCommands(host).listRuntimeGitRemotes('id:repo-1'),
      gated: expectGuardedOnce
    },
    {
      label: 'ref to working tree changes',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitRefWorkingTreeCommands(host).getRuntimeGitRefWorkingTreeChanges(
          'id:repo-1',
          'main'
        ),
      gated: expectGuardedOnce
    },
    {
      label: 'ref to working tree diff',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitRefWorkingTreeCommands(host).getRuntimeGitRefWorkingTreeDiff('id:repo-1', {
          commitOid: 'a'.repeat(40),
          filePath: 'src/app.ts'
        }),
      gated: expectGuardedOnce
    },
    {
      label: 'commit line diff',
      run: (host: RuntimeGitCommandHost) =>
        new RuntimeGitDiffCommands(host).getRuntimeGitCommitLineDiff('id:repo-1', {
          oid: 'a'.repeat(40),
          path: 'src/app.ts',
          originalLine: 1
        }),
      gated: expectGuardedOnce
    }
  ])('refuses $label before touching Git or waking a stopped distro', async ({ run, gated }) => {
    const gates = stoppedWslGates()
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
    gated(gates)
    expect(createProvider).not.toHaveBeenCalled()
    expect(runGit).not.toHaveBeenCalled()
  })
})

it.each([
  {
    label: 'stash',
    run: (host: RuntimeGitCommandHost) =>
      new RuntimeGitStashCommands(host).listRuntimeGitStashes('id:repo-1', true)
  },
  {
    label: 'tag',
    run: (host: RuntimeGitCommandHost) =>
      new RuntimeGitTagCommands(host).listRuntimeGitTags('id:repo-1', true)
  },
  {
    label: 'remote',
    run: (host: RuntimeGitCommandHost) =>
      new RuntimeGitRemoteCommands(host).listRuntimeGitRemotes('id:repo-1', true)
  },
  {
    label: 'worktree',
    run: (host: RuntimeGitCommandHost) =>
      new RuntimeGitRepositoryViewCommands(host).listRuntimeGitWorktrees('id:repo-1', true)
  },
  {
    label: 'contributor',
    run: (host: RuntimeGitCommandHost) =>
      new RuntimeGitRepositoryViewCommands(host).listRuntimeGitContributors(
        'id:repo-1',
        'all',
        true
      )
  }
])('lets a user act read the $label list from a stopped WSL distro', async ({ run }) => {
  const guard = vi.spyOn(wslAccessGate, 'guardWslUncPathAccess').mockResolvedValue([])
  await expect(run(hostFor(targetFor(WSL_PATH)))).resolves.toEqual([])
  expect(guard).toHaveBeenCalledExactlyOnceWith(WSL_PATH, expect.any(Function), {
    wake: true,
    wslDistro: 'Ubuntu'
  })
})
