import { describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import { createLinkedWorktreeGitSelector } from '../../../shared/git/worktrees/git-linked-worktree-selector'
import type { GitWorktreeListEntry } from '../../../shared/git/worktrees/git-worktree-list-entry'
import { resolvedWorktreeFromFolderWorkspace } from './folder-nested-git-target'
import {
  resolveLinkedWorktreeGitTarget,
  type ResolvedRuntimeGitTarget
} from './linked-worktree-git-target'

function makeParentTarget(
  overrides: Partial<ResolvedRuntimeGitTarget> = {}
): ResolvedRuntimeGitTarget {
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
      id: 'nested:folder%3A1:main-repo',
      repoId: 'repo-1',
      path: '/workspace/folder/main-repo',
      displayName: 'main-repo',
      branch: 'refs/heads/main',
      head: '1'.repeat(40),
      isBare: false,
      isMainWorktree: true,
      git: {
        path: '/workspace/folder/main-repo',
        head: '1'.repeat(40),
        branch: 'refs/heads/main',
        isBare: false,
        isMainWorktree: true
      }
    },
    ...overrides
  }
}

const sampleEntries: GitWorktreeListEntry[] = [
  {
    path: '/workspace/folder/main-repo',
    head: '1'.repeat(40),
    branch: 'refs/heads/main',
    detached: false,
    isBare: false,
    isMainWorktree: true,
    locked: false,
    prunable: false,
    isCurrent: true
  },
  {
    path: '/workspace/outside-wt',
    head: '2'.repeat(40),
    branch: 'refs/heads/feature',
    detached: false,
    isBare: false,
    isMainWorktree: false,
    locked: false,
    prunable: false,
    isCurrent: false
  },
  {
    path: '/workspace/bare.git',
    head: '',
    branch: null,
    detached: false,
    isBare: true,
    isMainWorktree: true,
    locked: false,
    prunable: false,
    isCurrent: false
  },
  {
    path: '/workspace/separate-admin.git',
    head: '3'.repeat(40),
    branch: 'refs/heads/main',
    detached: false,
    isBare: false,
    isMainWorktree: true,
    locked: false,
    prunable: false,
    isCurrent: false,
    adminDir: true
  },
  {
    path: '/workspace/stale-prunable-wt',
    head: '4'.repeat(40),
    branch: 'refs/heads/old',
    detached: false,
    isBare: false,
    isMainWorktree: false,
    locked: false,
    prunable: true,
    prunableReason: 'gitdir file points to non-existent location',
    isCurrent: false
  }
]

const matchingCommonDir = vi.fn(async () => '/workspace/folder/main-repo/.git')

