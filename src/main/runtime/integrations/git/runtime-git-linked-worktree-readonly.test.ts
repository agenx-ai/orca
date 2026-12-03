import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import {
  createLinkedWorktreeGitSelector,
  isLinkedWorktreeGitSelector
} from '../../../../shared/git/worktrees/git-linked-worktree-selector'
import { resolvedWorktreeFromFolderWorkspace } from '../../workspaces/folder-nested-git-target'
import { RuntimeWorkspaceFileTargets } from '../../workspaces/workspace-file-session-targets'
import { RuntimeGitCommands } from './orca-runtime-git'
import type { ResolveRuntimeGitTargetOptions, RuntimeGitTarget } from './runtime-git-command-target'
import type * as ProviderDispatch from '../../../providers/execution-host-provider-dispatch'

const providerSpies = vi.hoisted(() => ({
  createProvider: vi.fn(),
  getStatus: vi.fn(),
  getDiff: vi.fn(),
  getRefWorkingTreeChanges: vi.fn(),
  getRefWorkingTreeDiff: vi.fn()
}))

vi.mock('../../../providers/execution-host-provider-dispatch', async () => {
  const actual = await vi.importActual<typeof ProviderDispatch>(
    '../../../providers/execution-host-provider-dispatch'
  )
  return {
    ...actual,
    resolveGitRouteForHost: vi.fn(() => ({
      kind: 'local',
      createProvider: providerSpies.createProvider
    }))
  }
})

const LINKED_SELECTOR = createLinkedWorktreeGitSelector(
  'nested:folder%3A1:main-repo',
  '/workspace/outside-wt'
)

function makeLinkedTarget(): RuntimeGitTarget {
  const base = resolvedWorktreeFromFolderWorkspace({
    id: 'ws-1',
    projectGroupId: 'group-1',
    name: 'folder',
    folderPath: '/workspace/folder',
    linkedTask: null,
    comment: '',
    isArchived: false,
    isUnread: false,
    isPinned: false,
    sortOrder: 0,
    lastActivityAt: 0,
    createdAt: 0,
    updatedAt: 0
  })
  return {
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    worktree: {
      ...base,
      id: LINKED_SELECTOR,
      repoId: 'repo-1',
      path: '/workspace/outside-wt',
      displayName: 'outside-wt',
      branch: 'refs/heads/feature',
      head: '2'.repeat(40),
      isBare: false,
      isMainWorktree: false,
      git: {
        path: '/workspace/outside-wt',
        head: '2'.repeat(40),
        branch: 'refs/heads/feature',
        isBare: false,
        isMainWorktree: false
      }
    }
  }
}

