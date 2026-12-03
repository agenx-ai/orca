import { describe, expect, it } from 'vitest'
import type { FsChangedPayload } from '../../../../../../shared/file-watch/filesystem-change-event'
import {
  classifyFolderRepoLayoutChanges,
  payloadAffectedRepoPaths,
  payloadMayRemoveInFlightRepo,
  type WatchedFolderRepo
} from './folder-repos-watch-filter'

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

describe('classifyFolderRepoLayoutChanges', () => {
  it('ignores deleting or moving out directories that do not contain a known repo', () => {
    const root = '/work/root'
    const result = classifyFolderRepoLayoutChanges(
      {
        worktreePath: root,
        events: [
          { kind: 'delete', absolutePath: '/work/root/existing/dist', isDirectory: true },
          { kind: 'delete', absolutePath: '/work/root/scratch/build', isDirectory: true },
          {
            kind: 'rename',
            oldAbsolutePath: '/work/root/scratch/out',
            absolutePath: '/tmp/out',
            isDirectory: true
          }
        ]
      },
      root,
      ['existing', 'packages/api']
    )
    expect(result).toEqual({ rescan: false, followUp: false, directories: [] })
  })

  it('rescans when deleting a known repo, an ancestor of one, or a Windows case-variant repo', () => {
    expect(
      classifyFolderRepoLayoutChanges(
        {
          worktreePath: '/work/root',
          events: [{ kind: 'delete', absolutePath: '/work/root/packages', isDirectory: true }]
        },
        '/work/root',
        ['packages/api']
      ).rescan
    ).toBe(true)

    expect(
      classifyFolderRepoLayoutChanges(
        {
          worktreePath: 'C:\\Work\\Root',
          events: [{ kind: 'delete', absolutePath: 'c:\\work\\root\\REPO-A', isDirectory: true }]
        },
        'C:\\Work\\Root',
        ['repo-a']
      ).rescan
    ).toBe(true)
  })
})

describe('payloadMayRemoveInFlightRepo', () => {
  it('ignores file deletes and deletes inside known repos, but flags outer directory deletes and move-outs', () => {
    const root = '/work/root'
    const known = ['existing']
    expect(
      payloadMayRemoveInFlightRepo(
        {
          worktreePath: root,
          events: [
            { kind: 'delete', absolutePath: '/work/root/existing/tmp.txt' },
            { kind: 'delete', absolutePath: '/work/root/scratch/file.tmp', isDirectory: false },
            {
              kind: 'rename',
              oldAbsolutePath: '/work/root/existing/dist',
              absolutePath: '/outside/dist',
              isDirectory: true
            }
          ]
        },
        root,
        known
      )
    ).toBe(false)

    expect(
      payloadMayRemoveInFlightRepo(
        {
          worktreePath: root,
          events: [{ kind: 'delete', absolutePath: '/work/root/new-repo' }]
        },
        root,
        known
      )
    ).toBe(true)

    expect(
      payloadMayRemoveInFlightRepo(
        {
          worktreePath: root,
          events: [
            {
              kind: 'rename',
              oldAbsolutePath: '/work/root/new-group',
              absolutePath: '/outside/new-group',
              isDirectory: true
            }
          ]
        },
        root,
        known
      )
    ).toBe(true)
  })
})
