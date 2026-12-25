import {
  editorBufferIdentityOf,
  editorSaveResourceKey
} from '@/store/slices/editor/buffers/editor-buffer-identity'
import { getConnectionIdForFile } from '@/lib/workspace/ownership/connection-context'
import { sameEditorSaveResource } from './editor-save-writer-view'
import type { AppStoreApi } from './editor-save-queue-contract'
import { writeEditorBuffer } from '@/store/slices/editor/buffers/editor-buffer-record'
import {
  editorBufferIdOfView,
  editorBufferSiblingViewIds
} from '@/store/slices/editor/buffers/editor-buffer-views'
import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { getWrittenContentDiskSignature } from '../../../../../../shared/file-write/disk-baseline-signature'
import type { FileWriteDiskConflict } from '../../../../../../shared/file-write/file-write-disk-precondition'
import { notifyEditorFileCacheStale } from '../../autosave/editor-autosave'
import { hasPendingEditorBufferChange } from '../flush/editor-pending-flush'
import { markFileChangedOnDisk } from '../../external-changes/editor-changed-on-disk-mark'
import { trackExternalChangeConflictAction } from '../../external-changes/editor-external-change-telemetry'
import {
  pauseAutosaveForNonUtf8File,
  resumeAutosaveForNonUtf8File
} from '../../autosave/editor-non-utf8-autosave-pause'
import {
  editorModelSiblingTabs,
  noteEditorBaselineWrite,
  waitForEditorBaselineRestamp
} from './editor-save-disk-precondition'
import { noteEditorConflictReport } from '../../external-changes/editor-conflict-report-count'

type BaselineReturn = { viewIds: ReadonlySet<string>; texts: Map<string, string> }
const activeBaselineReturns = new Set<BaselineReturn>()

export function captureEditorBaselineReturn(viewIds: readonly string[]): {
  textFor: (viewId: string) => string | undefined
  release: () => void
} {
  const capture = { viewIds: new Set(viewIds), texts: new Map<string, string>() }
  activeBaselineReturns.add(capture)
  return {
    textFor: (viewId) => capture.texts.get(viewId),
    release: () => {
      activeBaselineReturns.delete(capture)
    }
  }
}

/** Undo to the old disk text clears the draft, but that text may diverge once a write lands. */
export function clearEditorDraftForBaselineReturn(
  state: AppState,
  fileId: string,
  content: string
): void {
  if (activeBaselineReturns.size > 0) {
    const siblings = editorBufferSiblingViewIds(state, fileId)
    for (const capture of activeBaselineReturns) {
      if (siblings.some((id) => capture.viewIds.has(id))) {
        for (const id of siblings) {
          capture.texts.set(id, content)
        }
      }
    }
  }
  state.clearEditorDraft(fileId)
}

export function setModelExternalMutation(
  state: AppState,
  fileId: string,
  mutation: NonNullable<OpenFile['externalMutation']> | null
): void {
  if (mutation !== null) {
    noteEditorConflictReport(state.openFiles.find((tab) => tab.id === fileId)?.filePath)
  }
  state.setExternalMutation(fileId, mutation)
}

/** The banner, deleted tombstone or non-UTF-8 notice explains a refused save and pauses autosave. */
export function markEditorSaveRefusal(
  state: AppState,
  file: OpenFile,
  diskConflict: FileWriteDiskConflict
): void {
  if (diskConflict === 'not-utf8') {
    pauseAutosaveForNonUtf8File(file, state)
    return
  }
  setModelExternalMutation(state, file.id, diskConflict === 'missing' ? 'deleted' : 'changed')
}

/** A Keep in any tab of this text restamps the baseline the save uses, so wait for all of them. */
export function waitForModelBaselineRestamps(state: AppState, file: OpenFile): Promise<unknown> {
  const tab = state.openFiles.find((openFile) => openFile.id === file.id)
  const tabs = tab ? editorModelSiblingTabs(state, tab) : [file]
  return Promise.all(tabs.map((sibling) => waitForEditorBaselineRestamp(sibling.id)))
}

