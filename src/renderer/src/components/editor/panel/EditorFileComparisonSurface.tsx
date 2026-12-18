import { useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { FileComparison, FileComparisonSide } from '@/store/slices/editor/types/open-file'
import { editorBufferIdOfView } from '@/store/slices/editor/buffers/editor-buffer-views'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { getDiskBaselineSignature } from '../../../../../shared/file-write/disk-baseline-signature'
import { readComparisonSide } from '../loading/read-file-comparison-side'
import { retainedComparisonReads } from '../loading/retained-comparison-reads'
import { useTranslate } from '@/i18n/use-translate'
import { DiffViewer } from '../editor-lazy-views'
import { getFileComparisonPaneModelKey } from '../diff/monaco-view/diff-monaco-model-disposal'
import { ExternalFileChangeBanner } from '../external-changes/ExternalFileChangeBanner'
import { stampCleanTabDiskBaseline } from '../external-changes/editor-clean-tab-disk-baseline'
import { clearEditorDraftForBaselineReturn } from '../save/queue/editor-save-rebaseline'
import { isEditorModelDirty } from '../save/queue/editor-save-disk-precondition'
import {
  attemptEditorFileSave,
  confirmEditorUtf8Conversion
} from '../save/commands/editor-file-save-attempt'
import {
  getOpenFilesForExternalFileChange,
  notifyEditorFileCacheStale,
  ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT,
  type EditorPathMutationTarget,
  ORCA_EDITOR_FILE_CACHE_STALE_EVENT,
  ORCA_EDITOR_FILE_SAVED_EVENT,
  type EditorFileSavedDetail
} from '../autosave/editor-autosave'
import { EditorFileLoadErrorView } from '../loading/EditorFileLoadErrorView'
import type { FileContent } from '../loading/editor-panel-content-types'
import { EditorCommandOwnerContext } from '../commands/editor-command-owner-context'

function useComparisonSide(
  side: FileComparisonSide,
  comparisonId: string,
  modelKey: string,
  name: keyof FileComparison,
  isVisible: boolean
) {
  const file = useAppStoreKey('openFiles', (openFiles) =>
    openFiles.find(
      (view) =>
        view.comparisonView?.comparisonId === comparisonId && view.comparisonView.side === name
    )
  )
  const id = file?.id
  const filePath = file?.filePath
  const sourceLost = file?.comparisonView?.sourceLost === true
  const recordId = useAppStore((state) => id && editorBufferIdOfView(state, id))
  const draft = useAppStoreKey('editorDrafts', (editorDrafts) =>
    id === undefined ? undefined : editorDrafts[id]
  )
  const confirm = useContext(ConfirmationDialogContext)
  const [attempt, setAttempt] = useState(0)
  const request = useMemo(() => ({ side, id, filePath, recordId }), [side, id, filePath, recordId])
  const [read, setRead] = useState(() =>
    sourceLost ? retainedComparisonReads.get(side) : undefined
  )
  const commitRead = useCallback(
    (content: FileContent) => {
      const next = {
        request,
        attempt,
        content,
        signature: getDiskBaselineSignature(content.content)
      }
      if (!content.loadError) {
        retainedComparisonReads.set(request.side, next)
      }
      setRead(next)
    },
    [request, attempt]
  )
  // A lost side was detached from its old record; keep its cached text, not the replacement path.
  const matchingRead =
    read &&
    (read.request === request ||
      (sourceLost && read.request.id === id && read.request.filePath === filePath))
      ? read
      : undefined
  const diskContent =
    sourceLost && file?.comparisonLostText !== undefined
      ? { content: file.comparisonLostText, isBinary: false }
      : (matchingRead?.content ?? (sourceLost ? { content: '', isBinary: false } : undefined))
  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  const getLive = useCallback(
    (state: ReturnType<typeof useAppStore.getState>) => {
      const live = state.openFiles.find((view) => view.id === request.id)
      return live &&
        live.filePath === request.filePath &&
        editorBufferIdOfView(state, live.id) === request.recordId
        ? live
        : undefined
    },
    [request]
  )
  useEffect(() => {
    if (id === undefined || sourceLost) {
      return
    }
    const cacheDiskText = (content: string): void => {
      const live = getLive(useAppStore.getState())
      if (live && !live.comparisonView?.sourceLost) {
        commitRead({ content, isBinary: false })
      }
    }
    const saved = (event: Event): void => {
      const detail: EditorFileSavedDetail | undefined =
        event instanceof CustomEvent ? event.detail : undefined
      if (detail && (detail.fileId === id || detail.recordViewIds?.includes(id))) {
        cacheDiskText(detail.content)
      }
    }
    const stale = (event: Event): void => {
      if (event instanceof CustomEvent && event.detail?.fileId === id) {
        if (typeof event.detail.savedContent === 'string') {
          cacheDiskText(event.detail.savedContent)
        } else {
          retry()
        }
      }
    }
    const externalChange = (event: Event): void => {
      const detail: EditorPathMutationTarget | undefined =
        event instanceof CustomEvent ? event.detail : undefined
      const state = useAppStore.getState()
      const live = getLive(state)
      if (
        detail &&
        live &&
        !live.comparisonView?.sourceLost &&
        !isEditorModelDirty(state, live) &&
        getOpenFilesForExternalFileChange(state.openFiles, detail).some((view) => view.id === id)
      ) {
        retry()
      }
    }
    window.addEventListener(ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT, externalChange)
    window.addEventListener(ORCA_EDITOR_FILE_SAVED_EVENT, saved)
    window.addEventListener(ORCA_EDITOR_FILE_CACHE_STALE_EVENT, stale)
    return () => {
      window.removeEventListener(ORCA_EDITOR_EXTERNAL_FILE_CHANGE_EVENT, externalChange)
      window.removeEventListener(ORCA_EDITOR_FILE_SAVED_EVENT, saved)
      window.removeEventListener(ORCA_EDITOR_FILE_CACHE_STALE_EVENT, stale)
    }
  }, [id, sourceLost, getLive, retry, commitRead])
  const hasDraft = draft !== undefined
  const reloadNonce = file?.fileContentReloadNonce
  useEffect(() => {
    if (reloadNonce && !sourceLost) {
      retry()
    }
  }, [reloadNonce, sourceLost, retry])
  useEffect(() => {
    if (
      !isVisible ||
      !id ||
      hasDraft ||
      sourceLost ||
      (read?.request === request && read.attempt === attempt)
    ) {
      return
    }
    const initial = getLive(useAppStore.getState())
    if (!initial || initial.comparisonView?.sourceLost) {
      return
    }
    let disposed = false
    void readComparisonSide(request.side, initial, attempt > 0).then(
      ({ content, operationProvenance }) => {
        const state = useAppStore.getState()
        const live = getLive(state)
        if (disposed || !live || live.comparisonView?.sourceLost) {
          return
        }
        // A write or a newer load already advanced the record while this read was in progress.
        if (
          live.lastKnownDiskSignature !== initial.lastKnownDiskSignature &&
          live.lastKnownDiskSignature !== getDiskBaselineSignature(content.content)
        ) {
          retry()
          return
        }
        if (operationProvenance && operationProvenance !== live.operationProvenance) {
          useAppStore.setState({
            openFiles: state.openFiles.map((view) =>
              view === live ? { ...live, operationProvenance } : view
            )
          })
        }
        stampCleanTabDiskBaseline(id, content)
        commitRead(content)
      }
    )
    return () => {
      disposed = true
    }
  }, [id, isVisible, hasDraft, request, read, attempt, sourceLost, getLive, retry, commitRead])
  return {
    file,
    modelKey: getFileComparisonPaneModelKey(
      modelKey,
      name,
      id,
      matchingRead?.request.recordId ?? recordId
    ),
    content: draft !== undefined ? { content: draft, isBinary: false } : diskContent,
    retry,
    editing: {
      readOnly: sourceLost,
      getContent: () => {
        const state = useAppStore.getState()
        const live = getLive(state)
        if (!live) {
          return undefined
        }
        if (sourceLost) {
          return state.editorDrafts[live.id] ?? diskContent?.content ?? ''
        }
        // A save receipt or sibling edit can update the baseline before React commits a render.
        const accepted = retainedComparisonReads.get(request.side)
        return (
          state.editorDrafts[live.id] ??
          (accepted &&
          accepted.request.id === request.id &&
          accepted.request.filePath === request.filePath &&
          accepted.request.recordId === request.recordId &&
          accepted.signature === live.lastKnownDiskSignature
            ? accepted.content.content
            : undefined)
        )
      },
      canSave: hasDraft && !sourceLost,
      onContentChange: (content: string) => {
        const state = useAppStore.getState()
        const live = getLive(state)
        if (!live || live.comparisonView?.sourceLost) {
          return
        }
        const dirty = getDiskBaselineSignature(content) !== live.lastKnownDiskSignature
        if (dirty) {
          state.setEditorDraft(live.id, content)
        } else {
          if (diskContent?.content !== content) {
            commitRead({ content, isBinary: false })
          }
          clearEditorDraftForBaselineReturn(state, live.id, content)
        }
        state.markFileDirty(live.id, dirty)
      },
      onSave: (comparisonModelUri?: string) => {
        const state = useAppStore.getState()
        const live = getLive(state)
        if (live && !live.comparisonView?.sourceLost && state.editorDrafts[live.id] !== undefined) {
          void attemptEditorFileSave(
            { fileId: live.id, comparisonModelUri },
            confirm ? () => confirmEditorUtf8Conversion(confirm, live.filePath) : undefined
          )
        }
      }
    }
  }
}

export function EditorFileComparisonSurface({
  comparison,
  fileId,
  viewStateId,
  modelKey,
  isVisible
}: {
  comparison: FileComparison
  fileId: string
  viewStateId: string
  modelKey: string
  isVisible: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const isCommandOwner = useContext(EditorCommandOwnerContext)
  const left = useComparisonSide(comparison.left, fileId, modelKey, 'left', isVisible)
  const right = useComparisonSide(comparison.right, fileId, modelKey, 'right', isVisible)
  const getError = (content: FileContent | undefined): string | undefined =>
    content?.loadError ??
    (content?.isBinary || content?.csvPreview
      ? t(
          'auto.components.editor.EditorContent.8a0898ae4c',
          'Text diff is unavailable for this file.'
        )
      : undefined)
  const leftError = getError(left.content)
  const rightError = getError(right.content)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="grid grid-cols-2 divide-x divide-border border-b border-border text-xs text-muted-foreground">
        <div title={comparison.left.filePath} className="truncate px-3 py-1.5">
          {t('editor.fileComparison.left', 'Left: {{path}}', {
            path: comparison.left.relativePath
          })}
        </div>
        <div title={comparison.right.filePath} className="truncate px-3 py-1.5">
          {t('editor.fileComparison.right', 'Right: {{path}}', {
            path: comparison.right.relativePath
          })}
        </div>
      </div>
      {[left, right].some(
        ({ file }) => file?.externalMutation === 'changed' || file?.comparisonView?.sourceLost
      ) && (
        <div className="grid grid-cols-2 divide-x divide-border">
          {[left, right].map((side) => (
            <div key={side.file?.id ?? side.modelKey} className="min-w-0">
              {side.file?.comparisonView?.sourceLost ? (
                <div role="alert" className="border-b border-border px-3 py-2 text-xs">
                  {t(
                    'editor.fileComparison.sourceLost',
                    'This file was moved or removed. Copy unsaved edits before reopening the comparison.'
                  )}
                </div>
              ) : (
                side.file?.externalMutation === 'changed' && (
                  <ExternalFileChangeBanner
                    file={side.file}
                    currentContent={side.content?.content ?? ''}
                    reloadContent={(file) => notifyEditorFileCacheStale(file.id)}
                  />
                )
              )}
            </div>
          ))}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        {leftError || rightError ? (
          <div className="grid h-full grid-cols-2 divide-x divide-border">
            {(
              [
                ['left', left, leftError],
                ['right', right, rightError]
              ] as const
            ).map(([name, side, error]) => (
              <div className="scrollbar-editor min-w-0 overflow-auto" key={name}>
                {error && (
                  <EditorFileLoadErrorView
                    message={error}
                    code={side.content?.loadErrorCode}
                    worktreeId={comparison[name].worktreeId}
                    onRetry={side.retry}
                    onHostStarted={side.retry}
                  />
                )}
              </div>
            ))}
          </div>
        ) : left.content && right.content ? (
          <DiffViewer
            modelKey={modelKey}
            modelOwnerKey={fileId}
            viewStateId={viewStateId}
            originalModelKey={left.modelKey}
            modifiedModelKey={right.modelKey}
            originalContent={left.content.content}
            modifiedContent={right.content.content}
            originalFile={comparison.left}
            language={comparison.right.language}
            filePath={comparison.right.filePath}
            relativePath={comparison.right.relativePath}
            editable
            fileComparisonEditing={{
              original: left.editing,
              modified: right.editing,
              active: isVisible && isCommandOwner
            }}
            sideBySide
            allowInlineFallback={false}
            disableRevert
          />
        ) : (
          <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
            {t('auto.components.editor.EditorContent.c88c73a0d3', 'Loading diff...')}
          </div>
        )}
      </div>
    </div>
  )
}
