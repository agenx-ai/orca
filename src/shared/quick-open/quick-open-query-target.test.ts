import { describe, expect, it } from 'vitest'
import {
  isQuickOpenAbsolutePath,
  isQuickOpenDirectAbsolutePath,
  isQuickOpenHomePath,
  normalizeQuickOpenRelativeDirectPath,
  parseQuickOpenQueryTarget
} from './quick-open-query-target'

it('preserves the line when the column is zero', () => {
  expect(parseQuickOpenQueryTarget('pkg/mod.py:1:0')).toEqual({ pathQuery: 'pkg/mod.py', line: 1 })
  expect(parseQuickOpenQueryTarget('/repo/pkg/mod.py:12:0')).toEqual({
    pathQuery: '/repo/pkg/mod.py',
    line: 12
  })
})

describe('quick-open-query-target', () => {
  it('recognizes absolute, home (~), and direct absolute paths', () => {
    expect(isQuickOpenAbsolutePath('/etc/hostname')).toBe(true)
    expect(isQuickOpenAbsolutePath('C:\\Users\\demo\\file.ts')).toBe(true)
    expect(isQuickOpenAbsolutePath('\\\\server\\share\\file.ts')).toBe(true)
    expect(isQuickOpenAbsolutePath('~/notes.md')).toBe(false)

    expect(isQuickOpenHomePath('~/notes.md')).toBe(true)
    expect(isQuickOpenHomePath('~\\notes.md')).toBe(true)
    expect(isQuickOpenHomePath('~')).toBe(false)
    expect(isQuickOpenHomePath('~user/notes.md')).toBe(false)

    expect(isQuickOpenDirectAbsolutePath('/etc/hostname')).toBe(true)
    expect(isQuickOpenDirectAbsolutePath('~/notes.md')).toBe(true)
    expect(isQuickOpenDirectAbsolutePath('~\\notes.md')).toBe(true)
    expect(isQuickOpenDirectAbsolutePath('src/app.ts')).toBe(false)
  })

  it('parses :line and :line:column for absolute, ~, outside-workspace, and relative paths', () => {
    expect(parseQuickOpenQueryTarget('/etc/hostname:12')).toEqual({
      pathQuery: '/etc/hostname',
      line: 12,
      column: undefined
    })
    expect(parseQuickOpenQueryTarget('~/notes/todo.md:42:7')).toEqual({
      pathQuery: '~/notes/todo.md',
      line: 42,
      column: 7
    })
    expect(parseQuickOpenQueryTarget('C:\\repo\\src\\index.ts:18:3')).toEqual({
      pathQuery: 'C:\\repo\\src\\index.ts',
      line: 18,
      column: 3
    })
    expect(parseQuickOpenQueryTarget('src/main/index.ts:99')).toEqual({
      pathQuery: 'src/main/index.ts',
      line: 99,
      column: undefined
    })
    expect(parseQuickOpenQueryTarget('./package.json:5:2')).toEqual({
      pathQuery: './package.json',
      line: 5,
      column: 2
    })
  })

  it('normalizes workspace-relative direct paths and rejects traversal or absolute inputs', () => {
    expect(normalizeQuickOpenRelativeDirectPath('src/main/index.ts')).toBe('src/main/index.ts')
    expect(normalizeQuickOpenRelativeDirectPath('./src/main/index.ts')).toBe('src/main/index.ts')
    expect(normalizeQuickOpenRelativeDirectPath('.\\src\\main\\index.ts')).toBe('src/main/index.ts')
    expect(normalizeQuickOpenRelativeDirectPath('package.json')).toBe('package.json')
    expect(normalizeQuickOpenRelativeDirectPath('')).toBeNull()
    expect(normalizeQuickOpenRelativeDirectPath('.')).toBeNull()
    expect(normalizeQuickOpenRelativeDirectPath('./')).toBeNull()
    expect(normalizeQuickOpenRelativeDirectPath('src/')).toBeNull()
    expect(normalizeQuickOpenRelativeDirectPath('../outside.txt')).toBeNull()
    expect(normalizeQuickOpenRelativeDirectPath('src/../outside.txt')).toBeNull()
    expect(normalizeQuickOpenRelativeDirectPath('/etc/hostname')).toBeNull()
    expect(normalizeQuickOpenRelativeDirectPath('~/notes.md')).toBeNull()
  })
})
