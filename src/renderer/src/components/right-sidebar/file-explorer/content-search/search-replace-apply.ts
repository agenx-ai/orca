import type { editor } from 'monaco-editor'
import { useAppStore } from '@/store/index'
import type { SearchMatch } from '../../../../../../shared/file-search/code-search-types'
import { reloadEditorFileThroughWatcherPath } from '@/components/editor/external-changes/reload-from-disk/editor-reload-tab-state'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { writeRuntimeFile } from '@/runtime/files/mutations/runtime-file-mutation-client'
import { getDiskBaselineSignature } from '../../../../../../shared/file-write/disk-baseline-signature'
import type { FileExplorerOperationGuard } from '../navigation/file-explorer-operation-owner'
import {
  planSearchReplaceEdits,
  textLineEnding,
  type SearchReplaceEdit,
  type SearchReplaceEditPlan
} from './search-replace-edits'
import type { TextReplaceOptions, TextSearchOptions } from './search-replace-text'
import {
  captureSearchReplaceGuard,
  dirtySearchBuffer,
  searchFileEditTabs,
  SearchReplaceStaleError,
  type SearchReplaceFile
} from './search-replace-target'

/** What a plan was computed from; applying requires it unchanged. */
type SearchReplaceSource =
  | { kind: 'model'; model: editor.ITextModel; versionId: number; tabId: string }
  | { kind: 'draft'; holderId: string }
  | { kind: 'disk'; signature: string }

/** The exact edits a preview shows and a confirm applies. */
export type SearchReplacePlan = SearchReplaceEditPlan & {
  file: SearchReplaceFile
  original: string
  source: SearchReplaceSource
  guard: FileExplorerOperationGuard
}

/** Null for a binary file, which has no text to replace. */
export async function planSearchReplace(
  file: SearchReplaceFile,
  matches: readonly SearchMatch[],
  options: TextSearchOptions,
  replace: TextReplaceOptions
): Promise<SearchReplacePlan | null> {
  const guard = captureSearchReplaceGuard(file.owner)
  const buffer = dirtySearchBuffer(file)
  if (buffer) {
    const modelEol = buffer.kind === 'model' ? buffer.model.getEOL() : null
    const eol = modelEol === null ? undefined : modelEol === '\r\n' ? '\r\n' : '\n'
    return {
      ...planSearchReplaceEdits(buffer.content, matches, options, replace, eol),
      file,
      original: buffer.content,
      guard,
      source:
        buffer.kind === 'model'
          ? {
              kind: 'model',
              model: buffer.model,
              versionId: buffer.model.getVersionId(),
              tabId: buffer.tab.id
            }
          : { kind: 'draft', holderId: buffer.holderId }
    }
  }
  const read = await readRuntimeFileContent({
    target: guard.route.target,
    filePath: file.filePath,
    relativePath: file.relativePath,
    worktreeId: file.owner.worktreeId,
    connectionId: guard.route.connectionId
  })
  if (read.isBinary) {
    return null
  }
  return {
    ...planSearchReplaceEdits(
      read.content,
      matches,
      options,
      replace,
      textLineEnding(read.content)
    ),
    file,
    original: read.content,
    guard,
    source: { kind: 'disk', signature: getDiskBaselineSignature(read.content) }
  }
}

function applyToModel(model: editor.ITextModel, edits: readonly SearchReplaceEdit[]): void {
  const range = (edit: SearchReplaceEdit) => {
    const start = model.getPositionAt(edit.offset)
    const end = model.getPositionAt(edit.offset + edit.length)
    return {
      startLineNumber: start.lineNumber,
      startColumn: start.column,
      endLineNumber: end.lineNumber,
      endColumn: end.column
    }
  }
  // Its own undo step, apart from the user's typing before and after.
  model.pushStackElement()
  model.pushEditOperations(
    [],
    edits.map((edit) => ({ range: range(edit), text: edit.text })),
    () => null
  )
  model.pushStackElement()
}

/**
 * Applies a plan only if its source is unchanged since planning; throws SearchReplaceStaleError otherwise.
 * Unsaved buffers are edited but not saved: the user saves them (a spec choice; VS Code saves).
 */
export async function applySearchReplacePlan(plan: SearchReplacePlan): Promise<void> {
  if (plan.edits.length === 0) {
    return
  }
  const { file, source, guard } = plan
  guard.assertCurrent()
  const buffer = dirtySearchBuffer(file)
  if (source.kind === 'model') {
    if (
      buffer?.kind !== 'model' ||
      buffer.model !== source.model ||
      source.model.getVersionId() !== source.versionId
    ) {
      throw new SearchReplaceStaleError('changed')
    }
    applyToModel(source.model, plan.edits)
    // A hidden tab's draft would otherwise restore the old text over the model when shown, and save it.
    if (!source.model.isAttachedToEditor()) {
      useAppStore.getState().setEditorDraft(source.tabId, source.model.getValue())
    }
    return
  }
  if (source.kind === 'draft') {
    if (
      buffer?.kind !== 'draft' ||
      buffer.holderId !== source.holderId ||
      buffer.content !== plan.original
    ) {
      throw new SearchReplaceStaleError('changed')
    }
    useAppStore.getState().setEditorDraft(source.holderId, plan.content)
    return
  }
  if (buffer) {
    throw new SearchReplaceStaleError('became-dirty')
  }
  const result = await writeRuntimeFile(
    { ...guard.route, worktreeId: file.owner.worktreeId, worktreePath: file.owner.rootPath },
    file.filePath,
    plan.content,
    undefined,
    { expectedSignature: source.signature, requireLosslessUtf8: true },
    () => {
      guard.assertCurrent()
      if (dirtySearchBuffer(file)) {
        throw new SearchReplaceStaleError('became-dirty')
      }
    }
  )
  if (!result.ok) {
    throw new SearchReplaceStaleError('changed')
  }
  // Clean tabs of this file show the new disk text, as after an external write.
  const openTab = searchFileEditTabs(useAppStore.getState(), file)[0]
  if (openTab) {
    reloadEditorFileThroughWatcherPath(openTab)
  }
}
