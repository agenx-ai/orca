import type { editor } from 'monaco-editor'
import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react'
import { syncContentOnMount } from '../../model-lifetime/buffer-text/monaco-content-sync'
import { onDiffModelEdit } from './diff-model-line-ending'
import { diffModelContents, restoreDiffLeadingCharacter } from './diff-model-file-text'
import {
  adoptFileByteOrderMark,
  getModelText
} from '../../model-lifetime/buffer-text/monaco-model-file-text'
import { isProgrammaticContentSyncInFlight } from '../../model-lifetime/buffer-text/monaco-programmatic-sync'
import { usePluginSyntaxLanguage } from '../../monaco/use-plugin-syntax-language'
import type { DiffViewerProps, FileComparisonPaneEditing } from './diff-viewer-props'
import { useActiveTextEditorRegistration } from '../../monaco/use-active-text-editor-registration'
import { getActiveTextEditor } from '../../monaco/active-text-editor-registry'
import { ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT } from '../../autosave/editor-autosave'
import {
  installEditorSaveShortcut,
  installMonacoEditorFindShortcut
} from '../../commands/editor-shortcuts'

export function useDiffFileResources(
  {
    filePath,
    relativePath,
    language: coreLanguage,
    originalFile,
    originalContent,
    modifiedContent,
    savedContent,
    onSave,
    modelOwnerKey,
    fileComparisonEditing,
    editable,
    onContentChange
  }: DiffViewerProps,
  mountedDiff: editor.IStandaloneDiffEditor | null
) {
  const language = usePluginSyntaxLanguage(filePath, coreLanguage)
  const leftLanguage = usePluginSyntaxLanguage(
    originalFile?.filePath,
    originalFile?.language ?? language
  )
  const originalFilePath = originalFile?.filePath ?? filePath
  const originalRelativePath = originalFile?.relativePath ?? relativePath
  const originalPropsRef = useRef({ relativePath: originalRelativePath, language: leftLanguage })
  const contents = diffModelContents(originalContent, modifiedContent, savedContent)
  // A draft keeps its captured owner across a same-tab rename but saves under the file's current path.
  const nextProps = {
    editable,
    relativePath,
    language,
    onSave,
    ...contents,
    fileComparisonEditing,
    onContentChange,
    modelOwnerKey
  }
  const propsRef = useRef(nextProps)
  useLayoutEffect(() => {
    originalPropsRef.current = { relativePath: originalRelativePath, language: leftLanguage }
    propsRef.current = nextProps
  })
  const syncModelsOnMount = useComparisonDiffModels(propsRef, mountedDiff, {
    fileComparisonEditing,
    modelOwnerKey,
    originalContent,
    modifiedContent
  })
  return {
    syncModelsOnMount,
    modelText: contents.modelText,
    language,
    originalLanguage: originalFile ? leftLanguage : undefined,
    originalFilePath,
    originalPropsRef,
    propsRef
  }
}

// Read-only tabs refuse drafts, so their Changes typing lives only in the kept model, never in the props.
const lastShownModifiedContent = new WeakMap<editor.ITextModel, string>()

/** Kept models are reused without @monaco-editor/react's initial value sync, so a remount would show stale text. */
export function syncKeptDiffModelsOnMount(
  diffEditor: editor.IStandaloneDiffEditor,
  contentRef: RefObject<{ originalContent: string; modelText: string }>
): void {
  const { originalContent, modelText: shown } = contentRef.current
  // setValue is several times cheaper than a full-range edit, and stale undo entries would corrupt the file.
  syncContentOnMount(diffEditor.getOriginalEditor(), originalContent, 'reset-history')
  const modifiedEditor = diffEditor.getModifiedEditor()
  let modifiedModel = modifiedEditor.getModel()
  // Same text as last time: any difference is unsaved Changes typing, which a reset would discard.
  if (!modifiedModel || lastShownModifiedContent.get(modifiedModel) !== shown) {
    syncContentOnMount(modifiedEditor, shown, 'reset-history', modifiedEditor.getValue())
    restoreDiffLeadingCharacter(modifiedModel, shown)
  }
  modifiedEditor.onDidChangeModel(() => {
    // The swapped-out model's last text is unknown here, so its next mount compares in full.
    if (modifiedModel) {
      lastShownModifiedContent.delete(modifiedModel)
    }
    modifiedModel = modifiedEditor.getModel()
    restoreDiffLeadingCharacter(modifiedModel, contentRef.current.modelText)
  })
  modifiedEditor.onDidDispose(() => {
    if (modifiedModel) {
      lastShownModifiedContent.set(modifiedModel, contentRef.current.modelText)
    }
  })
}

const lastComparisonText = new WeakMap<editor.ITextModel, string>()

/** A different shared snapshot invalidates pane-local undo, but an echo of typing leaves it intact. */
export function syncComparisonDiffText(
  pane: Pick<editor.ICodeEditor, 'getModel' | 'saveViewState' | 'restoreViewState'>,
  content: string
): void {
  const model = pane.getModel()
  if (!model) {
    return
  }
  lastComparisonText.set(model, content)
  if (getModelText(model) !== content) {
    // setValue updates the buffer's BOM/EOL and clears undo operations against the superseded text.
    const viewState = pane.saveViewState()
    model.setValue(content)
    adoptFileByteOrderMark(model, content)
    if (viewState) {
      pane.restoreViewState(viewState)
    }
  }
}

