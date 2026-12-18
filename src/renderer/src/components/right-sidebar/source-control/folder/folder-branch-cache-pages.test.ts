import { beforeEach, describe, expect, it } from 'vitest'
import type { GitHistoryResult } from '../../../../../../shared/git/history/git-history-types'
import {
  claimFolderBranchCurrentExpansion,
  clearFolderBranchCommits,
  clearFolderBranchCommitsWhere,
  readFolderBranchCache,
  writeFolderBranchCommits,
  writeFolderBranchExpanded,
  type FolderBranchCacheKey
} from './folder-branch-cache'

function history(label: string): GitHistoryResult {
  return {
    items: [
      {
        id: `${label}-commit`,
        parentIds: [],
        subject: `${label} commit`,
        message: `${label} commit`,
        author: 'Dev',
        authorEmail: 'dev@example.com',
        timestamp: 1_763_000_000_000
      }
    ],
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: true,
    limit: 50,
    currentRef: {
      id: `refs/heads/${label}`,
      name: label,
      revision: `${label}-head`,
      category: 'branches'
    }
  }
}

const repoA = 'local::nested:folder:alpha'
const repoB = 'local::nested:folder:beta'

function key(repoKey: string, view: string): FolderBranchCacheKey {
  return { repoKey, worktreeId: `${repoKey}:wt`, view }
}

beforeEach(() => {
  // Start each test without other entries so page isolation is unambiguous.
  clearFolderBranchCommitsWhere('repoKey', repoA)
  clearFolderBranchCommitsWhere('repoKey', repoB)
})

describe('folder branch cache page isolation', () => {
  it('keeps paged commits separate for two repositories and for Branches versus Worktrees', () => {
    const aBranches = key(repoA, 'branches')
    const aWorktrees = key(repoA, 'worktrees')
    const bBranches = key(repoB, 'branches')
    const aPages = {
      'refs/heads/main': {
        status: 'ready' as const,
        result: history('alpha-main'),
        loadingMore: true
      }
    }
    const aWorktreePages = {
      'refs/heads/main': { status: 'ready' as const, result: history('alpha-worktree') }
    }
    const bPages = {
      'refs/heads/main': { status: 'ready' as const, result: history('beta-main') }
    }

    writeFolderBranchCommits(aBranches, aPages, 'alpha-head-1')
    writeFolderBranchCommits(aWorktrees, aWorktreePages, 'alpha-head-2')
    writeFolderBranchCommits(bBranches, bPages, 'beta-head')

    const aRead = readFolderBranchCache(aBranches)
    const aWorktreeRead = readFolderBranchCache(aWorktrees)
    const bRead = readFolderBranchCache(bBranches)
    expect(aRead?.repoKey).toBe(repoA)
    expect(aRead?.worktreeId).toBe(aBranches.worktreeId)
    expect(aRead?.headOid).toBe('alpha-head-1')
    expect(aRead?.commits['refs/heads/main']).toEqual({
      status: 'ready',
      result: history('alpha-main')
    })
    expect(aWorktreeRead?.repoKey).toBe(repoA)
    expect(aWorktreeRead?.headOid).toBe('alpha-head-2')
    expect(aWorktreeRead?.commits['refs/heads/main']).toEqual({
      status: 'ready',
      result: history('alpha-worktree')
    })
    expect(bRead?.repoKey).toBe(repoB)
    expect(bRead?.headOid).toBe('beta-head')
    expect(bRead?.commits['refs/heads/main']).toEqual({
      status: 'ready',
      result: history('beta-main')
    })

    // Clearing one repo's page cache leaves its other views and the other repo intact.
    clearFolderBranchCommits(aBranches)
    expect(readFolderBranchCache(aBranches)?.commits).toEqual({})
    expect(readFolderBranchCache(aWorktrees)?.commits['refs/heads/main']?.status).toBe('ready')
    expect(readFolderBranchCache(bBranches)?.commits['refs/heads/main']?.status).toBe('ready')

    // Clearing by repo drops every view of that repo, not the sibling repo.
    clearFolderBranchCommitsWhere('repoKey', repoB)
    expect(readFolderBranchCache(bBranches)?.commits).toEqual({})
    expect(readFolderBranchCache(aWorktrees)?.commits['refs/heads/main']?.status).toBe('ready')

    // Refs invalidation drops pages by worktree id but keeps expansion claims and other repos.
    expect(claimFolderBranchCurrentExpansion(aWorktrees, 'refs/heads/main')).toBe(true)
    expect(claimFolderBranchCurrentExpansion(aWorktrees, 'refs/heads/main')).toBe(false)
    expect(readFolderBranchCache(aWorktrees)?.commits['refs/heads/main']?.status).toBe('ready')
  })

  it('retains prepared pages only when ready and preserves separate expansion sets per repo and view', () => {
    const aBranches = key(repoA, 'branches')
    const aWorktrees = key(repoA, 'worktrees')
    const bBranches = key(repoB, 'branches')
    writeFolderBranchCommits(
      aBranches,
      {
        ready: { status: 'ready', result: history('alpha-ready') },
        loading: { status: 'loading' },
        error: { status: 'error', error: 'failed' }
      },
      'head'
    )
    writeFolderBranchCommits(
      aWorktrees,
      { ready: { status: 'ready', result: history('alpha-worktree') } },
      'head-wt'
    )
    writeFolderBranchCommits(
      bBranches,
      { ready: { status: 'ready', result: history('beta-ready') } },
      'beta-head'
    )
    writeFolderBranchExpanded(aBranches, new Set(['refs/heads/main']))
    expect(readFolderBranchCache(aBranches)?.commits).toEqual({
      ready: { status: 'ready', result: history('alpha-ready') }
    })
    expect(readFolderBranchCache(aBranches)?.expanded).toEqual(new Set(['refs/heads/main']))
    expect(readFolderBranchCache(aWorktrees)?.expanded ?? new Set()).toEqual(new Set())

    writeFolderBranchExpanded(aWorktrees, new Set(['refs/heads/worktree']))
    expect(readFolderBranchCache(aBranches)?.expanded).toEqual(new Set(['refs/heads/main']))
    expect(readFolderBranchCache(aWorktrees)?.expanded).toEqual(new Set(['refs/heads/worktree']))

    // A worktree-id invalidation clears the cached pages of every view of that worktree, and only it.
    clearFolderBranchCommitsWhere('worktreeId', aBranches.worktreeId)
    expect(readFolderBranchCache(aBranches)?.commits).toEqual({})
    expect(readFolderBranchCache(aWorktrees)?.commits).toEqual({})
    expect(readFolderBranchCache(bBranches)?.commits.ready?.status).toBe('ready')
    expect(readFolderBranchCache(aBranches)?.expanded).toEqual(new Set(['refs/heads/main']))
  })
})
