import { editorPlacementIntent } from '../tabs/editor-placement-intent'
import {
  buildEditorActiveResult,
  resolveEditorOpenTargetGroupId
} from '../tabs/editor-open-target-group'
import type { EditorGet, EditorSet } from '../types/editor-set-get'
import type { EditorSlice } from '../types/editor-slice'
import type { OpenFile } from '../types/open-file'
import { editorOpenOwner, qualifyEditorContentId } from './editor-open-owner'
import { openWorkspaceEditorItem } from '../tabs/workspace-editor-item'

export function createOpenFileRevision(
  set: EditorSet,
  get: EditorGet
): Pick<EditorSlice, 'openFileRevision'> {
  return {
    openFileRevision: (worktreeId, filePath, relativePath, revision, language, options) => {
      const contentOwner = editorOpenOwner(get(), worktreeId, options)
      // The revision is the identity, so it never reuses the working file's tab or buffer; the
      // checkout keeps two nested repos of one folder apart.
      const id = qualifyEditorContentId(
        `${worktreeId}::revision::${revision.git.worktreePath}::${revision.oid}::${revision.path}`,
        contentOwner.runtimeEnvironmentId,
        contentOwner.operationProvenance?.generation.route.executionHostId ?? undefined
      )
      const placementId = options?.placementWorkspaceId ?? worktreeId
      const intent = editorPlacementIntent(get, placementId)
      let editorItemTargetGroupId = options?.targetGroupId
      set((s) => {
        intent.register(id)
        editorItemTargetGroupId =
          resolveEditorOpenTargetGroupId(s, placementId, options?.targetGroupId) ?? undefined
        const active = buildEditorActiveResult(s, placementId, id)
        if (s.openFiles.some((file) => file.id === id)) {
          return active
        }
        const newFile: OpenFile = {
          id,
          filePath,
          relativePath,
          worktreeId,
          language,
          isDirty: false,
          mode: 'edit',
          readOnly: true,
          gitRevision: revision,
          ...contentOwner
        }
        return { openFiles: [...s.openFiles, newFile], ...active }
      })
      const viewStateId = intent.finish(() =>
        openWorkspaceEditorItem(
          get(),
          id,
          placementId,
          relativePath,
          'editor',
          false,
          editorItemTargetGroupId
        )
      )
      return viewStateId ? { fileId: id, viewStateId } : null
    }
  }
}
