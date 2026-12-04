import { describe, expect, it } from 'vitest'
import {
  buildConflictAcceptEdit,
  buildConflictLensAcceptEdit,
  type ConflictAcceptChoice
} from './monaco-conflict-codelens'
import { findGitConflictBlocks } from './monaco-conflict-decorations'

function accept(content: string, startLine: number, choice: ConflictAcceptChoice): string | null {
  const edit = buildConflictAcceptEdit(content, startLine, choice)
  return edit ? content.slice(0, edit.start) + edit.text + content.slice(edit.end) : null
}

const DIFF3 = [
  'before',
  '<<<<<<< HEAD',
  'ours',
  '||||||| base',
  'original',
  '=======',
  'theirs 1',
  'theirs 2',
  '>>>>>>> feature',
  'after',
  ''
].join('\n')

describe('buildConflictAcceptEdit', () => {
  it('keeps one side and drops every marker and the diff3 base', () => {
    expect(accept(DIFF3, 2, 'current')).toBe('before\nours\nafter\n')
    expect(accept(DIFF3, 2, 'incoming')).toBe('before\ntheirs 1\ntheirs 2\nafter\n')
    expect(accept(DIFF3, 2, 'both')).toBe('before\nours\ntheirs 1\ntheirs 2\nafter\n')
  })

  it('handles CRLF, an empty side, and a block ending the file without a newline', () => {
    const crlf = '<<<<<<< HEAD\r\na\r\n=======\r\n>>>>>>> b'
    expect(accept(crlf, 1, 'current')).toBe('a\r\n')
    expect(accept(crlf, 1, 'incoming')).toBe('')
    const newlineOnly = 'x\n<<<<<<< HEAD\n\n=======\ny\n>>>>>>> b\nz'
    expect(accept(newlineOnly, 2, 'current')).toBe('x\nz')
  })

  it('refuses a line that no longer starts a conflict', () => {
    expect(buildConflictAcceptEdit(DIFF3, 3, 'current')).toBeNull()
  })
})

describe('conflict block parsing', () => {
  it('splits at the first separator and reads base markers only before it', () => {
    const content = [
      '<<<<<<< HEAD',
      'ours',
      '||||||| base',
      'original',
      '||||||| not a base',
      '=======',
      'theirs',
      '=======',
      '||||||| still theirs',
      '>>>>>>> feature',
      ''
    ].join('\n')
    expect(findGitConflictBlocks(content)).toEqual([
      { startLine: 1, baseLine: 3, separatorLine: 6, endLine: 10 }
    ])
    expect(accept(content, 1, 'current')).toBe('ours\n')
    expect(accept(content, 1, 'incoming')).toBe('theirs\n=======\n||||||| still theirs\n')
  })
})

describe('buildConflictLensAcceptEdit', () => {
  const twoBlocks = [
    '<<<<<<< HEAD',
    'a',
    '=======',
    'b',
    '>>>>>>> x',
    '<<<<<<< HEAD',
    'c',
    '=======',
    'd',
    '>>>>>>> y',
    ''
  ].join('\n')

  it('applies a lens built at the current model version', () => {
    const model = { getValue: () => twoBlocks, getVersionId: () => 4 }
    expect(buildConflictLensAcceptEdit(model, 4, 6, 'incoming')).toEqual(
      buildConflictAcceptEdit(twoBlocks, 6, 'incoming')
    )
  })

  it('ignores a stale lens even when another block now starts on its line', () => {
    // Deleting the first block by hand moves the second up to line 1, where the first lens points.
    const edited = twoBlocks.split('\n').slice(5).join('\n')
    const model = { getValue: () => edited, getVersionId: () => 5 }
    expect(buildConflictAcceptEdit(edited, 1, 'incoming')).not.toBeNull()
    expect(buildConflictLensAcceptEdit(model, 4, 1, 'incoming')).toBeNull()
  })
})
