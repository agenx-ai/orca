import { describe, expect, it } from 'vitest'
import type { FsChangedPayload } from '../../../../../../shared/file-watch/filesystem-change-event'
import { payloadAffectedRepoPaths } from './folder-repos-watch-filter'

function updates(worktreePath: string, ...paths: string[]): FsChangedPayload {
  return {
    worktreePath,
    events: paths.map((absolutePath) => ({ kind: 'update', absolutePath }))
  }
}

describe('payloadAffectedRepoPaths', () => {
  it('maps Windows events to the listed spelling regardless of case', () => {
    const root = 'C:\\Work\\Root'
    const affected = payloadAffectedRepoPaths(
      updates(root, 'c:\\work\\root\\BBB\\Sub1\\file.txt', 'C:\\WORK\\ROOT\\aaa\\x.ts'),
      root,
      ['', 'AAA', 'bbb', 'bbb/sub1']
    )
    expect([...affected].sort()).toEqual(['AAA', 'bbb/sub1'])
  })

  it('picks the innermost repo and does not treat a sibling with a shared prefix as nested', () => {
    const root = '/work/root'
    const affected = payloadAffectedRepoPaths(
      updates(root, '/work/root/bbb/sub10/a.txt', '/work/root/bbb/sub1/b.txt'),
      root,
      ['bbb', 'bbb/sub1']
    )
    expect([...affected].sort()).toEqual(['bbb', 'bbb/sub1'])
  })

  it('keeps case on POSIX roots, so a differently cased folder belongs to the root repo', () => {
    const root = '/work/root'
    const affected = payloadAffectedRepoPaths(
      updates(root, '/work/root/BBB/file.txt', '/work/root/README.md'),
      root,
      ['.', 'bbb']
    )
    expect([...affected]).toEqual(['.'])
  })
})