function sameSettleSaveResource(state: AppState, source: OpenFile, candidate: OpenFile): boolean {
  return (
    sameEditorSaveResource(state, source, candidate) &&
    (source.mode !== 'diff' || source.diffSource === candidate.diffSource)
  )
}

function isWorkingTreePeerTab(file: OpenFile): boolean {
  if (file.gitRevision) {
    return false
  }
  return (
    file.mode === 'edit' ||
    file.mode === 'markdown-preview' ||
    (file.mode === 'diff' && (file.diffSource === 'unstaged' || file.diffSource === 'ref-worktree'))
  )
}

function sameWorkingTreePeerFile(state: AppState, source: OpenFile, candidate: OpenFile): boolean {
  if (
    !isWorkingTreePeerTab(source) ||
    !isWorkingTreePeerTab(candidate) ||
    (source.mirroredFromRuntimeSession === true) !== (candidate.mirroredFromRuntimeSession === true)
  ) {
    return false
  }
  const sourceIdentity = editorBufferIdentityOf({ ...source, mode: 'edit' }, state)
  if (!sourceIdentity) {
    return false
  }
  const candidateIdentity = editorBufferIdentityOf({ ...candidate, mode: 'edit' }, state)
  return candidateIdentity !== null && candidateIdentity.key === sourceIdentity.key
}

