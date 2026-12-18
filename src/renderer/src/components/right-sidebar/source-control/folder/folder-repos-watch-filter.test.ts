import { describe, expect, it } from 'vitest'
import type {
  FsChangeEvent,
  FsChangedPayload
} from '../../../../../../shared/file-watch/filesystem-change-event'
import {
  classifyFolderRepoLayoutChanges,
  createInFlightRepoRemovals,
  inFlightRemovalsAffectNewRepos,
  payloadAffectedRepoPaths,
  recordInFlightRemovedPaths,
  resetInFlightRepoRemovals,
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
  it.each<FsChangeEvent>([
    { kind: 'create', absolutePath: 'C:\\Work\\Root\\packages\\.vscode\\settings.json' },
    { kind: 'update', absolutePath: 'c:\\work\\root\\packages\\.VSCODE\\SETTINGS.JSON' },
    { kind: 'delete', absolutePath: 'C:\\Work\\Root\\packages\\api\\.vscode\\settings.json' },
    {
      kind: 'rename',
      oldAbsolutePath: 'C:\\Work\\Root\\packages\\.vscode\\settings.json',
      absolutePath: 'C:\\Work\\Root\\packages\\.vscode\\old.json'
    },
    {
      kind: 'rename',
      oldAbsolutePath: 'C:\\Work\\Root\\packages\\scratch',
      absolutePath: 'C:\\Work\\Root\\packages\\.vscode',
      isDirectory: true
    },
    {
      kind: 'rename',
      oldAbsolutePath: 'C:\\Work\\Root\\packages\\.vscode',
      absolutePath: 'C:\\Work\\other\\.vscode'
    },
    { kind: 'delete', absolutePath: 'C:\\Work\\Root\\packages\\.vscode' }
  ])('flags scoped settings changes without a forced rescan: $kind $absolutePath', (event) => {
    const root = 'C:\\Work\\Root'
    expect(
      classifyFolderRepoLayoutChanges({ worktreePath: root, events: [event] }, root, [
        'packages/api'
      ])
    ).toEqual({ rescan: false, followUp: false, directories: [], scopedSettingsChanged: true })
  })

  it('ignores unrelated settings paths and settings changes outside the folder', () => {
    const root = '/work/root'
    expect(
      classifyFolderRepoLayoutChanges(
        updates(
          root,
          '/work/root/packages/settings.json',
          '/work/root/packages/.VSCODE/settings.json',
          '/work/root/packages/.vscode/launch.json',
          '/work/other/.vscode/settings.json'
        ),
        root,
        ['packages/api']
      ).scopedSettingsChanged
    ).toBe(false)
  })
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
    expect(result).toEqual({
      rescan: false,
      followUp: false,
      directories: [],
      scopedSettingsChanged: false
    })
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

describe('in-flight repo removal tracking', () => {
  it('ignores continuous ordinary file deletes under a root repo even without isDirectory', () => {
    const root = '/work/root'
    const known = ['.']
    const removals = createInFlightRepoRemovals()

    recordInFlightRemovedPaths(
      removals,
      {
        worktreePath: root,
        events: [
          { kind: 'delete', absolutePath: '/work/root/tmp/a.tmp' },
          { kind: 'delete', absolutePath: '/work/root/dist/bundle.js' },
          { kind: 'delete', absolutePath: '/work/root/new-repo/file.tmp' }
        ]
      },
      root,
      known
    )

    expect(inFlightRemovalsAffectNewRepos(removals, root, known, ['.'])).toBe(false)
    expect(inFlightRemovalsAffectNewRepos(removals, root, known, ['.', 'new-repo'])).toBe(false)
  })

  it('flags a newly discovered nested repo deleted or moved out under a root repo mid-scan', () => {
    const root = '/work/root'
    const known = ['.', 'existing']
    const removals = createInFlightRepoRemovals()

    recordInFlightRemovedPaths(
      removals,
      {
        worktreePath: root,
        events: [
          { kind: 'delete', absolutePath: '/work/root/new-nested-repo' },
          {
            kind: 'rename',
            oldAbsolutePath: '/work/root/packages',
            absolutePath: '/outside/packages'
          }
        ]
      },
      root,
      known
    )

    expect(inFlightRemovalsAffectNewRepos(removals, root, known, ['.', 'existing'])).toBe(false)
    expect(
      inFlightRemovalsAffectNewRepos(removals, root, known, ['.', 'existing', 'new-nested-repo'])
    ).toBe(true)
    expect(
      inFlightRemovalsAffectNewRepos(removals, root, known, ['.', 'existing', 'packages/api'])
    ).toBe(true)
    expect(
      inFlightRemovalsAffectNewRepos(removals, root, known, ['.', 'existing', 'packages-other/api'])
    ).toBe(false)
  })

  it('matches Windows case variants and skips deletes inside already-known nested repos', () => {
    const root = 'C:\\Work\\Root'
    const known = ['.', 'existing']
    const removals = createInFlightRepoRemovals()

    recordInFlightRemovedPaths(
      removals,
      {
        worktreePath: root,
        events: [
          { kind: 'delete', absolutePath: 'c:\\work\\root\\EXISTING\\dist\\a.js' },
          { kind: 'delete', absolutePath: 'c:\\work\\root\\existing\\tmp.txt' },
          { kind: 'delete', absolutePath: 'c:\\work\\root\\scratch\\file.tmp', isDirectory: false }
        ]
      },
      root,
      known,
      2
    )
    expect(removals.paths.size).toBe(0)
    expect(removals.overflow).toBe(false)

    recordInFlightRemovedPaths(
      removals,
      {
        worktreePath: root,
        events: [{ kind: 'delete', absolutePath: 'c:\\work\\root\\Packages\\New-Repo' }]
      },
      root,
      known,
      2
    )
    expect(
      inFlightRemovalsAffectNewRepos(removals, root, known, ['.', 'existing', 'packages/new-repo'])
    ).toBe(true)
  })

  it('falls back to rescan once when the candidate cap overflows with new repos, and resets cleanly', () => {
    const root = '/work/root'
    const known = ['.']
    const removals = createInFlightRepoRemovals()

    recordInFlightRemovedPaths(
      removals,
      {
        worktreePath: root,
        events: [
          { kind: 'delete', absolutePath: '/work/root/tmp/repeat.tmp' },
          { kind: 'delete', absolutePath: '/work/root/tmp/repeat.tmp' },
          { kind: 'delete', absolutePath: '/work/root/tmp/second.tmp' }
        ]
      },
      root,
      known,
      2
    )
    expect(removals.overflow).toBe(false)
    expect(inFlightRemovalsAffectNewRepos(removals, root, known, ['.', 'new-repo'])).toBe(false)

    recordInFlightRemovedPaths(
      removals,
      {
        worktreePath: root,
        events: [{ kind: 'delete', absolutePath: '/work/root/tmp/third.tmp' }]
      },
      root,
      known,
      2
    )
    expect(removals.overflow).toBe(true)
    // No newly discovered nested repos: even on overflow, ordinary root-repo churn does not rescan.
    expect(inFlightRemovalsAffectNewRepos(removals, root, known, ['.'])).toBe(false)
    // With a newly discovered nested repo present, overflow falls back to rescan once.
    expect(inFlightRemovalsAffectNewRepos(removals, root, known, ['.', 'new-repo'])).toBe(true)

    resetInFlightRepoRemovals(removals)
    expect(removals.overflow).toBe(false)
    expect(removals.paths.size).toBe(0)
    expect(inFlightRemovalsAffectNewRepos(removals, root, known, ['.', 'new-repo'])).toBe(false)
  })
})
