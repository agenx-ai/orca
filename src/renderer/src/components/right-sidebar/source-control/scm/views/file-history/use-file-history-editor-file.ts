import { useMemo } from 'react'
import { create } from 'zustand'
import { useAppStore } from '@/store/index'
import { useAppStoreFields } from '@/store/use-app-store-keys'
import { openFileById } from '@/components/editor/blame/git-blame-target'
import {
  getOpenFileExecutionHostId,
  hasOpenFileExecutionHostEvidence
} from '@/lib/workspace/ownership/unified-tab-host-ownership'
import { getResolvedExecutionHostIdForWorktree } from '@/lib/workspace/ownership/resolved-worktree-execution-host'
import type { FileHistoryFile } from './file-history-repo'

// Diff tabs File History opened, with the file it followed then: they must not change it.
const useOpenedDiffs = create<{ followed: Record<string, FileHistoryFile> }>(() => ({
  followed: {}
}))

/** Records that File History, following `followed`, opened the editor tab `fileId`. */
export function markFileHistoryOpenedDiff(fileId: string, followed: FileHistoryFile): void {
  const open = new Set(useAppStore.getState().openFiles.map((file) => file.id))
  useOpenedDiffs.setState((state) => ({
    followed: {
      ...Object.fromEntries(Object.entries(state.followed).filter(([id]) => open.has(id))),
      [fileId]: followed
    }
  }))
}

/**
 * The active workspace's front editor file (an edit or single-file diff tab), kept while a
 * terminal or browser is in front. A diff File History opened keeps the file it was following.
 * The host comes from the tab, else from the worktree it belongs to; with neither the file
 * matches repositories on any host.
 */
export function useFileHistoryEditorFile(): FileHistoryFile | null {
  const file = useAppStoreFields(['activeFileId', 'openFiles'], (state) =>
    state.activeFileId ? (openFileById(state.openFiles, state.activeFileId) ?? null) : null
  )
  const followed = useOpenedDiffs((state) => (file ? state.followed[file.id] : undefined))
  const eligible =
    !!file &&
    (file.mode === 'edit' || file.mode === 'diff') &&
    !file.isUntitled &&
    !file.diffSource?.startsWith('combined-')
  const filePath = eligible ? file.filePath : null
  const worktreeHostId = useAppStore((state) =>
    eligible && !hasOpenFileExecutionHostEvidence(file)
      ? getResolvedExecutionHostIdForWorktree(state, file.worktreeId)
      : null
  )
  const executionHostId =
    eligible && hasOpenFileExecutionHostEvidence(file)
      ? getOpenFileExecutionHostId(file)
      : worktreeHostId
  const current = useMemo(
    () => (filePath ? { filePath, executionHostId } : null),
    [filePath, executionHostId]
  )
  return followed ?? current
}
