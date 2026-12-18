import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import type { editor } from 'monaco-editor'
import { diffViewStateCache } from '@/components/editor/model-lifetime/retention/editor-view-state-cache'
import { useAppStore } from '@/store'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { PendingEditorReveal } from '@/store/slices/editor/types/pending-editor-reveal'

type DiffViewerFirstChangeAutoScrollInput = {
  diffEditorRef: RefObject<editor.IStandaloneDiffEditor | null>
  modifiedEditor: editor.ICodeEditor | null
  modelKey: string
  /** The tab and view shown; a line reveal aimed at them replaces the first-change scroll. */
  revealView: { fileId: string | undefined; viewStateId: string | undefined }
  pendingScrollCommentId: string | null
}

function useDiffLineReveal({
  fileId,
  viewStateId
}: DiffViewerFirstChangeAutoScrollInput['revealView']): PendingEditorReveal | null {
  return useAppStoreKey('pendingEditorReveal', (pendingEditorReveal) => {
    const reveal = pendingEditorReveal
    return reveal?.inDiff &&
      fileId !== undefined &&
      reveal.fileId === fileId &&
      (reveal.viewStateId === undefined || reveal.viewStateId === viewStateId)
      ? reveal
      : null
  })
}

function clearReveal(reveal: PendingEditorReveal): void {
  if (useAppStore.getState().pendingEditorReveal === reveal) {
    useAppStore.getState().setPendingEditorReveal(null)
  }
}

function centerModifiedLine(modifiedEditor: editor.ICodeEditor, line: number): void {
  const top = modifiedEditor.getTopForLineNumber(line, true)
  const editorHeight = modifiedEditor.getLayoutInfo().height
  modifiedEditor.setPosition({ lineNumber: line, column: 1 })
  modifiedEditor.setScrollTop(Math.max(0, top - editorHeight / 2))
}

/** Center once per model after comment view zones settle, avoiding later geometry shifts. */
export function useDiffViewerFirstChangeAutoScroll({
  diffEditorRef,
  modifiedEditor,
  modelKey,
  revealView,
  pendingScrollCommentId
}: DiffViewerFirstChangeAutoScrollInput): void {
  const lineReveal = useDiffLineReveal(revealView)
  const didAutoScrollFirstDiffRef = useRef(false)
  const didAutoScrollModelKeyRef = useRef(modelKey)
  useEffect(() => {
    if (didAutoScrollModelKeyRef.current !== modelKey) {
      didAutoScrollModelKeyRef.current = modelKey
      didAutoScrollFirstDiffRef.current = false
    }
    const diffEditor = diffEditorRef.current
    if (!diffEditor || !modifiedEditor) {
      return
    }
    if (lineReveal && pendingScrollCommentId) {
      // Comment navigation keeps priority; a reveal left pending would pull the view away later.
      didAutoScrollFirstDiffRef.current = true
      clearReveal(lineReveal)
      return
    }
    // A reveal is a one-time request, so it overrides this view's remembered scroll once; centering
    // moves the cursor, which also ends the cached restore's settle window.
    if (!lineReveal && didAutoScrollFirstDiffRef.current) {
      return
    }
    if (!lineReveal && diffViewStateCache.get(modelKey)) {
      return
    }
    if (pendingScrollCommentId) {
      // Consume the one-shot when comment navigation owns scrolling so clearing its request cannot trigger a competing scroll.
      didAutoScrollFirstDiffRef.current = true
      return
    }
    let rafId: number | null = null
    const run = (): void => {
      if (!lineReveal && didAutoScrollFirstDiffRef.current) {
        return
      }
      const changes = diffEditor.getLineChanges()
      if (!changes || (!lineReveal && changes.length === 0)) {
        return
      }
      // Defer one frame so view zones are laid out before measuring; cancel any earlier rAF to avoid a redundant scroll.
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
      }
      rafId = requestAnimationFrame(() => {
        rafId = null
        const model = modifiedEditor.getModel()
        if (!model) {
          return
        }
        if (!lineReveal) {
          if (!didAutoScrollFirstDiffRef.current) {
            centerModifiedLine(modifiedEditor, Math.max(1, changes[0].modifiedStartLineNumber))
            didAutoScrollFirstDiffRef.current = true
          }
          return
        }
        if (useAppStore.getState().pendingEditorReveal !== lineReveal) {
          return
        }
        if (lineReveal.canApply?.() !== false) {
          centerModifiedLine(
            modifiedEditor,
            Math.min(Math.max(1, lineReveal.line), model.getLineCount())
          )
          didAutoScrollFirstDiffRef.current = true
          lineReveal.onApplied?.()
        }
        clearReveal(lineReveal)
      })
    }
    if (diffEditor.getLineChanges()) {
      run()
    }
    const sub = diffEditor.onDidUpdateDiff(() => run())
    return () => {
      sub.dispose()
      if (rafId !== null) {
        cancelAnimationFrame(rafId)
      }
    }
  }, [diffEditorRef, modifiedEditor, modelKey, pendingScrollCommentId, lineReveal])
}
