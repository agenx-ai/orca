import { describe, expect, it } from 'vitest'
import type { FsChangedPayload } from '../../../../../../shared/file-watch/filesystem-change-event'
import { payloadAffectedRepoPaths, type WatchedFolderRepo } from './folder-repos-watch-filter'

function updates(worktreePath: string, ...paths: string[]): FsChangedPayload {
  return {
    worktreePath,
    events: paths.map((absolutePath) => ({ kind: 'update', absolutePath }))
  }
}

function repos(...paths: string[]): WatchedFolderRepo[] {
  return paths.map((relativePath) => ({ relativePath }))
}

describe('payloadAffectedRepoPaths', () => {
  it('maps Windows events to the listed spelling regardless of case', () => {
    const root = 'C:\\Work\\Root'
    const affected = payloadAffectedRepoPaths(
      updates(root, 'c:\\work\\root\\BBB\\Sub1\\file.txt', 'C:\\WORK\\ROOT\\aaa\\x.ts'),
      root,
      repos('', 'AAA', 'bbb', 'bbb/sub1')
    )
    expect([...affected].sort()).toEqual(['AAA', 'bbb/sub1'])
  })

  it('picks the innermost repo and does not treat a sibling with a shared prefix as nested', () => {
    const root = '/work/root'
    const affected = payloadAffectedRepoPaths(
      updates(root, '/work/root/bbb/sub10/a.txt', '/work/root/bbb/sub1/b.txt'),
      root,
      repos('bbb', 'bbb/sub1')
    )
    expect([...affected].sort()).toEqual(['bbb', 'bbb/sub1'])
  })

  it('keeps case on POSIX roots, so a differently cased folder belongs to the root repo', () => {
    const root = '/work/root'
    const affected = payloadAffectedRepoPaths(
      updates(root, '/work/root/BBB/file.txt', '/work/root/README.md'),
      root,
      repos('.', 'bbb')
    )
    expect([...affected]).toEqual(['.'])
  })

  it('also touches the parents of a touched submodule, but not of an independent nested repo', () => {
    const root = '/work/root'
    const scanned: WatchedFolderRepo[] = [
      { relativePath: '.' },
      { relativePath: 'app', isSubmodule: true, parentRelativePath: '.' },
      { relativePath: 'app/lib', isSubmodule: true, parentRelativePath: 'app' },
      { relativePath: 'tools' },
      { relativePath: 'tools/vendor' }
    ]
    expect(
      [...payloadAffectedRepoPaths(updates(root, '/work/root/app/lib/x.ts'), root, scanned)].sort()
    ).toEqual(['.', 'app', 'app/lib'])
    expect([
      ...payloadAffectedRepoPaths(updates(root, '/work/root/tools/vendor/y.ts'), root, scanned)
    ]).toEqual(['tools/vendor'])
  })

  it('walks submodule parents from a Windows drive event spelled with other case', () => {
    const root = 'C:\\work\\Root'
    const scanned: WatchedFolderRepo[] = [
      { relativePath: 'repo-sub-parent' },
      {
        relativePath: 'repo-sub-parent/libs/child',
        isSubmodule: true,
        parentRelativePath: 'repo-sub-parent'
      }
    ]
    const affected = payloadAffectedRepoPaths(
      updates(root, 'c:\\WORK\\root\\repo-sub-parent\\Libs\\child\\README.md'),
      root,
      scanned
    )
    expect([...affected].sort()).toEqual(['repo-sub-parent', 'repo-sub-parent/libs/child'])
  })
})