/** Publish baseline, dirty state and drafts together; a completed write never changes another host's record. */
export function settleEditorRecordAfterWrite(
  store: AppStoreApi,
  viewIds: readonly string[],
  source: OpenFile,
  content: string,
  discarded: boolean,
  textForBaselineReturn?: (viewId: string) => string | undefined
): string[] {
  const resourceKey = editorSaveResourceKey(source, store.getState())
  const signature = getWrittenContentDiskSignature(content)
  const moved: OpenFile[] = []
  const refreshedPeers: OpenFile[] = []
  const conflictedPeers: OpenFile[] = []
  store.setState((state) => {
    moved.length = 0
    refreshedPeers.length = 0
    conflictedPeers.length = 0
    let next = state
    const writerStillOpen = state.openFiles.some(
      (file) => viewIds.includes(file.id) && sameSettleSaveResource(state, source, file)
    )
    const seen = new Set<string>()
    for (const file of state.openFiles) {
      const recordId = editorBufferIdOfView(state, file.id)
      if (seen.has(recordId)) {
        continue
      }
      if (!sameSettleSaveResource(state, source, file)) {
        if (!sameWorkingTreePeerFile(state, source, file)) {
          continue
        }
        seen.add(recordId)
        const siblings = editorModelSiblingTabs(state, file)
        const peerDirty =
          siblings.some((peer) => peer.isDirty) || hasPendingEditorBufferChange(state, file.id)
        if (peerDirty) {
          // Keep the dirty peer's original disk baseline so its conflict banner and guarded save stay accurate.
          if (file.lastKnownDiskSignature !== signature) {
            conflictedPeers.push(file)
          }
          continue
        }
        for (const peer of siblings) {
          refreshedPeers.push(peer)
        }
        next = {
          ...next,
          ...writeEditorBuffer(next, file.id, {
            lastKnownDiskSignature: signature,
            externalMutation:
              !discarded && file.externalMutation === 'changed' ? undefined : file.externalMutation
          })
        }
        continue
      }
      seen.add(recordId)
      const siblings = editorModelSiblingTabs(state, file)
      const original = siblings.some((peer) => viewIds.includes(peer.id))
      const currentDraft = state.editorDrafts[file.id]
      const baselineReturn =
        original && currentDraft === undefined ? textForBaselineReturn?.(file.id) : undefined
      const draft = currentDraft ?? baselineReturn
      const isDirty = discarded
        ? file.isDirty
        : (draft === undefined ? !original && file.isDirty : draft !== content) ||
          hasPendingEditorBufferChange(state, file.id)
      // A live divergent record must not adopt another record's write as its autosave baseline.
      if (!original && isDirty && writerStillOpen) {
        continue
      }
      const editorDrafts = { ...next.editorDrafts }
      for (const peer of siblings) {
        moved.push(peer)
        if (!discarded) {
          if (!isDirty) {
            delete editorDrafts[peer.id]
          } else if (baselineReturn !== undefined && draft !== undefined) {
            editorDrafts[peer.id] = draft
          }
        }
      }
      next = {
        ...next,
        ...writeEditorBuffer(next, file.id, {
          isDirty,
          lastKnownDiskSignature: signature,
          externalMutation:
            !discarded && file.externalMutation === 'changed' ? undefined : file.externalMutation
        }),
        editorDrafts
      }
    }
    const editorBufferKept = { ...next.editorBufferKept }
    for (const [key, kept] of Object.entries(editorBufferKept)) {
      const keptKey =
        kept.resourceKey ??
        JSON.stringify([source.mode, source.mirroredFromRuntimeSession === true, key])
      if (
        !resourceKey ||
        keptKey !== resourceKey ||
        !kept.viewIds.some((id) => viewIds.includes(id))
      ) {
        continue
      }
      if (!discarded && kept.draft === content) {
        delete editorBufferKept[key]
      } else {
        editorBufferKept[key] = {
          ...kept,
          record: { ...kept.record, lastKnownDiskSignature: signature }
        }
      }
    }
    return { ...next, editorBufferKept }
  })
  const currentView = (file: OpenFile): OpenFile | undefined =>
    store
      .getState()
      .openFiles.find(
        (view) => view.id === file.id && sameSettleSaveResource(store.getState(), source, view)
      )
  for (const previous of moved) {
    const file = currentView(previous)
    if (!file) {
      continue
    }
    noteEditorBaselineWrite(file.id)
    resumeAutosaveForNonUtf8File(file, store.getState())
    if (file.externalMutation === 'changed' && !discarded) {
      trackExternalChangeConflictAction(file, 'save_overwrite')
    }
    if (
      file.id !== source.id &&
      !store.getState().openFiles.find((peer) => peer.id === file.id)?.isDirty
    ) {
      // Only the views this save captured can use its text while their disk read refreshes.
      const savedContent = !discarded && viewIds.includes(file.id) ? content : undefined
      notifyEditorFileCacheStale(file.id, savedContent)
    }
  }
  const settledViewIds = moved.filter(currentView).map((file) => file.id)
  const settledViewIdSet = new Set(settledViewIds)
  for (const previous of refreshedPeers) {
    const state = store.getState()
    const peer = state.openFiles.find(
      (view) => view.id === previous.id && sameWorkingTreePeerFile(state, source, view)
    )
    if (!peer || peer.isDirty) {
      continue
    }
    noteEditorBaselineWrite(peer.id)
    resumeAutosaveForNonUtf8File(peer, state)
    // ORCA_EDITOR_FILE_SAVED_EVENT updates bound markdown-preview tabs directly; avoid a redundant disk read.
    const updatedBySavedEvent =
      peer.mode === 'markdown-preview' &&
      peer.markdownPreviewSourceFileId !== undefined &&
      settledViewIdSet.has(peer.markdownPreviewSourceFileId)
    if (!updatedBySavedEvent) {
      notifyEditorFileCacheStale(peer.id)
    }
  }
  for (const previous of conflictedPeers) {
    const state = store.getState()
    const peer = state.openFiles.find(
      (view) => view.id === previous.id && sameWorkingTreePeerFile(state, source, view)
    )
    if (!peer) {
      continue
    }
    markFileChangedOnDisk(state, peer, {
      connectionId: getConnectionIdForFile(peer.worktreeId, peer.filePath) ?? undefined,
      origin: 'live'
    })
  }
  return settledViewIds
}