describe('linked-worktree selector read-only enforcement', () => {
  beforeEach(() => {
    providerSpies.createProvider.mockReset()
    providerSpies.getStatus.mockReset()
    providerSpies.getDiff.mockReset()
    providerSpies.getRefWorkingTreeChanges.mockReset()
    providerSpies.getRefWorkingTreeDiff.mockReset()
    providerSpies.createProvider.mockReturnValue({
      getStatus: providerSpies.getStatus,
      getDiff: providerSpies.getDiff,
      getRefWorkingTreeChanges: providerSpies.getRefWorkingTreeChanges,
      getRefWorkingTreeDiff: providerSpies.getRefWorkingTreeDiff
    })
  })

  it('rejects linked-worktree selectors in RuntimeWorkspaceFileTargets.resolveRuntimeGitTarget unless explicitly allowed', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: reads the private method off the prototype; the signature matches its declaration.
    const resolveTarget = RuntimeWorkspaceFileTargets.prototype['resolveRuntimeGitTarget'] as (
      selector: string,
      options?: ResolveRuntimeGitTargetOptions
    ) => Promise<RuntimeGitTarget>

    await expect(resolveTarget.call({}, LINKED_SELECTOR)).rejects.toThrow('selector_not_found')
    await expect(
      resolveTarget.call({}, LINKED_SELECTOR, { allowLinkedWorktree: false })
    ).rejects.toThrow('selector_not_found')
  })

  it('rejects mutating git commands before invoking the provider', async () => {
    const resolveRuntimeGitTarget = vi.fn(
      async (selector: string, options?: ResolveRuntimeGitTargetOptions) => {
        if (isLinkedWorktreeGitSelector(selector) && !options?.allowLinkedWorktree) {
          throw new Error('selector_not_found')
        }
        return makeLinkedTarget()
      }
    )
    const commands = new RuntimeGitCommands({
      resolveRuntimeGitTarget,
      getRuntimeSettings: () => ({})
    })

    const writeCalls: (() => Promise<unknown>)[] = [
      () => commands.stageRuntimeGitPath(LINKED_SELECTOR, 'file.txt'),
      () => commands.stageRuntimeGitPathContent(LINKED_SELECTOR, 'file.txt', 'hello'),
      () => commands.unstageRuntimeGitPath(LINKED_SELECTOR, 'file.txt'),
      () => commands.discardRuntimeGitPath(LINKED_SELECTOR, 'file.txt'),
      () => commands.bulkStageRuntimeGitPaths(LINKED_SELECTOR, ['file.txt']),
      () => commands.bulkUnstageRuntimeGitPaths(LINKED_SELECTOR, ['file.txt']),
      () => commands.bulkDiscardRuntimeGitPaths(LINKED_SELECTOR, ['file.txt']),
      () => commands.resolveRuntimeGitConflict(LINKED_SELECTOR, 'file.txt', 'mark_resolved'),
      () => commands.commitRuntimeGit(LINKED_SELECTOR, 'msg'),
      () => commands.checkoutRuntimeGitBranch(LINKED_SELECTOR, 'main'),
      () => commands.switchRuntimeGitBranch(LINKED_SELECTOR, { kind: 'local', name: 'main' }),
      () => commands.resetRuntimeGit(LINKED_SELECTOR, '1'.repeat(40), 'mixed'),
      () => commands.mergeRuntimeGitRef(LINKED_SELECTOR, 'main'),
      () => commands.rebaseRuntimeGitOntoRef(LINKED_SELECTOR, 'main'),
      () => commands.deleteRuntimeGitBranch(LINKED_SELECTOR, 'feature'),
      () => commands.renameRuntimeGitBranch(LINKED_SELECTOR, 'feature', 'feature-2'),
      () => commands.createRuntimeGitStash(LINKED_SELECTOR, { includeUntracked: false }),
      () => commands.createRuntimeGitTag(LINKED_SELECTOR, 'v1', '1'.repeat(40)),
      () => commands.pushRuntimeGit(LINKED_SELECTOR)
    ]

    for (const run of writeCalls) {
      await expect(run()).rejects.toThrow('selector_not_found')
    }
    expect(providerSpies.createProvider).not.toHaveBeenCalled()
  })

  it('opts in only read-only inspection commands for linked-worktree selectors', async () => {
    const resolveRuntimeGitTarget = vi.fn(
      async (selector: string, options?: ResolveRuntimeGitTargetOptions) => {
        if (isLinkedWorktreeGitSelector(selector) && !options?.allowLinkedWorktree) {
          throw new Error('selector_not_found')
        }
        return makeLinkedTarget()
      }
    )
    const commands = new RuntimeGitCommands({
      resolveRuntimeGitTarget,
      getRuntimeSettings: () => ({})
    })
    providerSpies.getStatus.mockResolvedValue({
      entries: [],
      branch: 'feature',
      head: '2'.repeat(40)
    })
    providerSpies.getDiff.mockResolvedValue({
      kind: 'text',
      originalContent: 'a',
      modifiedContent: 'b',
      originalIsBinary: false,
      modifiedIsBinary: false
    })
    providerSpies.getRefWorkingTreeChanges.mockResolvedValue({
      commitOid: '2'.repeat(40),
      entries: []
    })
    providerSpies.getRefWorkingTreeDiff.mockResolvedValue({
      kind: 'text',
      originalContent: 'a',
      modifiedContent: 'b',
      originalIsBinary: false,
      modifiedIsBinary: false,
      workingTreeEditable: true
    })

    await commands.getRuntimeGitStatus(LINKED_SELECTOR)
    await commands.getRuntimeGitDiff(LINKED_SELECTOR, 'file.txt', false)
    await commands.getRuntimeGitRefWorkingTreeChanges(LINKED_SELECTOR, 'HEAD')
    const refDiff = await commands.getRuntimeGitRefWorkingTreeDiff(LINKED_SELECTOR, {
      commitOid: '2'.repeat(40),
      filePath: 'file.txt'
    })

    expect(refDiff.workingTreeEditable).toBe(false)
    expect(resolveRuntimeGitTarget).toHaveBeenCalledTimes(4)
    for (const call of resolveRuntimeGitTarget.mock.calls) {
      expect(call[1]).toEqual({ allowLinkedWorktree: true })
    }
    expect(providerSpies.createProvider).toHaveBeenCalledTimes(4)
  })
})
