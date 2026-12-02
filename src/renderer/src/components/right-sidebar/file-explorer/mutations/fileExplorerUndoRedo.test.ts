import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearFileExplorerUndoHistory,
  commitFileExplorerOp,
  fileExplorerHasRedo,
  fileExplorerHasUndo,
  undoFileExplorer
} from './fileExplorerUndoRedo'

afterEach(() => {
  clearFileExplorerUndoHistory()
})

describe('undoFileExplorer confirmation', () => {
  it('keeps the step and skips the undo when the confirmation is declined', async () => {
    const undo = vi.fn(async () => {})
    commitFileExplorerOp({ undo, redo: async () => {}, confirmUndo: async () => false })

    await expect(undoFileExplorer()).resolves.toBe(false)

    expect(undo).not.toHaveBeenCalled()
    expect(fileExplorerHasUndo()).toBe(true)
    expect(fileExplorerHasRedo()).toBe(false)
  })

  it('runs the undo once the confirmation is accepted', async () => {
    const undo = vi.fn(async () => {})
    commitFileExplorerOp({ undo, redo: async () => {}, confirmUndo: async () => true })

    await expect(undoFileExplorer()).resolves.toBe(true)

    expect(undo).toHaveBeenCalledTimes(1)
    expect(fileExplorerHasUndo()).toBe(false)
    expect(fileExplorerHasRedo()).toBe(true)
  })
})