function refreshComparisonPane(
  pane: editor.IStandaloneCodeEditor,
  editing: FileComparisonPaneEditing | undefined
): void {
  const content = editing?.getContent()
  if (content !== undefined) {
    syncComparisonDiffText(pane, content)
  }
}

function saveComparisonPane(
  pane: editor.IStandaloneCodeEditor,
  editing: FileComparisonPaneEditing | undefined
): void {
  const model = pane.getModel()
  if (model && editing && !editing.readOnly) {
    editing.onSave(model.uri.toString())
  }
}

function bindComparisonPane(
  pane: editor.IStandaloneCodeEditor,
  getEditing: () => FileComparisonPaneEditing | undefined
): () => void {
  const onModelChange = () => refreshComparisonPane(pane, getEditing())
  const modelSubscription = pane.onDidChangeModel(onModelChange)
  const contentSubscription = pane.onDidChangeModelContent(({ isFlush }) => {
    const model = pane.getModel()
    const editing = getEditing()
    if (isFlush || !model || !editing) {
      return
    }
    if (isProgrammaticContentSyncInFlight(model.uri.toString())) {
      // The save transform publishes its draft itself; keep the pane's next edit based on it.
      lastComparisonText.set(model, getModelText(model))
      return
    }
    const previous = lastComparisonText.get(model)
    const current = editing.getContent()
    if (current === undefined || current !== previous) {
      // The edit was based on text a sibling has already replaced.
      const replacement = current ?? previous
      if (replacement !== undefined) {
        syncComparisonDiffText(pane, replacement)
      }
      return
    }
    const text = getModelText(model)
    lastComparisonText.set(model, text)
    editing.onContentChange(text)
  })
  const cleanupSave = installEditorSaveShortcut(pane.getContainerDomNode(), () => {
    saveComparisonPane(pane, getEditing())
  })
  return () => {
    modelSubscription.dispose()
    contentSubscription.dispose()
    cleanupSave()
  }
}

function useComparisonDiffModels(
  props: RefObject<
    Pick<
      DiffViewerProps,
      | 'editable'
      | 'originalContent'
      | 'modifiedContent'
      | 'fileComparisonEditing'
      | 'modelOwnerKey'
      | 'onContentChange'
      | 'onSave'
    > &
      ReturnType<typeof diffModelContents>
  >,
  mountedDiff: editor.IStandaloneDiffEditor | null,
  {
    fileComparisonEditing,
    modelOwnerKey,
    originalContent,
    modifiedContent
  }: Pick<
    DiffViewerProps,
    'originalContent' | 'modifiedContent' | 'fileComparisonEditing' | 'modelOwnerKey'
  >
): (diffEditor: editor.IStandaloneDiffEditor) => void {
  const comparison = Boolean(fileComparisonEditing)
  useActiveTextEditorRegistration(
    mountedDiff?.getOriginalEditor() ?? null,
    modelOwnerKey ?? '',
    comparison,
    fileComparisonEditing?.original.readOnly ?? false
  )
  useActiveTextEditorRegistration(
    mountedDiff?.getModifiedEditor() ?? null,
    modelOwnerKey ?? '',
    comparison,
    fileComparisonEditing?.modified.readOnly ?? false
  )
  useLayoutEffect(() => {
    const editing = props.current.fileComparisonEditing
    if (comparison && mountedDiff && editing) {
      refreshComparisonPane(mountedDiff.getOriginalEditor(), editing.original)
      refreshComparisonPane(mountedDiff.getModifiedEditor(), editing.modified)
    }
  }, [comparison, mountedDiff, originalContent, modifiedContent, props])
  return useCallback(
    (diff) => {
      const original = diff.getOriginalEditor()
      const modified = diff.getModifiedEditor()
      const editing = props.current.fileComparisonEditing
      if (!editing) {
        syncKeptDiffModelsOnMount(diff, props)
        if (props.current.editable) {
          const readText = () => props.current.fileText(modified.getValue())
          const content = onDiffModelEdit(modified, () =>
            props.current.onContentChange?.(readText())
          )
          const save = installEditorSaveShortcut(modified.getContainerDomNode(), () =>
            props.current.onSave?.(readText())
          )
          modified.onDidDispose(() => {
            content.dispose()
            save()
          })
        }
      } else {
        refreshComparisonPane(original, editing.original)
        refreshComparisonPane(modified, editing.modified)
        const cleanupOriginal = bindComparisonPane(
          original,
          () => props.current.fileComparisonEditing?.original
        )
        const cleanupModified = bindComparisonPane(
          modified,
          () => props.current.fileComparisonEditing?.modified
        )
        const saveFocusedSide = (event: Event): void => {
          const current = props.current
          if (
            !current.fileComparisonEditing?.active ||
            !(event instanceof CustomEvent) ||
            event.detail?.fileId !== current.modelOwnerKey
          ) {
            return
          }
          const active = getActiveTextEditor()?.editor
          if (active === original) {
            saveComparisonPane(original, current.fileComparisonEditing.original)
          } else if (active === modified) {
            saveComparisonPane(modified, current.fileComparisonEditing.modified)
          }
        }
        window.addEventListener(ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT, saveFocusedSide)
        modified.onDidDispose(() => {
          cleanupOriginal()
          cleanupModified()
          window.removeEventListener(ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT, saveFocusedSide)
        })
      }
      if (props.current.editable) {
        const findOriginal = installMonacoEditorFindShortcut(original)
        const findModified = installMonacoEditorFindShortcut(modified)
        modified.onDidDispose(() => {
          findOriginal()
          findModified()
        })
      }
    },
    [props]
  )
}