describe('resolveLinkedWorktreeGitTarget', () => {
  it('resolves a linked worktree verified by git worktree list and matching common git dir', async () => {
    const parent = makeParentTarget()
    const selector = createLinkedWorktreeGitSelector(parent.worktree.id, '/workspace/outside-wt')
    const listEntries = vi.fn(async () => sampleEntries)
    const readCommonDir = vi.fn(async () => '/workspace/folder/main-repo/.git')

    const readTopLevel = vi.fn(async (path: string) => path)

    const resolved = await resolveLinkedWorktreeGitTarget(
      selector,
      async () => parent,
      listEntries,
      readCommonDir,
      readTopLevel
    )

    expect(resolved.worktree.id).toBe(selector)
    expect(resolved.worktree.path).toBe('/workspace/outside-wt')
    expect(resolved.worktree.displayName).toBe('outside-wt')
    expect(resolved.worktree.branch).toBe('refs/heads/feature')
    expect(resolved.worktree.head).toBe('2'.repeat(40))
    expect(resolved.executionHostId).toBe(LOCAL_EXECUTION_HOST_ID)
    expect(readCommonDir).toHaveBeenCalledWith('/workspace/folder/main-repo', undefined)
    expect(readCommonDir).toHaveBeenCalledWith('/workspace/outside-wt', undefined)
    expect(readTopLevel).toHaveBeenCalledWith('/workspace/outside-wt', undefined)
  })

  it('rejects a registered path that resolves to an enclosing checkout of the same repository', async () => {
    const parent = makeParentTarget()
    await expect(
      resolveLinkedWorktreeGitTarget(
        createLinkedWorktreeGitSelector(parent.worktree.id, '/workspace/outside-wt'),
        async () => parent,
        vi.fn(async () => sampleEntries),
        vi.fn(async () => '/workspace/folder/main-repo/.git'),
        vi.fn(async () => '/workspace')
      )
    ).rejects.toThrow('selector_not_found')
  })

  it('rejects paths outside the parent repository worktree list, bare rows, admin dirs, prunable rows, and nested linked selectors', async () => {
    const parent = makeParentTarget()
    const listEntries = vi.fn(async () => sampleEntries)
    const readCommonDir = vi.fn(async () => '/workspace/folder/main-repo/.git')

    await expect(
      resolveLinkedWorktreeGitTarget(
        createLinkedWorktreeGitSelector(parent.worktree.id, '/etc/passwd'),
        async () => parent,
        listEntries,
        readCommonDir
      )
    ).rejects.toThrow('selector_not_found')

    await expect(
      resolveLinkedWorktreeGitTarget(
        createLinkedWorktreeGitSelector(parent.worktree.id, '/workspace/bare.git'),
        async () => parent,
        listEntries,
        readCommonDir
      )
    ).rejects.toThrow('selector_not_found')

    await expect(
      resolveLinkedWorktreeGitTarget(
        createLinkedWorktreeGitSelector(parent.worktree.id, '/workspace/separate-admin.git'),
        async () => parent,
        listEntries,
        readCommonDir
      )
    ).rejects.toThrow('selector_not_found')

    await expect(
      resolveLinkedWorktreeGitTarget(
        createLinkedWorktreeGitSelector(parent.worktree.id, '/workspace/stale-prunable-wt'),
        async () => parent,
        listEntries,
        readCommonDir
      )
    ).rejects.toThrow('selector_not_found')

    const outer = createLinkedWorktreeGitSelector(
      createLinkedWorktreeGitSelector(parent.worktree.id, '/workspace/outside-wt'),
      '/workspace/outside-wt'
    )
    await expect(
      resolveLinkedWorktreeGitTarget(outer, async () => parent, listEntries, readCommonDir)
    ).rejects.toThrow('selector_not_found')
    expect(readCommonDir).not.toHaveBeenCalled()
  })

  it('rejects a registered path occupied by another repository or missing its git common dir', async () => {
    const parent = makeParentTarget()
    const selector = createLinkedWorktreeGitSelector(parent.worktree.id, '/workspace/outside-wt')
    const listEntries = vi.fn(async () => sampleEntries)

    const differentRepoCommonDir = vi.fn(async (repoPath: string) =>
      repoPath === parent.worktree.path
        ? '/workspace/folder/main-repo/.git'
        : '/workspace/other-repo/.git'
    )
    await expect(
      resolveLinkedWorktreeGitTarget(
        selector,
        async () => parent,
        listEntries,
        differentRepoCommonDir
      )
    ).rejects.toThrow('selector_not_found')

    const missingTargetCommonDir = vi.fn(async (repoPath: string) =>
      repoPath === parent.worktree.path ? '/workspace/folder/main-repo/.git' : undefined
    )
    await expect(
      resolveLinkedWorktreeGitTarget(
        selector,
        async () => parent,
        listEntries,
        missingTargetCommonDir
      )
    ).rejects.toThrow('selector_not_found')
  })

  it('rejects unreachable direct SSH parent routes before listing', async () => {
    const sshParent = makeParentTarget({ executionHostId: 'ssh:host-1' })
    const listEntries = vi.fn(async () => sampleEntries)

    await expect(
      resolveLinkedWorktreeGitTarget(
        createLinkedWorktreeGitSelector(sshParent.worktree.id, '/workspace/outside-wt'),
        async () => sshParent,
        listEntries,
        matchingCommonDir
      )
    ).rejects.toThrow()
    expect(listEntries).not.toHaveBeenCalled()
  })
})
