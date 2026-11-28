import { editorPlacementIntent } from '../tabs/editor-placement-intent'
import {
  buildEditorActiveResult,
  resolveEditorOpenTargetGroupId
} from '../tabs/editor-open-target-group'
import type { EditorGet, EditorSet } from '../types/editor-set-get'
import type { EditorSlice } from '../types/editor-slice'
import { joinPath } from '@/lib/path'
import type { OpenFile } from '../types/open-file'
import { withDiffContentReloadRequest } from '../file-ids/editor-file-ids'
import { editorOpenOwner, qualifyEditorContentId } from './editor-open-owner'
import { resolveEditorPreviewIntent } from '../tabs/editor-preview-tab-setting'
import {
  getReplaceablePreviewFileId,
  openWorkspaceEditorItem,
  removeEditorStateForReplacedPreview
} from '../tabs/workspace-editor-item'

/** A single-file tab's id: its listed commit, working-tree path and content host. */
export function refWorkingTreeFileDiffId(
  worktreeId: string,
  commitOid: string,
  relativePath: string,
  runtimeEnvironmentId?: string | null,
  executionHostId?: string
): string {
  return qualifyEditorContentId(
    `${worktreeId}::diff::ref-worktree::${commitOid}::${relativePath}`,
    runtimeEnvironmentId,
    executionHostId
  )
}

export function createOpenRefWorkingTreeDiff(
  set: EditorSet,
  get: EditorGet
): Pick<EditorSlice, 'openRefWorkingTreeAllDiffs' | 'openRefWorkingTreeFileDiff'> {
  return {
    openRefWorkingTreeAllDiffs: (worktreeId, worktreePath, compare, entries, options) => {
      const contentOwner = editorOpenOwner(get(), worktreeId, options)
      const id = qualifyEditorContentId(
        `${worktreeId}::all-diffs::ref-worktree::${compare.ref}`,
        contentOwner.runtimeEnvironmentId,
        contentOwner.operationProvenance?.generation.route.executionHostId ?? undefined
      )
      const label = `${compare.label} ↔ Working Tree`
      const refWorktreeCompare = { ...compare }
      const placementId = options?.placementWorkspaceId ?? worktreeId
      const intent = editorPlacementIntent(get, placementId)
      const groupId = resolveEditorOpenTargetGroupId(get(), placementId, options?.targetGroupId)
      set((s) => {
        intent.register(id)
        const existing = s.openFiles.find((f) => f.id === id)
        if (existing) {
          return {
            openFiles: s.openFiles.map((f) =>
              f.id === id
                ? {
                    ...f,
                    relativePath: label,
                    refWorktreeCompare,
                    refWorktreeEntriesSnapshot: entries,
                    conflict: undefined,
                    skippedConflicts: undefined,
                    conflictReview: undefined,
                    ...contentOwner
                  }
                : f
            ),
            ...buildEditorActiveResult(s, placementId, id)
          }
        }
        const newFile: OpenFile = {
          id,
          filePath: worktreePath,
          relativePath: label,
          worktreeId,
          language: 'plaintext',
          isDirty: false,
          mode: 'diff',
          diffSource: 'combined-ref-worktree',
          refWorktreeCompare,
          refWorktreeEntriesSnapshot: entries,
          conflict: undefined,
          skippedConflicts: undefined,
          conflictReview: undefined,
          ...contentOwner
        }
        return {
          openFiles: [...s.openFiles, newFile],
          ...buildEditorActiveResult(s, placementId, id)
        }
      })
      intent.finish(() =>
        openWorkspaceEditorItem(get(), id, placementId, label, 'diff', false, groupId)
      )
    },

    openRefWorkingTreeFileDiff: (worktreeId, worktreePath, entry, compare, language, options) => {
      const contentOwner = editorOpenOwner(get(), worktreeId, options)
      const id = refWorkingTreeFileDiffId(
        worktreeId,
        compare.commitOid,
        entry.path,
        contentOwner.runtimeEnvironmentId,
        contentOwner.operationProvenance?.generation.route.executionHostId ?? undefined
      )
      const refWorktreeCompare = { ...compare }
      const placementId = options?.placementWorkspaceId ?? worktreeId
      const intent = editorPlacementIntent(get, placementId)
      const isPreview = resolveEditorPreviewIntent(get(), options?.preview)
      let editorItemTargetGroupId = options?.targetGroupId
      set((s) => {
        intent.register(id)
        const targetGroupId =
          resolveEditorOpenTargetGroupId(s, placementId, options?.targetGroupId) ?? undefined
        editorItemTargetGroupId = targetGroupId

        const existing = s.openFiles.find((f) => f.id === id)
        if (existing) {
          const reopenedDiff = withDiffContentReloadRequest({
            ...existing,
            mode: 'diff' as const,
            diffSource: 'ref-worktree' as const,
            refWorktreeCompare,
            branchOldPath: entry.oldPath,
            conflict: undefined,
            skippedConflicts: undefined,
            conflictReview: undefined,
            isPreview: isPreview ? existing.isPreview : false,
            ...contentOwner
          })
          return {
            openFiles: s.openFiles.map((f) => (f.id === id ? reopenedDiff : f)),
            ...buildEditorActiveResult(s, placementId, id)
          }
        }
        const newFile: OpenFile = {
          id,
          filePath: joinPath(worktreePath, entry.path),
          relativePath: entry.path,
          worktreeId,
          language,
          isDirty: false,
          mode: 'diff',
          diffSource: 'ref-worktree',
          refWorktreeCompare,
          branchOldPath: entry.oldPath,
          conflict: undefined,
          skippedConflicts: undefined,
          conflictReview: undefined,
          isPreview: isPreview || undefined,
          ...contentOwner
        }
        if (isPreview) {
          const replaceablePreviewId = getReplaceablePreviewFileId(s, placementId, targetGroupId)
          const replaceablePreviewIndex = s.openFiles.findIndex(
            (file) => file.id === replaceablePreviewId
          )
          if (replaceablePreviewIndex !== -1) {
            return {
              openFiles: s.openFiles.map((file, index) =>
                index === replaceablePreviewIndex ? newFile : file
              ),
              ...removeEditorStateForReplacedPreview(s, s.openFiles[replaceablePreviewIndex], id),
              ...buildEditorActiveResult(s, placementId, id)
            }
          }
        }
        return {
          openFiles: [...s.openFiles, newFile],
          ...buildEditorActiveResult(s, placementId, id)
        }
      })
      intent.finish(() =>
        openWorkspaceEditorItem(
          get(),
          id,
          placementId,
          entry.path,
          'diff',
          isPreview,
          editorItemTargetGroupId
        )
      )
    }
  }
}
