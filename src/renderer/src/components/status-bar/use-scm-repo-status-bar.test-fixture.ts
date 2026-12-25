import { vi } from 'vitest'
import { create } from 'zustand'
import type { AppState } from '@/store/types'

export const listRuntimeGitRemotesMock = vi.fn<(...args: unknown[]) => unknown>()

type StatusBarTestState = Pick<
  AppState,
  | 'rightSidebarOpen'
  | 'rightSidebarEffectiveTab'
  | 'gitStatusByWorktree'
  | 'gitStatusHeadByWorktree'
  | 'gitStatusBranchByWorktree'
  | 'gitConflictOperationByWorktree'
  | 'remoteStatusesByWorktree'
  | 'remoteOperations'
>

export const statusBarTestStore = create<StatusBarTestState>(() => ({
  rightSidebarOpen: true,
  rightSidebarEffectiveTab: 'source-control',
  gitStatusByWorktree: { 'repo:/a': [] },
  gitStatusHeadByWorktree: { 'repo:/a': 'head1' },
  gitStatusBranchByWorktree: { 'repo:/a': 'refs/heads/main' },
  gitConflictOperationByWorktree: {},
  remoteStatusesByWorktree: {
    'repo:/a': { hasUpstream: false, ahead: 0, behind: 0 }
  },
  remoteOperations: []
}))
