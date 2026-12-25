// @vitest-environment happy-dom
import { createRef } from 'react'
import { act, cleanup, renderHook } from '@testing-library/react'
import type * as Monaco from 'monaco-editor'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { diffViewStateCache } from '@/components/editor/model-lifetime/retention/editor-view-state-cache'
import { useDiffViewerFirstChangeAutoScroll } from './useDiffViewerFirstChangeAutoScroll'

const rafQueue = new Map<number, FrameRequestCallback>()
let nextRafId = 1

function flushAnimationFrames(): void {
  const pending = [...rafQueue.values()]
  rafQueue.clear()
  for (const callback of pending) {
    callback(16)
  }
}

function installAnimationFrameStubs(): void {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = nextRafId
    nextRafId += 1
    rafQueue.set(id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    rafQueue.delete(id)
  })
}

function fakeModifiedEditor(lineCount = 100) {
  const model: Monaco.editor.ITextModel = Object.assign(Object.create(null), {
    getLineCount: () => lineCount
  })
  const setPosition = vi.fn()
  const setScrollTop = vi.fn()
  const getTopForLineNumber = vi.fn((line: number) => line * 20)
  const editor: Monaco.editor.ICodeEditor = Object.assign(Object.create(null), {
    getTopForLineNumber,
    getLayoutInfo: () => ({ height: 200 }),
    setPosition,
    setScrollTop,
    getModel: () => model
  })
  return { editor, setPosition, setScrollTop, getTopForLineNumber }
}

function fakeDiffEditor(changes: Monaco.editor.ILineChange[]) {
  let updateListener: (() => void) | null = null
  const diffEditor: Monaco.editor.IStandaloneDiffEditor = Object.assign(Object.create(null), {
    getLineChanges: () => changes,
    onDidUpdateDiff: (listener: () => void) => {
      updateListener = listener
      return { dispose: () => {} }
    }
  })
  return {
    diffEditor,
    emitUpdate: () => {
      updateListener?.()
    }
  }
}

function firstChange(): Monaco.editor.ILineChange[] {
  return [
    {
      originalStartLineNumber: 1,
      originalEndLineNumber: 1,
      modifiedStartLineNumber: 3,
      modifiedEndLineNumber: 3,
      charChanges: undefined
    }
  ]
}

function mountAutoScroll(args: {
  diffEditor: Monaco.editor.IStandaloneDiffEditor
  modifiedEditor: Monaco.editor.ICodeEditor
  modelKey: string
  fileId: string | undefined
  viewStateId: string | undefined
  pendingScrollCommentId?: string | null
}) {
  const diffEditorRef = createRef<Monaco.editor.IStandaloneDiffEditor | null>()
  diffEditorRef.current = args.diffEditor
  return renderHook(() =>
    useDiffViewerFirstChangeAutoScroll({
      diffEditorRef,
      modifiedEditor: args.modifiedEditor,
      modelKey: args.modelKey,
      revealView: { fileId: args.fileId, viewStateId: args.viewStateId },
      pendingScrollCommentId: args.pendingScrollCommentId ?? null
    })
  )
}

beforeEach(() => {
  installAnimationFrameStubs()
  rafQueue.clear()
  nextRafId = 1
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  rafQueue.clear()
  diffViewStateCache.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('useDiffViewerFirstChangeAutoScroll blame reveal routing', () => {
  it('does not let another split pane consume a blame reveal aimed at the target pane', () => {
    const onApplied = vi.fn()
    const reveal = {
      filePath: '/repo/src/app.ts',
      fileId: 'file-1',
      viewStateId: 'view-target',
      line: 42,
      column: 1,
      matchLength: 0,
      inDiff: true as const,
      onApplied
    }
    useAppStore.getState().setPendingEditorReveal(reveal)

    const otherModified = fakeModifiedEditor()
    const otherDiff = fakeDiffEditor(firstChange())
    const otherPane = mountAutoScroll({
      diffEditor: otherDiff.diffEditor,
      modifiedEditor: otherModified.editor,
      modelKey: 'model-file-1',
      fileId: 'file-1',
      viewStateId: 'view-other'
    })
    act(() => flushAnimationFrames())

    expect(useAppStore.getState().pendingEditorReveal).toBe(reveal)
    expect(onApplied).not.toHaveBeenCalled()
    expect(otherModified.setPosition).not.toHaveBeenCalledWith({ lineNumber: 42, column: 1 })

    const targetModified = fakeModifiedEditor()
    const targetDiff = fakeDiffEditor(firstChange())
    const targetPane = mountAutoScroll({
      diffEditor: targetDiff.diffEditor,
      modifiedEditor: targetModified.editor,
      modelKey: 'model-file-1',
      fileId: 'file-1',
      viewStateId: 'view-target'
    })
    act(() => flushAnimationFrames())

    expect(targetModified.setPosition).toHaveBeenCalledWith({ lineNumber: 42, column: 1 })
    expect(targetModified.setScrollTop).toHaveBeenCalledWith(42 * 20 - 100)
    expect(onApplied).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().pendingEditorReveal).toBeNull()
    otherPane.unmount()
    targetPane.unmount()
  })

  it('leaves a non-blame pending reveal untouched while the diff first-change scroll runs', () => {
    const reveal = {
      filePath: '/repo/src/app.ts',
      fileId: 'file-1',
      viewStateId: 'view-1',
      line: 75,
      column: 1,
      matchLength: 0
    }
    useAppStore.getState().setPendingEditorReveal(reveal)
    const modified = fakeModifiedEditor()
    const diff = fakeDiffEditor(firstChange())
    const pane = mountAutoScroll({
      diffEditor: diff.diffEditor,
      modifiedEditor: modified.editor,
      modelKey: 'model-file-1',
      fileId: 'file-1',
      viewStateId: 'view-1'
    })
    act(() => flushAnimationFrames())

    expect(useAppStore.getState().pendingEditorReveal).toBe(reveal)
    expect(modified.setPosition).toHaveBeenCalledWith({ lineNumber: 3, column: 1 })
    expect(modified.setPosition).not.toHaveBeenCalledWith({ lineNumber: 75, column: 1 })
    pane.unmount()
  })

  it('consumes a blame reveal once when both file tab and view pane match and centers its line', () => {
    const onApplied = vi.fn()
    const reveal = {
      filePath: '/repo/src/app.ts',
      fileId: 'file-1',
      viewStateId: 'view-1',
      line: 75,
      column: 1,
      matchLength: 0,
      inDiff: true as const,
      onApplied
    }
    useAppStore.getState().setPendingEditorReveal(reveal)
    const modified = fakeModifiedEditor(200)
    const diff = fakeDiffEditor(firstChange())
    const pane = mountAutoScroll({
      diffEditor: diff.diffEditor,
      modifiedEditor: modified.editor,
      modelKey: 'model-file-1',
      fileId: 'file-1',
      viewStateId: 'view-1'
    })
    act(() => flushAnimationFrames())

    expect(modified.setPosition).toHaveBeenCalledTimes(1)
    expect(modified.setPosition).toHaveBeenCalledWith({ lineNumber: 75, column: 1 })
    expect(modified.setScrollTop).toHaveBeenCalledWith(75 * 20 - 100)
    expect(onApplied).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().pendingEditorReveal).toBeNull()

    act(() => {
      diff.emitUpdate()
      flushAnimationFrames()
    })
    expect(onApplied).toHaveBeenCalledTimes(1)
    expect(modified.setPosition).toHaveBeenCalledTimes(1)
    pane.unmount()
  })
})
