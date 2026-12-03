import { describe, expect, it, vi } from 'vitest'
import { blockDiffEditorRevert } from './diff-editor-revert-guard'

class FakeDiffEditor {
  reverted = 0
  revert(): void {
    this.reverted += 1
  }
  revertRangeMappings(): void {
    this.reverted += 1
  }
  revertFocusedRangeMappings(): void {
    this.reverted += 1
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
