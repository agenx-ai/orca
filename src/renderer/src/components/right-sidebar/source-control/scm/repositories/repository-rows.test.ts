import { describe, expect, it } from 'vitest'
import type { FolderNestedRepo } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import type { ScmRepo } from '../repos/scm-repo-types'
import {
  buildRepositoryRows,
  repositoryClickMode,
  repositoryDescription,
  repositoryRowKey,
  type RepositoryRepoRow,
  type RepositoryRow
} from './repository-rows'

function repo(args: {
  key: string
  name: string
  relativePath: string
  discoveryIndex: number
  parentKey?: string
  nested?: Partial<FolderNestedRepo>
}): ScmRepo {
  return {
    key: args.key,
    origin: 'nested',
    kind: args.parentKey ? 'submodule' : 'repository',
    scope: null,
    worktreeId: `nested:${args.key}`,
    worktreePath: `/work/${args.relativePath}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name: args.name,
    pathLabel: args.relativePath,
    hostLabel: null,
    parentKey: args.parentKey ?? null,
    discoveryIndex: args.discoveryIndex,
    supportsHostedReview: false,
    nested: {
      relativePath: args.relativePath,
      displayName: args.name,
      depth: args.relativePath.split('/').length,
      branch: 'main',
      ...args.nested
    },
    initialBranch: 'main'
  }
}

// Discovery order differs from name and path order on purpose.
const repos = [
  repo({ key: 'zeta', name: 'zeta', relativePath: 'a/zeta', discoveryIndex: 0 }),
  repo({
    key: 'app',
    name: 'app',
    relativePath: 'z/app',
    discoveryIndex: 1,
    nested: { hasSubmodules: true, uninitializedSubmodules: ['z/app/libs/pending'] }
  }),
  repo({ key: 'core', name: 'core', relativePath: 'm/core', discoveryIndex: 2 }),
  repo({
    key: 'app-core',
    name: 'core',
    relativePath: 'z/app/libs/core',
    discoveryIndex: 3,
    parentKey: 'app'
  })
]

function summarize(rows: readonly RepositoryRow[]): string[] {
  return rows.map((row) =>
    row.kind === 'repo'
      ? `${'  '.repeat(row.depth)}${row.key}${row.description ? ` (${row.description})` : ''}`
      : `${'  '.repeat(row.depth)}~${row.relativePath}`
  )
}

describe('buildRepositoryRows', () => {
  it('keeps the root checkout first when sorting by name', () => {
    const root = repo({ key: 'root', name: 'z-root', relativePath: '.', discoveryIndex: 0 })
    const child = repo({
      key: 'child',
      name: 'a-child',
      relativePath: 'a-child',
      discoveryIndex: 1
    })
    expect(summarize(buildRepositoryRows([root, child], 'name', {}))).toEqual(['root', 'child'])
  })

  it('keeps discovery order with submodules and uninitialized submodules under their parent', () => {
    expect(summarize(buildRepositoryRows(repos, 'discovery', {}))).toEqual([
      'zeta',
      'app',
      '  app-core (z/app/libs)',
      '  ~z/app/libs/pending',
      'core (m)'
    ])
  })

  it('sorts each level by name', () => {
    expect(summarize(buildRepositoryRows(repos, 'name', {}))).toEqual([
      'app',
      '  app-core (z/app/libs)',
      '  ~z/app/libs/pending',
      'core (m)',
      'zeta'
    ])
  })

  it('sorts each level by path', () => {
    expect(summarize(buildRepositoryRows(repos, 'path', {}))).toEqual([
      'zeta',
      'core (m)',
      'app',
      '  app-core (z/app/libs)',
      '  ~z/app/libs/pending'
    ])
  })

  it('breaks name ties by path, not discovery order', () => {
    const twins = [
      repo({ key: 'late', name: 'core', relativePath: 'm/core', discoveryIndex: 0 }),
      repo({ key: 'early', name: 'core', relativePath: 'b/core', discoveryIndex: 1 })
    ]
    expect(summarize(buildRepositoryRows(twins, 'name', {}))).toEqual(['early (b)', 'late (m)'])
  })

  it('hides the subtree of a collapsed parent', () => {
    const rows = buildRepositoryRows(repos, 'discovery', { app: false })
    expect(summarize(rows)).toEqual(['zeta', 'app', 'core (m)'])
    expect(rows[1]).toMatchObject({ expandable: true, expanded: false })
  })

  it('collapses a parent whose children are all uninitialized submodules until expanded', () => {
    const parent = repo({
      key: 'p',
      name: 'p',
      relativePath: 'p',
      discoveryIndex: 0,
      nested: { uninitializedSubmodules: ['p/a', 'p/b'] }
    })
    const collapsed = buildRepositoryRows([parent], 'discovery', {})
    expect(collapsed[0]).toMatchObject({ expandable: true, expanded: false })
    expect(summarize(collapsed)).toEqual(['p'])
    expect(summarize(buildRepositoryRows([parent], 'discovery', { p: true }))).toEqual([
      'p',
      '  ~p/a',
      '  ~p/b'
    ])
  })
})

describe('repositoryDescription', () => {
  it('names the parent folder relative to the scan, or the scanned folder itself', () => {
    expect(repositoryDescription(repos[3]!)).toBe('z/app/libs')
    expect(
      repositoryDescription(repo({ key: 'a', name: 'a', relativePath: 'a', discoveryIndex: 0 }))
    ).toBe('work')
  })

  it('shortens an absolute parent to its last two folders', () => {
    expect(repositoryDescription({ nested: null, worktreePath: '/home/me/src/work/app' })).toBe(
      '…/src/work'
    )
    expect(repositoryDescription({ nested: null, worktreePath: 'C:\\code\\app' })).toBe('C:/code')
  })
})

describe('repository selection input', () => {
  const rows = buildRepositoryRows(repos, 'discovery', {}).filter(
    (row): row is RepositoryRepoRow => row.kind === 'repo'
  )
  const plain = { shift: false, primary: false }

  it('maps click modifiers to selection modes per platform', () => {
    const ctrl = { shiftKey: false, ctrlKey: true, metaKey: false }
    expect(repositoryClickMode(ctrl, false)).toBe('toggle')
    expect(repositoryClickMode(ctrl, true)).toBe('single')
    expect(repositoryClickMode({ shiftKey: true, ctrlKey: false, metaKey: false }, true)).toBe(
      'range'
    )
  })

  it('moves focus, extends with Shift and selects with Space', () => {
    expect(repositoryRowKey('ArrowDown', plain, rows, 3)).toEqual({
      kind: 'focus',
      index: 3,
      select: null
    })
    expect(repositoryRowKey('ArrowUp', { shift: true, primary: false }, rows, 2)).toEqual({
      kind: 'focus',
      index: 1,
      select: 'range'
    })
    expect(repositoryRowKey(' ', { shift: false, primary: true }, rows, 0)).toEqual({
      kind: 'select',
      mode: 'toggle'
    })
  })

  it('steps right only into a focusable child', () => {
    expect(repositoryRowKey('ArrowRight', plain, rows, 1)).toEqual({
      kind: 'focus',
      index: 2,
      select: null
    })
    // `lone` has only an uninitialized submodule below it, which takes no focus.
    const lone = buildRepositoryRows(
      [
        repo({
          key: 'lone',
          name: 'lone',
          relativePath: 'lone',
          discoveryIndex: 0,
          nested: { uninitializedSubmodules: ['lone/pending'] }
        }),
        repo({ key: 'next', name: 'next', relativePath: 'next', discoveryIndex: 1 })
      ],
      'discovery',
      { lone: true }
    ).filter((row): row is RepositoryRepoRow => row.kind === 'repo')
    expect(repositoryRowKey('ArrowRight', plain, lone, 0)).toBeNull()
  })

  it('collapses a parent and steps from a child to its parent', () => {
    expect(repositoryRowKey('ArrowLeft', plain, rows, 1)).toEqual({
      kind: 'expand',
      expanded: false
    })
    expect(repositoryRowKey('ArrowLeft', plain, rows, 2)).toEqual({
      kind: 'focus',
      index: 1,
      select: null
    })
  })
})
