// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  GitBranchChangeEntry,
  GitBranchCompareSummary
} from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import {
  createEmptySplitGroupMock,
  openBranchDiffMock,
  openDiffMock,
  openFileMock
} from './use-row-opening.test-fixture'

vi.mock('@/store', async () => ({
  useAppStore: (await import('./use-row-opening.test-fixture')).rowOpeningTestStore
}))
vi.mock('@/store/index', async () => ({
  useAppStore: (await import('./use-row-opening.test-fixture')).rowOpeningTestStore
}))

import { useSourceControlRowOpening } from './use-row-opening'
import { isSourceControlAltSplitOpenModifier, type SourceControlRowOpenEvent } from './split-open'

const SUMMARY: GitBranchCompareSummary = {
  baseRef: 'origin/main',
  baseOid: 'b1',
  compareRef: 'feature',
  headOid: 'h1',
  mergeBase: 'm1',
  changedFiles: 1,
  status: 'ready'
}

const ENTRY: GitBranchChangeEntry = { path: 'src/a.ts', status: 'modified' }
const FILE: GitStatusEntry = { path: 'src/a.ts', status: 'modified', area: 'unstaged' }

function event(modifiers: Partial<SourceControlRowOpenEvent>): SourceControlRowOpenEvent {
  return { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...modifiers }
}

function useOpening(): ReturnType<typeof useSourceControlRowOpening> {
  return useSourceControlRowOpening({
    splitOpenModifier: isSourceControlAltSplitOpenModifier,
    activeWorktreeId: 'wt',
    worktreePath: '/repo',
    flatEntriesByKey: new Map(),
    visibleBranchPaths: new Set(),
    branchSummary: SUMMARY
  })
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('useSourceControlRowOpening committed rows', () => {
  it('opens a Committed on branch row in a split on Ctrl+click', () => {
    const { result } = renderHook(useOpening)

    act(() => result.current.openCommittedDiff(ENTRY, event({ ctrlKey: true })))

    expect(createEmptySplitGroupMock).toHaveBeenCalledOnce()
    expect(openBranchDiffMock).toHaveBeenCalledWith(
      'wt',
      '/repo',
      ENTRY,
      SUMMARY,
      expect.any(String),
      expect.objectContaining({ targetGroupId: 'split-group' })
    )
  })
})

describe('useSourceControlRowOpening inline Open File', () => {
  it.each([
    ['Ctrl', { ctrlKey: true }],
    ['Shift', { shiftKey: true }],
    ['Alt', { altKey: true }]
  ] satisfies [string, Partial<SourceControlRowOpenEvent>][])(
    'opens the file in a split on %s+click, unlike the multi-select row itself',
    (_name, modifiers) => {
      const { result } = renderHook(useOpening)

      act(() => result.current.handleOpenFile(FILE, event(modifiers)))

      expect(openFileMock).toHaveBeenCalledOnce()
      expect(openFileMock.mock.lastCall?.[1].targetGroupId).toBe('split-group')
    }
  )

  it('opens the file in the current pane on a plain click', () => {
    const { result } = renderHook(useOpening)

    act(() => result.current.handleOpenFile(FILE, event({})))

    expect(createEmptySplitGroupMock).not.toHaveBeenCalled()
    expect(openFileMock.mock.lastCall?.[1].targetGroupId).toBeUndefined()
  })

  it('keeps the row diff on Alt-only split open', () => {
    const { result } = renderHook(useOpening)

    act(() => result.current.handleOpenDiff(FILE, event({ ctrlKey: true })))
    expect(createEmptySplitGroupMock).not.toHaveBeenCalled()

    act(() => result.current.handleOpenDiff(FILE, event({ altKey: true })))
    expect(createEmptySplitGroupMock).toHaveBeenCalledOnce()
    expect(openDiffMock.mock.lastCall?.[5]?.targetGroupId).toBe('split-group')
  })
})
