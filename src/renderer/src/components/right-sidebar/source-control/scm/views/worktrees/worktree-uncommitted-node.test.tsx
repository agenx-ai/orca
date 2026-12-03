// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../../../shared/execution-host/execution-host'
import { createLinkedWorktreeGitSelector } from '../../../../../../../../shared/git/worktrees/git-linked-worktree-selector'
import type { GitStatusEntry } from '../../../../../../../../shared/git/status/git-status-types'
import { useAppStore } from '@/store/index'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { WorktreeNode } from './worktree-node'
import { WorktreeUncommittedNode } from './worktree-uncommitted-node'

vi.mock('../scm-inline-action-context', () => ({
  useScmInlineActionContext: () => ({ compareWorkingBlocked: null })
}))

vi.mock('../use-scm-view-row-opening', () => ({
  useScmViewRowOpening: () => ({ resolveSplitTargetGroupId: () => undefined })
}))

const parentRepo: ScmRepo = {
  key: 'nested:folder%3A1:main',
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: 'nested:folder%3A1:main',
  worktreePath: '/workspace/folder/main',
  name: 'main',
  pathLabel: 'main',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  executionHostId: LOCAL_EXECUTION_HOST_ID,
  connectionId: null,
  target: { kind: 'local' },
  nested: null,
  initialBranch: 'main'
}

const externalWorktreeRepo: ScmRepo = {
  ...parentRepo,
  key: `${parentRepo.key}\0/outside/wt`,
  worktreeId: createLinkedWorktreeGitSelector(parentRepo.worktreeId, '/outside/wt'),
  worktreePath: '/outside/wt',
  name: 'wt'
}

describe('WorktreeUncommittedNode for external linked worktrees', () => {
  const openDiff = vi.fn()
  const openFile = vi.fn()
  const openConflictFile = vi.fn()
  const trackConflictPath = vi.fn()
  const openRefWorkingTreeFileDiff = vi.fn()

  beforeEach(() => {
    openDiff.mockReset()
    openFile.mockReset()
    openConflictFile.mockReset()
    trackConflictPath.mockReset()
    openRefWorkingTreeFileDiff.mockReset()
    vi.spyOn(useAppStore, 'getState').mockReturnValue({
      ...useAppStore.getState(),
      openDiff,
      openFile,
      openConflictFile,
      trackConflictPath,
      openRefWorkingTreeFileDiff
    })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('disables conflict entries and routes untracked/added markdown without HEAD to read-only diff', () => {
    const entries: GitStatusEntry[] = [
      {
        path: 'conflict.txt',
        status: 'modified',
        area: 'unstaged',
        conflictKind: 'both_modified',
        conflictStatus: 'unresolved'
      },
      {
        path: 'notes.md',
        status: 'untracked',
        area: 'untracked'
      }
    ]

    render(
      <WorktreeUncommittedNode
        repo={parentRepo}
        worktree={externalWorktreeRepo}
        changes={{ status: 'ready', files: entries, headOid: null }}
        depth={1}
        onRetry={() => undefined}
      />
    )

    fireEvent.click(within(screen.getByTestId('scm-worktree-changes')).getByRole('button'))

    const rows = screen.getAllByTestId('git-history-commit-file')
    expect(rows).toHaveLength(2)

    const conflictRow = rows[0]
    expect(conflictRow).toHaveProperty('disabled', true)
    fireEvent.click(conflictRow)
    expect(openConflictFile).not.toHaveBeenCalled()
    expect(trackConflictPath).not.toHaveBeenCalled()
    expect(openDiff).not.toHaveBeenCalled()
    expect(openFile).not.toHaveBeenCalled()

    const markdownRow = rows[1]
    expect(markdownRow).toHaveProperty('disabled', false)
    fireEvent.click(markdownRow)
    expect(openFile).not.toHaveBeenCalled()
    expect(openDiff).toHaveBeenCalledTimes(1)
    expect(openDiff.mock.calls[0]?.[0]).toBe(externalWorktreeRepo.worktreeId)
    expect(openDiff.mock.calls[0]?.[2]).toBe('notes.md')
  })

  it('opens ref-worktree read-only diff when HEAD exists', () => {
    const entries: GitStatusEntry[] = [
      {
        path: 'README.md',
        status: 'untracked',
        area: 'untracked'
      }
    ]

    render(
      <WorktreeUncommittedNode
        repo={parentRepo}
        worktree={externalWorktreeRepo}
        changes={{ status: 'ready', files: entries, headOid: 'a'.repeat(40) }}
        depth={1}
        onRetry={() => undefined}
      />
    )

    fireEvent.click(within(screen.getByTestId('scm-worktree-changes')).getByRole('button'))
    fireEvent.click(screen.getByTestId('git-history-commit-file'))

    expect(openFile).not.toHaveBeenCalled()
    expect(openDiff).not.toHaveBeenCalled()
    expect(openRefWorkingTreeFileDiff).toHaveBeenCalledTimes(1)
    expect(openRefWorkingTreeFileDiff.mock.calls[0]?.[0]).toBe(externalWorktreeRepo.worktreeId)
    expect(openRefWorkingTreeFileDiff.mock.calls[0]?.[2]).toEqual({
      path: 'README.md',
      oldPath: undefined
    })
  })

  it('keeps ? and surfaces the host update prompt on an external worktree row when capability is false', () => {
    const upgradeReason = 'Update Orca on host-old to use Uncommitted changes'
    const row = {
      path: '/outside/wt',
      name: 'wt',
      branch: null,
      head: 'abcdef1234567890',
      current: false,
      main: false,
      catalogId: null,
      checkout: true
    }
    const baseProps = {
      row,
      depth: 0,
      expanded: true,
      dirty: null,
      changes: null,
      statusRepo: null,
      onRetryChanges: () => undefined,
      branch: null,
      compareBlockedReason: null,
      commits: undefined,
      repo: parentRepo,
      refreshRevision: 0,
      detachedCommits: false,
      commitActions: {
        loadCommitFiles: async () => [],
        openHistoryCommitDiff: async () => undefined,
        openCommitFile: () => undefined,
        handleCommitAction: async () => undefined
      },
      actions: { open: null, copyPath: null, reveal: null },
      onToggle: () => undefined,
      onLoadMore: () => undefined
    }

    const { rerender } = render(
      <WorktreeNode {...baseProps} changesUpgradeReason={upgradeReason} />
    )

    const worktreeRow = screen.getByTestId('scm-worktree-row')
    expect(worktreeRow.getAttribute('data-dirty')).toBe('unknown')
    expect(worktreeRow.textContent).toContain('abcdef1?')
    expect(within(worktreeRow).getByRole('button').getAttribute('title')).toContain(upgradeReason)
    expect(screen.getByTestId('scm-worktree-changes-upgrade').textContent).toBe(upgradeReason)

    rerender(<WorktreeNode {...baseProps} changesUpgradeReason={null} />)
    expect(screen.queryByTestId('scm-worktree-changes-upgrade')).toBeNull()
  })
})
