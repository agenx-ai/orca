import type { editor } from 'monaco-editor'
import { useAppStore } from '@/store/index'
import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { FileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import { isFileSearchResultOwnerCurrent } from '@/lib/files/search/file-search-result-owner'
import {
  getExecutionHostIdForWorktree,
  runtimeEnvironmentIdOrLocalUnlessTwin
} from '@/lib/workspace/ownership/worktree-runtime-owner'
import { isTwinWorkspace } from '@/lib/workspace/ownership/resolve-owner'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { captureEditorFileOperationProvenance } from '@/lib/editor/file-operations/editor-file-operation-provenance'
import { normalizeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { relativePathInsideRoot } from '../../../../../../shared/file-access/cross-platform-path'
import { editorBufferIdentityOf } from '@/store/slices/editor/buffers/editor-buffer-identity'
import { editorBufferIdentityKeyOf } from '@/store/slices/editor/buffers/editor-buffer-identity-cache'
import { editorTabModelUri } from '@/components/editor/save/queue/editor-code-view-tab'
import {
  editorModelDraftHolder,
  isEditorModelDirty
} from '@/components/editor/save/queue/editor-save-disk-precondition'
import {
  captureFileExplorerOperationGuard,
  getFileExplorerOperationOwner,
  type FileExplorerOperationGuard
} from '../navigation/file-explorer-operation-owner'

export type SearchReplaceFile = {
  owner: FileSearchResultOwner
  filePath: string
  relativePath: string
}

/** A replace that must not land: the results or preview no longer describe what is there. */
export class SearchReplaceStaleError extends Error {
  constructor(readonly reason: 'route' | 'changed' | 'became-dirty') {
    super(`Search replace refused: ${reason}`)
    this.name = 'SearchReplaceStaleError'
  }
}

/** The results' workspace still resolves to the root, host and runtime that searched it. */
export function isSearchBatchRouteCurrent(owner: FileSearchResultOwner): boolean {
  const state = useAppStore.getState()
  const { worktreeId } = owner
  if (isTwinWorkspace(state, worktreeId)) {
    return false
  }
  const hostHint =
    worktreeId === state.activeWorktreeId
      ? (state.activeWorkspaceExecutionHostId ?? undefined)
      : undefined
  return isFileSearchResultOwnerCurrent(
    owner,
    worktreeId,
    state.getKnownWorktreeById(worktreeId, hostHint)?.path ?? null,
    runtimeEnvironmentIdOrLocalUnlessTwin(state, worktreeId),
    getExecutionHostIdForWorktree(state, worktreeId)
  )
}

/** Pins the results' route; `assertCurrent` refuses once it changes instead of following a new owner. */
export function captureSearchReplaceGuard(
  owner: FileSearchResultOwner
): FileExplorerOperationGuard {
  if (!isSearchBatchRouteCurrent(owner)) {
    throw new SearchReplaceStaleError('route')
  }
  const guard = captureFileExplorerOperationGuard(
    owner.worktreeId,
    getFileExplorerOperationOwner(owner.worktreeId)
  )
  return {
    route: guard.route,
    assertCurrent: () => {
      if (!isSearchBatchRouteCurrent(owner)) {
        throw new SearchReplaceStaleError('route')
      }
      return guard.assertCurrent()
    }
  }
}

function captureSearchOwnerProvenance(
  state: AppState,
  owner: FileSearchResultOwner
): ReturnType<typeof captureEditorFileOperationProvenance> | null {
  try {
    // Opened tabs key by their captured authority (a paired server's own files are `local`), not by the route's `runtime:` id.
    return captureEditorFileOperationProvenance(
      state,
      owner.worktreeId,
      owner.runtimeEnvironmentId,
      true,
      normalizeExecutionHostId(owner.executionHostId) ?? undefined
    )
  } catch {
    return null
  }
}

function bufferKeyWithProvenance(
  state: AppState,
  file: SearchReplaceFile,
  operationProvenance: ReturnType<typeof captureEditorFileOperationProvenance>
): string | null {
  const probe: OpenFile = {
    id: `search-replace:${file.filePath}`,
    filePath: file.filePath,
    relativePath: file.relativePath,
    worktreeId: file.owner.worktreeId,
    runtimeEnvironmentId: file.owner.runtimeEnvironmentId,
    language: '',
    isDirty: false,
    mode: 'edit',
    operationProvenance
  }
  return editorBufferIdentityOf(probe, state)?.key ?? null
}

/** Buffer identity key of a search result file under its owner's captured authority; null when the owner route cannot be verified. */
export function searchFileBufferKey(state: AppState, file: SearchReplaceFile): string | null {
  const operationProvenance = captureSearchOwnerProvenance(state, file.owner)
  return operationProvenance ? bufferKeyWithProvenance(state, file, operationProvenance) : null
}

/** Buffer identity keys for search result files under one captured owner provenance. */
export function searchResultBufferKeys(
  state: AppState,
  owner: FileSearchResultOwner,
  files: readonly { filePath: string; relativePath: string }[]
): Set<string> {
  const keys = new Set<string>()
  const operationProvenance = captureSearchOwnerProvenance(state, owner)
  if (!operationProvenance) {
    return keys
  }
  for (const file of files) {
    const key = bufferKeyWithProvenance(
      state,
      { owner, filePath: file.filePath, relativePath: file.relativePath },
      operationProvenance
    )
    if (key) {
      keys.add(key)
    }
  }
  return keys
}

export type SearchOwnedTab = {
  relativePath: string
  bufferKey: string
}

/** Resolves an open edit tab inside `owner.rootPath` whose host and buffer identity match `owner`. */
export function resolveSearchOwnedTab(
  state: AppState,
  owner: FileSearchResultOwner,
  tab: OpenFile
): SearchOwnedTab | null {
  if (!owner.rootPath || tab.mode !== 'edit' || tab.gitRevision) {
    return null
  }
  const bufferKey = editorBufferIdentityKeyOf(tab, state)
  if (!bufferKey) {
    return null
  }
  const relativePath = relativePathInsideRoot(owner.rootPath, tab.filePath)
  if (!relativePath) {
    return null
  }
  if (searchFileBufferKey(state, { owner, filePath: tab.filePath, relativePath }) !== bufferKey) {
    return null
  }
  return { relativePath, bufferKey }
}

/** Edit tabs showing this file in any workspace: same host, path key and buffer identity. */
export function searchFileEditTabs(state: AppState, file: SearchReplaceFile): OpenFile[] {
  const key = searchFileBufferKey(state, file)
  if (!key) {
    return []
  }
  return state.openFiles.filter(
    (tab) => tab.mode === 'edit' && editorBufferIdentityKeyOf(tab, state) === key
  )
}

/** The unsaved text of an open file: its mounted model, else a draft, else a retained detached model. */
export type SearchDirtyBuffer =
  | { kind: 'model'; content: string; model: editor.ITextModel; tab: OpenFile }
  | { kind: 'draft'; content: string; holderId: string }

/** Null when no open tab of the file has unsaved changes. */
export function dirtySearchBuffer(file: SearchReplaceFile): SearchDirtyBuffer | null {
  const state = useAppStore.getState()
  const dirtyTab = searchFileEditTabs(state, file).find((tab) => isEditorModelDirty(state, tab))
  if (!dirtyTab) {
    return null
  }
  const registry = editorModelRegistry.get()
  const model = registry
    ? registry.editor.getModel(registry.Uri.parse(editorTabModelUri(state, dirtyTab, registry.Uri)))
    : undefined
  const liveModel = model && !model.isDisposed() ? model : null
  // Match currentUnsavedText: a retained detached model can be older than a newer or restored draft.
  if (liveModel?.isAttachedToEditor()) {
    return { kind: 'model', content: liveModel.getValue(), model: liveModel, tab: dirtyTab }
  }
  const holder = editorModelDraftHolder(state, dirtyTab)
  const draft = holder ? state.editorDrafts[holder.id] : undefined
  if (holder && draft !== undefined) {
    return { kind: 'draft', content: draft, holderId: holder.id }
  }
  if (liveModel) {
    return { kind: 'model', content: liveModel.getValue(), model: liveModel, tab: dirtyTab }
  }
  // Unsaved but with no text to edit: writing the disk would bypass those edits.
  throw new SearchReplaceStaleError('became-dirty')
}
