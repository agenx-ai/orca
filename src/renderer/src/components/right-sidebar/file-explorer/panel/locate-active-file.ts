import { getRelativePathInsideRoot } from '@/lib/path'
import type { OpenFile } from '@/store/slices/editor/types/open-file'

export type ResolveLocatableActiveFileInput = {
  activeFileId: string | null
  activeWorktreeId: string | null
  worktreePath: string | null
  openFiles: readonly OpenFile[]
}

/** The active editor tab when it is a concrete file inside the active worktree's explorer. */
export function resolveLocatableActiveFile({
  activeFileId,
  activeWorktreeId,
  worktreePath,
  openFiles
}: ResolveLocatableActiveFileInput): OpenFile | null {
  if (!activeFileId || !activeWorktreeId || !worktreePath) {
    return null
  }
  const activeFile = openFiles.find((file) => file.id === activeFileId)
  if (
    !activeFile ||
    activeFile.worktreeId !== activeWorktreeId ||
    (activeFile.mode !== 'edit' && activeFile.mode !== 'markdown-preview') ||
    activeFile.isUntitled ||
    activeFile.gitRevision
  ) {
    return null
  }
  return getRelativePathInsideRoot(activeFile.filePath, worktreePath) === null ? null : activeFile
}
