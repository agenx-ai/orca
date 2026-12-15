import { describe, expect, it } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../../shared/workspace/identity/floating-workspace-id'
import type { FileExplorerOperationOwner } from '../../../right-sidebar/file-explorer/tree/file-explorer-types'
import {
  breadcrumbEntriesToTreeNodes,
  buildBreadcrumbSegments,
  filterBreadcrumbDirEntries,
  findBreadcrumbRowIndexByPath,
  flattenBreadcrumbTree,
  getBreadcrumbFileSuffix,
  isBreadcrumbEligibleFile,
  type BreadcrumbTreeDirState
} from './editor-path-breadcrumbs'

const LOCAL_OWNER: FileExplorerOperationOwner = { kind: 'local' }

function makeOpenFile(overrides: Partial<OpenFile> = {}): OpenFile {
  return {
    id: '/repo/src/components/Button.tsx',
    filePath: '/repo/src/components/Button.tsx',
    relativePath: 'src/components/Button.tsx',
    worktreeId: 'wt-1',
    language: 'typescript',
    isDirty: false,
    mode: 'edit',
    ...overrides
  }
}

describe('isBreadcrumbEligibleFile', () => {
  it('allows workspace edit, single-file diff, markdown preview, and git revision tabs', () => {
    expect(isBreadcrumbEligibleFile(makeOpenFile())).toBe(true)
    expect(isBreadcrumbEligibleFile(makeOpenFile({ mode: 'diff', diffSource: 'unstaged' }))).toBe(
      true
    )
    expect(isBreadcrumbEligibleFile(makeOpenFile({ mode: 'diff', diffSource: 'staged' }))).toBe(
      true
    )
    expect(isBreadcrumbEligibleFile(makeOpenFile({ mode: 'diff', diffSource: 'commit' }))).toBe(
      true
    )
    expect(isBreadcrumbEligibleFile(makeOpenFile({ mode: 'markdown-preview' }))).toBe(true)
    expect(
      isBreadcrumbEligibleFile(
        makeOpenFile({
          gitRevision: {
            oid: 'abcdef1234567890',
            path: 'src/components/Button.tsx',
            git: { target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' }
          }
        })
      )
    ).toBe(true)
  })

  it('excludes virtual tabs, untitled buffers, combined diffs, and outside-host grants', () => {
    expect(isBreadcrumbEligibleFile(makeOpenFile({ mode: 'git-graph' }))).toBe(false)
    expect(isBreadcrumbEligibleFile(makeOpenFile({ mode: 'check-details' }))).toBe(false)
    expect(isBreadcrumbEligibleFile(makeOpenFile({ mode: 'conflict-review' }))).toBe(false)
    expect(isBreadcrumbEligibleFile(makeOpenFile({ isUntitled: true }))).toBe(false)
    expect(
      isBreadcrumbEligibleFile(makeOpenFile({ mode: 'diff', diffSource: 'combined-uncommitted' }))
    ).toBe(false)
    expect(
      isBreadcrumbEligibleFile(makeOpenFile({ mode: 'diff', diffSource: 'combined-branch' }))
    ).toBe(false)
    expect(isBreadcrumbEligibleFile(makeOpenFile({ externalSshTargetId: 'ssh-target' }))).toBe(
      false
    )
    expect(isBreadcrumbEligibleFile(makeOpenFile({ terminalArtifactGrantId: 'grant-1' }))).toBe(
      false
    )
    expect(
      isBreadcrumbEligibleFile(
        makeOpenFile({
          filePath: '/repo/ext-link/secret.txt',
          relativePath: '/repo/ext-link/secret.txt'
        })
      )
    ).toBe(false)
    expect(
      isBreadcrumbEligibleFile(
        makeOpenFile({
          filePath: 'C:\\work\\repo\\ext-link\\secret.txt',
          relativePath: 'C:\\work\\repo\\ext-link\\secret.txt'
        })
      )
    ).toBe(false)
    expect(
      isBreadcrumbEligibleFile(makeOpenFile({ worktreeId: FLOATING_TERMINAL_WORKTREE_ID }))
    ).toBe(false)
    expect(isBreadcrumbEligibleFile(makeOpenFile({ readOnly: true, liveTail: true }))).toBe(false)
  })
})

describe('buildBreadcrumbSegments', () => {
  it('splits POSIX paths into clickable segments pointing to each segment parent directory', () => {
    expect(buildBreadcrumbSegments('/repo', '/repo/src/components/Button.tsx')).toEqual([
      {
        name: 'src',
        path: '/repo/src',
        parentDirPath: '/repo',
        isFile: false
      },
      {
        name: 'components',
        path: '/repo/src/components',
        parentDirPath: '/repo/src',
        isFile: false
      },
      {
        name: 'Button.tsx',
        path: '/repo/src/components/Button.tsx',
        parentDirPath: '/repo/src/components',
        isFile: true
      }
    ])
  })

  it('handles files directly inside the workspace root', () => {
    expect(buildBreadcrumbSegments('/repo', '/repo/README.md')).toEqual([
      {
        name: 'README.md',
        path: '/repo/README.md',
        parentDirPath: '/repo',
        isFile: true
      }
    ])
  })

  it('preserves Windows separators across segments', () => {
    expect(buildBreadcrumbSegments('C:\\work\\repo', 'C:\\work\\repo\\src\\index.ts')).toEqual([
      {
        name: 'src',
        path: 'C:\\work\\repo\\src',
        parentDirPath: 'C:\\work\\repo',
        isFile: false
      },
      {
        name: 'index.ts',
        path: 'C:\\work\\repo\\src\\index.ts',
        parentDirPath: 'C:\\work\\repo\\src',
        isFile: true
      }
    ])
  })

  it('returns null for files outside the workspace or missing roots', () => {
    expect(buildBreadcrumbSegments(null, '/repo/README.md')).toBeNull()
    expect(buildBreadcrumbSegments('/repo', '/other/README.md')).toBeNull()
    expect(buildBreadcrumbSegments('/repo', '/repo-other/README.md')).toBeNull()
    expect(buildBreadcrumbSegments('/repo', '/repo')).toBeNull()
    expect(buildBreadcrumbSegments('C:\\work\\repo', 'D:\\other\\file.ts')).toBeNull()
  })
})

describe('getBreadcrumbFileSuffix', () => {
  it('returns mode suffixes for diff, preview, and revision tabs and empty string for normal edit', () => {
    expect(getBreadcrumbFileSuffix(makeOpenFile(), 'Button.tsx')).toBe('')
    expect(
      getBreadcrumbFileSuffix(makeOpenFile({ mode: 'diff', diffSource: 'unstaged' }), 'Button.tsx')
    ).toBe(' (diff)')
    expect(
      getBreadcrumbFileSuffix(makeOpenFile({ mode: 'diff', diffSource: 'staged' }), 'Button.tsx')
    ).toBe(' (staged diff)')
    expect(
      getBreadcrumbFileSuffix(
        makeOpenFile({
          mode: 'diff',
          diffSource: 'commit',
          commitCompare: {
            commitOid: 'abcdef1234567890abcdef1234567890abcdef12',
            parentOid: '1111111111111111111111111111111111111111',
            compareRef: 'abcdef1',
            baseRef: '1111111',
            compareVersion:
              '1111111111111111111111111111111111111111:abcdef1234567890abcdef1234567890abcdef12'
          }
        }),
        'Button.tsx'
      )
    ).toBe(' (abcdef1)')
    expect(
      getBreadcrumbFileSuffix(makeOpenFile({ mode: 'diff', diffSource: 'commit' }), 'Button.tsx')
    ).toBe(' (commit diff)')
    expect(getBreadcrumbFileSuffix(makeOpenFile({ mode: 'markdown-preview' }), 'Button.tsx')).toBe(
      ' (preview)'
    )
    expect(
      getBreadcrumbFileSuffix(
        makeOpenFile({
          gitRevision: {
            oid: '1234567890abcdef',
            path: 'src/components/Button.tsx',
            git: { target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' }
          }
        }),
        'Button.tsx'
      )
    ).toBe(' (1234567)')
  })
})

describe('filterBreadcrumbDirEntries & flattenBreadcrumbTree', () => {
  it('excludes .git and node_modules unless the navigated segment itself matches them', () => {
    const entries = [
      { name: '.git', isDirectory: true, isSymlink: false },
      { name: 'node_modules', isDirectory: true, isSymlink: false },
      { name: 'src', isDirectory: true, isSymlink: false },
      { name: 'README.md', isDirectory: false, isSymlink: false }
    ]

    expect(
      filterBreadcrumbDirEntries(entries, '/repo', '/repo/src').map((entry) => entry.name)
    ).toEqual(['src', 'README.md'])

    expect(
      filterBreadcrumbDirEntries(entries, '/repo', '/repo/node_modules').map((entry) => entry.name)
    ).toEqual(['node_modules', 'src', 'README.md'])
  })

  it('flattens expanded subdirectories, empty/error/load-more rows, and guards against cycles', () => {
    const rootChildren = breadcrumbEntriesToTreeNodes(
      [
        { name: 'src', isDirectory: true, isSymlink: false },
        { name: 'empty', isDirectory: true, isSymlink: false },
        { name: 'broken', isDirectory: true, isSymlink: false },
        { name: 'README.md', isDirectory: false, isSymlink: false }
      ],
      '/repo',
      -1,
      '/repo',
      LOCAL_OWNER,
      '/repo/src'
    )
    const srcChildren = breadcrumbEntriesToTreeNodes(
      [
        { name: 'loop', isDirectory: true, isSymlink: true },
        { name: 'index.ts', isDirectory: false, isSymlink: false }
      ],
      '/repo/src',
      0,
      '/repo',
      LOCAL_OWNER,
      '/repo/src'
    )
    // Simulate a symlink child whose path points back to an already-visited ancestor.
    srcChildren[0] = { ...srcChildren[0], path: '/repo' }

    const dirCache: Record<string, BreadcrumbTreeDirState> = {
      '/repo': {
        children: rootChildren,
        loading: false,
        more: { after: { name: 'README.md', isDirectory: false } }
      },
      '/repo/src': { children: srcChildren, loading: false },
      '/repo/empty': { children: [], loading: false },
      '/repo/broken': { children: [], loading: false, error: 'Permission denied' }
    }
    const expanded = new Set(['/repo/src', '/repo/empty', '/repo/broken', '/repo'])

    const rows = flattenBreadcrumbTree('/repo', dirCache, expanded)
    expect(
      rows.map((row) =>
        row.kind === 'node'
          ? `${row.node.depth}:${row.node.name}`
          : `${row.kind}:${row.depth}:${row.dirPath}`
      )
    ).toEqual([
      '0:src',
      '1:loop',
      '1:index.ts',
      '0:empty',
      'empty:1:/repo/empty',
      '0:broken',
      'error:1:/repo/broken',
      '0:README.md',
      'load-more:0:/repo'
    ])

    expect(findBreadcrumbRowIndexByPath(rows, '/repo/src/index.ts')).toBe(2)
    expect(findBreadcrumbRowIndexByPath(rows, '/repo/missing.ts')).toBe(-1)
  })

  it('matches Windows paths case-insensitively when locating the active row', () => {
    const children = breadcrumbEntriesToTreeNodes(
      [{ name: 'Index.ts', isDirectory: false, isSymlink: false }],
      'C:\\Work\\Repo',
      -1,
      'C:\\Work\\Repo',
      LOCAL_OWNER,
      'C:\\Work\\Repo\\Index.ts'
    )
    const rows = flattenBreadcrumbTree(
      'C:\\Work\\Repo',
      { 'C:\\Work\\Repo': { children, loading: false } },
      new Set()
    )
    expect(findBreadcrumbRowIndexByPath(rows, 'c:/work/repo/index.ts')).toBe(0)
  })
})
