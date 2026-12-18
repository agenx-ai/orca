import { pathSpellingMatcher } from '../../../../../../shared/git/status/git-path-decoration'
import { lazyWorktreeHostFoldsUnicodeSpellings } from '@/runtime/hosts/platform/worktree-host-folds-unicode-spellings'
import { NO_RESOURCE_EVIDENCE } from '@/lib/workspace/ownership/workspace-copy-owner'
import { useDiffCommentView } from '../../../diff-comments/use-diff-comment-owner'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DiffEditor, type DiffOnMount } from '@monaco-editor/react'
import type { IDisposable, editor } from 'monaco-editor'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useContextualCopySetup } from '../../contextual-copy/useContextualCopySetup'
import { useDiffCommentDecorator } from '../../../diff-comments/useDiffCommentDecorator'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { isDiffComment } from '@/lib/source-control/review/comments/diff-comment-compat'
import {
  installMonacoDiffHistoryBindings,
  registerDiffNavigationContexts
} from '../../commands/editor-shortcuts'
import { LargeDiffFallback } from '../large-files/LargeDiffFallback'
import { getLargeDiffRenderLimit } from '../../../../../../shared/source-control/diff/large-diff-render-limit'
import { useDiffViewerLargeDiffLifecycle } from '../large-files/useDiffViewerLargeDiffLifecycle'
import { useDiffViewerFirstChangeAutoScroll } from './useDiffViewerFirstChangeAutoScroll'
import { getDiffViewerLargeDiffSaveActions } from '../large-files/diff-viewer-large-diff-save-action'
import type { DiffViewerProps } from './diff-viewer-props'
import {
  restoreDiffViewStateWhileLayoutSettles,
  snapshotDiffViewState
} from './diff-view-state-restore'
import { diffViewStateCache } from '@/components/editor/model-lifetime/retention/editor-view-state-cache'
import { resolveMountedEditorAutoFocus } from '../../monaco/monaco-view-state-persistence'
import { useDiffEditorRegistration } from '../review/diff-navigation-context'
import { preserveDiffViewStateAcrossModelSwaps } from './diff-model-swap-view-state'
import { MONACO_CARD_INSET_CLASS } from '../../monaco/monaco-surface-insets'
import { VimStatusBar } from '../../monaco/VimStatusBar'
import { applyModelLanguage } from '@/lib/monaco-languages/plugin-syntax-editor-options'
import { useMonacoTheme } from '@/lib/editor/appearance/use-monaco-theme'
import { wholeFileDiffTintClass } from './whole-file-diff-tint'
import { useDiffModelDiskLineEnding, useDiffModelLineEnding } from './diff-model-line-ending'
import { useOpenFileNewModelLineEnding } from '../../model-lifetime/buffer-text/editor-new-model-line-ending'
import { useTransientDiffModelCleanup } from './use-diff-viewer-option-sync'
import { diffModifiedFileText } from './diff-model-file-text'
import { withoutByteOrderMark } from '../../../../../../shared/text/byte-order-mark'
import { appStoreActions } from '@/store/actions'
import { useEditorAutoFocusOwnerRef } from '../../commands/editor-command-owner-context'
import { useMountedEditorPendingFocus } from '../../commands/pending-editor-focus-request'
import { useDiffFileResources } from './diff-kept-model-content-sync'
import { useDiffEditorOptions, useDiffPaneLayoutOptions } from './useDiffEditorOptions'
import { useDiffHunkStaging } from '../hunk-staging/use-diff-hunk-staging'
import { focusDiffEditor } from './diff-viewer-focus'

