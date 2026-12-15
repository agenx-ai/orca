import { describe, expect, it } from 'vitest'
import { toStatusbarColumn } from './editor-status-snapshot'

describe('toStatusbarColumn', () => {
  it('expands tabs to the next tab stop like VS Code', () => {
    expect(toStatusbarColumn('\tabc', 1, 4)).toBe(1)
    expect(toStatusbarColumn('\tabc', 2, 4)).toBe(5)
    expect(toStatusbarColumn('ab\tc', 4, 4)).toBe(5)
    expect(toStatusbarColumn('abcd\te', 6, 4)).toBe(9)
    expect(toStatusbarColumn('\t\tx', 3, 2)).toBe(5)
    expect(toStatusbarColumn('abc', 3, 4)).toBe(3)
  })
})
