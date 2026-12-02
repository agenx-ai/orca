import { describe, expect, it } from 'vitest'
import { isEditorContentUnchanged } from './editor-content-dirty-state'

describe('isEditorContentUnchanged', () => {
  it('ignores Markdown trailing whitespace but not a line-ending switch', () => {
    expect(isEditorContentUnchanged('abc', 'abc\n', true)).toBe(true)
    expect(isEditorContentUnchanged('abc\n\n', 'abc\n', true)).toBe(true)
    expect(isEditorContentUnchanged('abc\r\n', 'abc\n', true)).toBe(false)
    expect(isEditorContentUnchanged('abc\n', 'abc\r\n', true)).toBe(false)
    // Undoing the switch returns to clean.
    expect(isEditorContentUnchanged('abc\n', 'abc\n', true)).toBe(true)
    expect(isEditorContentUnchanged('abc\r\n', 'abc\n', false)).toBe(false)
  })

  it('compares trailing breaks against the ending Monaco loaded mixed endings with', () => {
    // Two LF to one CRLF loads as LF, so undoing back to the loaded text is clean.
    expect(isEditorContentUnchanged('abc\n\n\n', 'abc\n\n\r\n', true)).toBe(true)
    expect(isEditorContentUnchanged('abc\r\n\r\n\r\n', 'abc\n\n\r\n', true)).toBe(false)
    // Two CRLF to one LF loads as CRLF.
    expect(isEditorContentUnchanged('abc\r\n\r\n\r\n', 'abc\r\n\r\n\n', true)).toBe(true)
    expect(isEditorContentUnchanged('abc\n\n\n', 'abc\r\n\r\n\n', true)).toBe(false)
  })
})