export default function DiffViewer(props: DiffViewerProps): React.JSX.Element {
  const {
    modelKey,
    modelOwnerKey,
    viewStateId,
    originalModelKey,
    modifiedModelKey,
    originalContent,
    modifiedContent,
    filePath,
    relativePath,
    sideBySide,
    allowInlineFallback,
    editable,
    worktreeId,
    noteSource = NO_RESOURCE_EVIDENCE,
    onAddLineComment,
    commentableLineNumbers,
    addLineCommentLabel,
    addLineCommentPlaceholder,
    onSave,
    largeDiffRenderLimit,
    originalConversionFailed,
    disableRevert,
    hunkStaging,
    fileComparisonEditing,
    disposeModelsOnUnmount = false
  } = props
  const t = useTranslate()
  const autoFocusOwnerRef = useEditorAutoFocusOwnerRef()
  const diffWordWrap = useAppStoreKey('settings', (settings) => settings?.diffWordWrap)
  const monacoTheme = useMonacoTheme()
  // One read: the stable notes array and the copy it belongs to; filter below so unrelated writes don't invalidate.
  const { owner: commentOwner, comments: allDiffComments } = useDiffCommentView(
    worktreeId,
    noteSource
  )
  const { addDiffComment, deleteDiffComment, updateDiffComment, setScrollToDiffCommentId } =
    appStoreActions
  const scrollToDiffCommentId = useAppStoreKey('scrollToDiffCommentId')
  const diffComments = useMemo(() => {
    const matchesPath = pathSpellingMatcher(
      relativePath,
      lazyWorktreeHostFoldsUnicodeSpellings(worktreeId ?? null)
    )
    return (allDiffComments ?? []).filter((c) => isDiffComment(c) && matchesPath(c.filePath))
  }, [allDiffComments, relativePath, worktreeId])

  const diffEditorRef = useRef<editor.IStandaloneDiffEditor | null>(null)
  const { registerDiffEditor, unregisterDiffEditor } = useDiffEditorRegistration()
  const diffHistoryCleanupRef = useRef<(() => void) | null>(null)
  const [mountedDiff, setMountedDiff] = useState<editor.IStandaloneDiffEditor | null>(null)
  useDiffPaneLayoutOptions(mountedDiff, sideBySide, diffWordWrap)
  const modifiedEditor = mountedDiff?.getModifiedEditor() ?? null
  const {
    language,
    originalLanguage,
    originalFilePath,
    originalPropsRef,
    propsRef,
    syncModelsOnMount
  } = useDiffFileResources(props, mountedDiff)
  const editableFileId = editable && !fileComparisonEditing ? modelOwnerKey : undefined
  const newModelLineEnding = useOpenFileNewModelLineEnding(editableFileId)
  useDiffModelLineEnding(editableFileId ? modifiedEditor : null, newModelLineEnding, language)
  useDiffModelDiskLineEnding(modifiedEditor, editableFileId, modifiedContent)
  useEffect(() => {
    const models = mountedDiff?.getModel()
    applyModelLanguage([models?.original], originalLanguage ?? language, originalFilePath)
    applyModelLanguage([models?.modified], language, filePath)
  }, [mountedDiff, language, originalLanguage, originalFilePath, filePath])
  useEffect(() => {
    return mountedDiff && worktreeId
      ? registerDiffNavigationContexts(mountedDiff, { worktreeId, filePath, relativePath })
      : undefined
  }, [mountedDiff, worktreeId, filePath, relativePath, modelKey, modelOwnerKey])

  // Growing an open comparison must not dispose the panes and their undo history mid-edit.
  const [comparisonRenderLimit] = useState(() =>
    fileComparisonEditing
      ? getLargeDiffRenderLimit({ originalContent, modifiedContent })
      : undefined
  )
  const renderLimit = useMemo(
    () =>
      comparisonRenderLimit ??
      largeDiffRenderLimit ??
      getLargeDiffRenderLimit({ originalContent, modifiedContent }),
    [comparisonRenderLimit, largeDiffRenderLimit, originalContent, modifiedContent]
  )
  const hasLineCommentAction = Boolean(worktreeId || onAddLineComment)

  // Forward only owned notes so viewers cannot race to acknowledge another surface’s request.
  const pendingScrollForThisViewer = useMemo(() => {
    if (!worktreeId || !scrollToDiffCommentId) {
      return null
    }
    return diffComments.some((c) => c.id === scrollToDiffCommentId) ? scrollToDiffCommentId : null
  }, [scrollToDiffCommentId, diffComments, worktreeId])

  const handleCreateComment = useCallback(
    async ({
      lineNumber,
      startLine,
      body
    }: {
      lineNumber: number
      startLine?: number
      body: string
    }): Promise<boolean> => {
      if (onAddLineComment) {
        return onAddLineComment({ lineNumber, startLine, body })
      }
      if (!worktreeId) {
        return false
      }
      const result = await (commentOwner
        ? addDiffComment(commentOwner, {
            worktreeId,
            filePath: propsRef.current.relativePath,
            source: 'diff',
            startLine,
            lineNumber,
            body,
            side: 'modified'
          })
        : null)
      if (!result) {
        toast.error(
          translate('auto.components.editor.diffCommentSaveFailed', 'Failed to save comment')
        )
      }
      return Boolean(result)
    },
    [commentOwner, addDiffComment, onAddLineComment, propsRef, worktreeId]
  )

  // Only local diffs can edit notes; gate the decorator on a valid comment target.
  useDiffCommentDecorator({
    captureCreateComment: !onAddLineComment,
    commentOwner,
    editor: hasLineCommentAction ? modifiedEditor : null,
    monacoModelIdentity: modifiedModelKey ?? modelKey,
    filePath: relativePath,
    worktreeId: worktreeId ?? '',
    comments: worktreeId ? diffComments : [],
    commentableLineNumbers,
    addButtonLabel: addLineCommentLabel,
    addNoteShortcutEnabled: hasLineCommentAction,
    onCreateComment: handleCreateComment,
    draftPlaceholder: addLineCommentPlaceholder,
    draftSubmitLabel: addLineCommentLabel,
    // Notes of an unknown copy can't be added to; hosted review comments have no local copy.
    canOpenDraft: !renderLimit.limited && (commentOwner !== null || Boolean(onAddLineComment)),
    onDeleteComment: (id) => {
      if (worktreeId) {
        void (commentOwner && deleteDiffComment(commentOwner, id))
      }
    },
    onUpdateComment: worktreeId
      ? (id, body) =>
          commentOwner ? updateDiffComment(commentOwner, id, body) : Promise.resolve(false)
      : undefined,
    pendingScrollCommentId: pendingScrollForThisViewer,
    onPendingScrollConsumed: () => setScrollToDiffCommentId(null)
  })

  // Note navigation scrolls after the cached restore; end the settle window so it can't pull the view back.
  const viewStateRestoreRef = useRef<IDisposable | null>(null)
  useEffect(() => {
    if (pendingScrollForThisViewer) {
      viewStateRestoreRef.current?.dispose()
    }
  }, [pendingScrollForThisViewer, modifiedEditor])

  useDiffViewerFirstChangeAutoScroll({
    diffEditorRef,
    modifiedEditor,
    modelKey,
    revealView: { fileId: modelOwnerKey, viewStateId },
    pendingScrollCommentId: pendingScrollForThisViewer
  })

  const handleEnterLargeDiffFallback = useCallback(() => {
    // Fallback disposes Monaco; clear refs before decorators or save handlers can use them.
    diffHistoryCleanupRef.current?.()
    diffHistoryCleanupRef.current = null
    viewStateRestoreRef.current = null
    // Capture the exact instance before clearing; unregister ignores stale identities.
    const fallenBackEditor = diffEditorRef.current
    diffEditorRef.current = null
    if (fallenBackEditor) {
      unregisterDiffEditor(fallenBackEditor)
    }
    setMountedDiff(null)
  }, [unregisterDiffEditor])

  const onSaveRef = useRef(onSave)
  useLayoutEffect(() => {
    onSaveRef.current = onSave
  })

  const revertDisabled = Boolean(originalConversionFailed) || Boolean(disableRevert)
  const saveRevertedRanges = useCallback(() => {
    const modified = diffEditorRef.current?.getModifiedEditor()
    if (modified) {
      onSaveRef.current?.(diffModifiedFileText(modified, propsRef))
    }
  }, [propsRef])
  useDiffHunkStaging(diffEditorRef, modifiedEditor, {
    mode: hunkStaging?.mode ?? null,
    relativePath,
    write: hunkStaging?.write ?? null,
    canRevert: Boolean(editable) && !revertDisabled,
    isRename: hunkStaging?.isRename,
    oldPath: hunkStaging?.oldPath,
    originalMissing: hunkStaging?.originalMissing,
    originalConversionFailed,
    disableRevert,
    indexContent: hunkStaging?.mode === 'staged' ? modifiedContent : originalContent,
    headContent: hunkStaging?.mode === 'staged' ? originalContent : undefined,
    save: saveRevertedRanges
  })

  const { setupCopy, toastNode } = useContextualCopySetup()

  const currentDiffModelPaths = useDiffViewerLargeDiffLifecycle({
    limited: renderLimit.limited,
    modelKey,
    modelOwnerKey,
    originalModelKey,
    modifiedModelKey,
    diffEditorRef,
    onEnterFallback: handleEnterLargeDiffFallback
  })

  const handleMount: DiffOnMount = useCallback(
    (diffEditor, monaco) => {
      diffEditorRef.current = diffEditor
      registerDiffEditor(diffEditor)
      // The editor was created in a hidden wrapper that is shown by now. Its resize observer reports
      // only on a later frame, and one that ran while hidden leaves the panes 5px wide until then.
      diffEditor.layout()
      const originalEditor = diffEditor.getOriginalEditor()
      const modifiedEditor = diffEditor.getModifiedEditor()
      modifiedEditor.onDidDispose(() => {
        if (diffEditorRef.current !== diffEditor) {
          return
        }
        diffHistoryCleanupRef.current?.()
        diffHistoryCleanupRef.current = null
        viewStateRestoreRef.current = null
        unregisterDiffEditor(diffEditor)
        diffEditorRef.current = null
        setMountedDiff(null)
      })
      diffEditor.onDidDispose(preserveDiffViewStateAcrossModelSwaps(diffEditor).dispose)
      // Before the content listener attaches, so reconciling never reads as a user edit.
      syncModelsOnMount(diffEditor)

      setupCopy(originalEditor, monaco, originalFilePath, originalPropsRef)
      setupCopy(modifiedEditor, monaco, filePath, propsRef)
      diffHistoryCleanupRef.current?.()
      diffHistoryCleanupRef.current = installMonacoDiffHistoryBindings(diffEditor)
      setMountedDiff(diffEditor)

      // Restore cursor and selection across both panes alongside scroll.
      const savedViewState = diffViewStateCache.get(modelKey)
      const canFocus = resolveMountedEditorAutoFocus({
        fileId: modelOwnerKey ?? modelKey,
        worktreeId,
        viewStateId: viewStateId ?? modelKey,
        suppressedBySiblingReveal: false,
        autoFocusOwnerRef
      })
      const focusIfOwned = (): void => {
        if (!canFocus()) {
          return
        }
        focusDiffEditor(diffEditor, editable, propsRef.current.fileComparisonEditing)
      }
      viewStateRestoreRef.current = savedViewState
        ? restoreDiffViewStateWhileLayoutSettles(diffEditor, savedViewState, focusIfOwned)
        : (focusIfOwned(), null)
    },
    [
      autoFocusOwnerRef,
      editable,
      syncModelsOnMount,
      setupCopy,
      modelKey,
      modelOwnerKey,
      viewStateId,
      worktreeId,
      originalFilePath,
      originalPropsRef,
      propsRef,
      filePath,
      registerDiffEditor,
      unregisterDiffEditor
    ]
  )

  const focusMountedDiffEditor = useCallback(() => {
    if (diffEditorRef.current) {
      focusDiffEditor(diffEditorRef.current, editable, fileComparisonEditing)
    }
  }, [editable, fileComparisonEditing])
  useMountedEditorPendingFocus({
    mounted: modifiedEditor !== null && !renderLimit.limited,
    fileId: modelOwnerKey ?? modelKey,
    worktreeId,
    viewStateId: viewStateId ?? modelKey,
    autoFocusOwnerRef,
    focus: focusMountedDiffEditor
  })
  useLayoutEffect(
    () => () => snapshotDiffViewState(diffEditorRef.current, modelKey, modelOwnerKey, viewStateId),
    [modelKey, modelOwnerKey, viewStateId]
  )
  useTransientDiffModelCleanup(disposeModelsOnUnmount ? modelKey : '', disposeModelsOnUnmount)
  const editorOptions = useDiffEditorOptions({
    language,
    editable: editable && !fileComparisonEditing?.modified.readOnly,
    originalEditable: fileComparisonEditing && !fileComparisonEditing.original.readOnly,
    sideBySide,
    allowInlineFallback,
    diffWordWrap,
    disableRevert: revertDisabled
  })

  return (
    // Why: the overview ruler column is unpainted; it shows this editor surface, not the app's.
    <div
      data-editor-monaco-surface={renderLimit.limited ? undefined : 'true'}
      className={`flex flex-col flex-1 min-h-0 ${renderLimit.limited ? '' : MONACO_CARD_INSET_CLASS}`}
    >
      <div className="flex-1 min-h-0 relative">
        {renderLimit.limited ? (
          <LargeDiffFallback
            filePath={relativePath}
            renderLimit={renderLimit}
            actions={getDiffViewerLargeDiffSaveActions(props, t)}
          />
        ) : (
          <DiffEditor
            height="100%"
            className={wholeFileDiffTintClass(originalContent, modifiedContent)}
            language={language}
            originalLanguage={originalLanguage}
            // The wrapper resets original undo history on every prop change.
            original={fileComparisonEditing ? '' : withoutByteOrderMark(originalContent)}
            modified={fileComparisonEditing ? '' : withoutByteOrderMark(modifiedContent)}
            theme={monacoTheme}
            loading={t('auto.components.editor.EditorContent.b2735221f5', 'Loading...')}
            onMount={handleMount}
            // Tab-owned models preserve modified undo across Changes-mode HEAD rotations.
            originalModelPath={currentDiffModelPaths.originalModelPath}
            modifiedModelPath={currentDiffModelPaths.modifiedModelPath}
            keepCurrentOriginalModel
            keepCurrentModifiedModel
            options={editorOptions}
          />
        )}
      </div>
      {editable && !fileComparisonEditing && !renderLimit.limited && modifiedEditor && onSave && (
        <VimStatusBar
          editor={modifiedEditor}
          onSave={onSave}
          getFileText={() => diffModifiedFileText(modifiedEditor, propsRef)}
        />
      )}
      {toastNode}
    </div>
  )
}
