import { useEffect, useState } from 'react'
import { useAppStore } from '@/store/index'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import {
  isMissingRuntimePathError,
  statRuntimePath
} from '@/runtime/files/metadata/runtime-file-metadata-client'
import {
  ORCA_WORKTREE_FILE_CHANGE_EVENT,
  type WorktreeFileChangeEventDetail
} from '@/runtime/files/watching/worktree-file-change-event'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  isPathInsideOrEqual,
  normalizeRuntimePathForComparison
} from '../../../../../shared/file-access/cross-platform-path'
import { isLinkedWorktreeGitSelector } from '../../../../../shared/git/worktrees/git-linked-worktree-selector'

const getAppStoreState = () => useAppStore.getState()

/** Whether a worktree watch batch could have created, deleted, renamed, or replaced `file.filePath`. */
export function shouldRecheckDiffWorktreeFileExists(
  file: Pick<OpenFile, 'filePath' | 'runtimeEnvironmentId'>,
  detail: WorktreeFileChangeEventDetail
): boolean {
  const fileOwner = file.runtimeEnvironmentId?.trim() || null
  const eventOwner = detail.runtimeEnvironmentId?.trim() || null
  if (fileOwner !== eventOwner) {
    return false
  }
  if (detail.payload.resync === true) {
    return isPathInsideOrEqual(detail.payload.worktreePath, file.filePath)
  }
  const targetPath = normalizeRuntimePathForComparison(file.filePath)
  for (const event of detail.payload.events) {
    if (event.kind === 'overflow') {
      if (isPathInsideOrEqual(detail.payload.worktreePath, file.filePath)) {
        return true
      }
      continue
    }
    if (event.kind === 'update') {
      // Local watchers can coalesce a delete+recreate on the same path into a single `update`.
      if (normalizeRuntimePathForComparison(event.absolutePath) === targetPath) {
        return true
      }
      continue
    }
    if (event.kind !== 'create' && event.kind !== 'delete' && event.kind !== 'rename') {
      continue
    }
    if (isPathInsideOrEqual(event.absolutePath, file.filePath)) {
      return true
    }
    if (
      event.oldAbsolutePath !== undefined &&
      isPathInsideOrEqual(event.oldAbsolutePath, file.filePath)
    ) {
      return true
    }
  }
  return false
}

/**
 * Whether the working-tree regular file behind a commit or ref ↔ working tree diff exists, so Open
 * File disables itself when the path is missing or is now a directory (e.g. a submodule gitlink).
 * Null while unknown or unverifiable.
 */
export function useDiffWorktreeFileExists(file: OpenFile | null): boolean | null {
  const isTrackedDiff =
    file !== null &&
    file.mode === 'diff' &&
    (file.diffSource === 'commit' || file.diffSource === 'ref-worktree') &&
    !isLinkedWorktreeGitSelector(file.worktreeId)
  const fileId = isTrackedDiff ? file.id : null
  const filePath = isTrackedDiff ? file.filePath : null
  const runtimeEnvironmentId = isTrackedDiff ? file.runtimeEnvironmentId : undefined
  // Reopening a diff tab bumps its reload nonce, which also refreshes this check.
  const checkKey = fileId ? `${fileId}\0${file?.diffContentReloadNonce ?? 0}` : null
  const [watchRevision, setWatchRevision] = useState(0)
  const [result, setResult] = useState<{ key: string; exists: boolean | null } | null>(null)

  useEffect(() => {
    if (!filePath) {
      return
    }
    const handleFsChanged = (
      event: WindowEventMap[typeof ORCA_WORKTREE_FILE_CHANGE_EVENT]
    ): void => {
      if (shouldRecheckDiffWorktreeFileExists({ filePath, runtimeEnvironmentId }, event.detail)) {
        setWatchRevision((count) => count + 1)
      }
    }
    window.addEventListener(ORCA_WORKTREE_FILE_CHANGE_EVENT, handleFsChanged)
    return () => {
      window.removeEventListener(ORCA_WORKTREE_FILE_CHANGE_EVENT, handleFsChanged)
    }
  }, [filePath, runtimeEnvironmentId])

  useEffect(() => {
    const live = fileId ? getAppStoreState().openFiles.find((f) => f.id === fileId) : null
    if (!checkKey || !live) {
      return
    }
    let cancelled = false
    const worktreePath = live.filePath.slice(0, live.filePath.length - live.relativePath.length - 1)
    void (async () => {
      let exists: boolean | null = null
      try {
        const context = getEditorFileReadContext(getAppStoreState(), live, worktreePath)
        const stat = await statRuntimePath(context, live.filePath)
        exists = !stat.isDirectory
      } catch (error) {
        exists = isMissingRuntimePathError(error) ? false : null
      }
      if (!cancelled) {
        setResult({ key: checkKey, exists })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [checkKey, fileId, watchRevision])

  return result && result.key === checkKey ? result.exists : null
}
