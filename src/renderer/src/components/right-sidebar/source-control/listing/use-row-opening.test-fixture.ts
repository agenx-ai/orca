import { vi } from 'vitest'
import { create } from 'zustand'

export const openBranchDiffMock = vi.fn<(...args: unknown[]) => void>()
export const openDiffMock =
  vi.fn<
    (
      worktreeId: string,
      filePath: string,
      path: string,
      language: string,
      staged: boolean,
      options?: { targetGroupId?: string }
    ) => void
  >()
export const openFileMock = vi.fn<(file: unknown, options: { targetGroupId?: string }) => void>()
export const createEmptySplitGroupMock = vi.fn(() => 'split-group')

type RowOpeningTestState = {
  activeGroupIdByWorktree: Record<string, string>
  groupsByWorktree: Record<string, { id: string }[]>
  activeTabTypeByWorktree: Record<string, string>
  createEmptySplitGroup: typeof createEmptySplitGroupMock
  openBranchDiff: typeof openBranchDiffMock
  openDiff: typeof openDiffMock
  openFile: typeof openFileMock
}

export const rowOpeningTestStore = create<RowOpeningTestState>(() => ({
  activeGroupIdByWorktree: { wt: 'group-1' },
  groupsByWorktree: { wt: [{ id: 'group-1' }] },
  activeTabTypeByWorktree: {},
  createEmptySplitGroup: createEmptySplitGroupMock,
  openBranchDiff: openBranchDiffMock,
  openDiff: openDiffMock,
  openFile: openFileMock
}))
