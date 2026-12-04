import { describe, expect, it, vi } from 'vitest'
import { blockDiffEditorRevert, guardDiffEditorRevert } from './diff-editor-revert-guard'

class FakeTextModel {
  versionId = 1
  disposed = false
  getVersionId(): number {
    return this.versionId
  }
  isDisposed(): boolean {
    return this.disposed
  }
}

class FakeDiffEditor {
  reverted = 0
  lastArgs: unknown[] = []
  originalModel = new FakeTextModel()
  modifiedModel = new FakeTextModel()
  getOriginalEditor() {
    return { getModel: () => this.originalModel }
  }
  getModifiedEditor() {
    return { getModel: () => this.modifiedModel }
  }
  revert(...args: unknown[]): void {
    this.reverted += 1
    this.lastArgs = args
  }
  revertRangeMappings(...args: unknown[]): void {
    this.reverted += 1
    this.lastArgs = args
  }
  revertFocusedRangeMappings(...args: unknown[]): void {
    this.reverted += 1
    this.lastArgs = args
  }
}

describe('blockDiffEditorRevert', () => {
  it('blocks Monaco diff revert methods, notifies the caller, and restores them on dispose', () => {
    const editor = new FakeDiffEditor()
    const onBlocked = vi.fn()
    const guard = blockDiffEditorRevert(editor, onBlocked)

    editor.revert()
    editor.revertRangeMappings()
    editor.revertFocusedRangeMappings()
    expect(editor.reverted).toBe(0)
    expect(onBlocked).toHaveBeenCalledTimes(3)

    guard.dispose()
    editor.revert()
    editor.revertRangeMappings()
    editor.revertFocusedRangeMappings()
    expect(editor.reverted).toBe(3)
    expect(Object.hasOwn(editor, 'revert')).toBe(false)
  })
})

describe('guardDiffEditorRevert', () => {
  it('runs the original revert and callback only when async verification passes and models stay unchanged', async () => {
    const editor = new FakeDiffEditor()
    const onAfterRevert = vi.fn()
    const verify = vi.fn(async () => true)
    const guard = guardDiffEditorRevert(editor, verify, onAfterRevert)

    editor.revert('mapping-1')
    expect(editor.reverted).toBe(0)
    await vi.waitFor(() => {
      expect(editor.reverted).toBe(1)
    })
    expect(editor.lastArgs).toEqual(['mapping-1'])
    expect(onAfterRevert).toHaveBeenCalledTimes(1)

    guard.dispose()
  })

  it('skips revert when verification fails, a model edits mid-flight, or the guard is disposed', async () => {
    const editor = new FakeDiffEditor()
    const onAfterRevert = vi.fn()
    const deferred: { resolve?: (ok: boolean) => void } = {}
    const verify = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          deferred.resolve = resolve
        })
    )
    const guard = guardDiffEditorRevert(editor, verify, onAfterRevert)

    // Verification rejects stale baseline.
    editor.revert('a')
    deferred.resolve?.(false)
    await Promise.resolve()
    await Promise.resolve()
    expect(editor.reverted).toBe(0)
    expect(onAfterRevert).not.toHaveBeenCalled()

    // Modified model changes while verification is in flight.
    editor.revertRangeMappings('b')
    editor.modifiedModel.versionId += 1
    deferred.resolve?.(true)
    await Promise.resolve()
    await Promise.resolve()
    expect(editor.reverted).toBe(0)

    // Guard disposed while verification is in flight.
    editor.revertFocusedRangeMappings('c')
    guard.dispose()
    deferred.resolve?.(true)
    await Promise.resolve()
    await Promise.resolve()
    expect(editor.reverted).toBe(0)
    expect(onAfterRevert).not.toHaveBeenCalled()
  })
})
