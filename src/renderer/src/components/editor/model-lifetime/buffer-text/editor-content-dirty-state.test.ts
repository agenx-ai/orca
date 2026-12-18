import { describe, expect, it } from 'vitest'
import { isEditorContentAtBaseline } from './editor-content-dirty-state'

describe('isEditorContentAtBaseline', () => {
  it('ignores Markdown trailing whitespace but not a line-ending switch', () => {
    expect(isEditorContentAtBaseline('abc', { content: 'abc\n', isBinary: false }, true)).toBe(true)
    expect(isEditorContentAtBaseline('abc\n\n', { content: 'abc\n', isBinary: false }, true)).toBe(
      true
    )
    expect(isEditorContentAtBaseline('abc\r\n', { content: 'abc\n', isBinary: false }, true)).toBe(
      false
    )
    expect(isEditorContentAtBaseline('abc\n', { content: 'abc\r\n', isBinary: false }, true)).toBe(
      false
    )
    // Undoing the switch returns to clean.
    expect(isEditorContentAtBaseline('abc\n', { content: 'abc\n', isBinary: false }, true)).toBe(
      true
    )
    expect(isEditorContentAtBaseline('abc ', { content: 'abc', isBinary: false }, false)).toBe(
      false
    )
  })

  it('compares trailing breaks against the ending Monaco loaded mixed endings with', () => {
    // Two LF to one CRLF loads as LF, so undoing back to the loaded text is clean.
    expect(
      isEditorContentAtBaseline('abc\n\n\n', { content: 'abc\n\n\r\n', isBinary: false }, true)
    ).toBe(true)
    expect(
      isEditorContentAtBaseline(
        'abc\r\n\r\n\r\n',
        { content: 'abc\n\n\r\n', isBinary: false },
        true
      )
    ).toBe(false)
    // Two CRLF to one LF loads as CRLF.
    expect(
      isEditorContentAtBaseline(
        'abc\r\n\r\n\r\n',
        { content: 'abc\r\n\r\n\n', isBinary: false },
        true
      )
    ).toBe(true)
    expect(
      isEditorContentAtBaseline('abc\n\n\n', { content: 'abc\r\n\r\n\n', isBinary: false }, true)
    ).toBe(false)
  })
})
