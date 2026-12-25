import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../../shared/execution-host/execution-host'
import type { ScmRepo } from './scm-repo-types'

const mocks = vi.hoisted(() => ({
  readScmRepoStatus: vi.fn()
}))

vi.mock('./scm-repo-status-read', () => ({
  readScmRepoStatus: mocks.readScmRepoStatus
}))

import { headMoveBlocker, requireScmRepoHeadMovable } from './scm-repo-head-move-blocker'

const t: Translate = (_key, fallback, params) => {
  if (!params) {
    return fallback
  }
  return Object.entries(params).reduce(
    (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
    fallback
  )
}

const repo: ScmRepo = {
  key: `local::wt-head-move`,
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-head-move',
  worktreePath: '/workspace/head-move',
  executionHostId: LOCAL_EXECUTION_HOST_ID,
  connectionId: null,
  target: { kind: 'local' },
  name: 'head-move',
  pathLabel: 'head-move',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

const initialStatus = useAppStore.getState().gitStatusByWorktree
const initialOperations = useAppStore.getState().gitConflictOperationByWorktree
const initialErrors = useAppStore.getState().gitStatusReadErrorByWorktree

beforeEach(() => {
  mocks.readScmRepoStatus.mockReset()
  mocks.readScmRepoStatus.mockResolvedValue(undefined)
})

afterEach(() => {
  useAppStore.setState({
    gitStatusByWorktree: initialStatus,
    gitConflictOperationByWorktree: initialOperations,
    gitStatusReadErrorByWorktree: initialErrors
  })
})

describe('headMoveBlocker', () => {
  it('names each reason a HEAD-moving write must wait for', () => {
    const known = {
      agentWorking: false,
      statusKnown: true,
      readError: null,
      operation: 'unknown' as const
    }
    expect(headMoveBlocker(t, known)).toBeNull()
    expect(headMoveBlocker(t, { ...known, agentWorking: true })).toContain('An agent is working')
    expect(headMoveBlocker(t, { ...known, readError: 'offline' })).toContain(
      "Orca couldn't read this checkout's changes"
    )
    expect(headMoveBlocker(t, { ...known, statusKnown: false })).toContain(
      'Read this checkout’s changes before changing its current branch.'
    )
    expect(headMoveBlocker(t, { ...known, operation: 'merge' })).toBe(
      'Finish or abort the merge first.'
    )
  })
})

describe('requireScmRepoHeadMovable', () => {
  it('reads status afresh before allowing a write and refuses when that read reports a conflict', async () => {
    useAppStore.setState({
      gitStatusByWorktree: { [repo.worktreeId]: [] },
      gitConflictOperationByWorktree: { [repo.worktreeId]: 'unknown' },
      gitStatusReadErrorByWorktree: {}
    })
    mocks.readScmRepoStatus.mockImplementation(async () => {
      useAppStore.setState({ gitConflictOperationByWorktree: { [repo.worktreeId]: 'rebase' } })
    })

    await expect(requireScmRepoHeadMovable(t, repo)).rejects.toThrow(
      /Finish or abort the rebase first\./
    )
    expect(mocks.readScmRepoStatus).toHaveBeenCalledTimes(1)
  })

  it('refuses while the checkout status has not been read', async () => {
    useAppStore.setState({
      gitStatusByWorktree: {},
      gitConflictOperationByWorktree: {},
      gitStatusReadErrorByWorktree: {}
    })

    await expect(requireScmRepoHeadMovable(t, repo)).rejects.toThrow(
      /Read this checkout’s changes before changing its current branch\./
    )
  })
})
