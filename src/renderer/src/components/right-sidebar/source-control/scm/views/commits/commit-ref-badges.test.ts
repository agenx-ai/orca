import { describe, expect, it } from 'vitest'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import { dedupeRemoteTrackingRefs } from './commit-ref-badges'

function local(name: string): GitHistoryItemRef {
  return { id: `refs/heads/${name}`, name, category: 'branches' }
}

function remote(name: string): GitHistoryItemRef {
  return { id: `refs/remotes/${name}`, name, category: 'remote branches' }
}

describe('Commits row ref badges', () => {
  it('hides the sole origin/main badge beside main on the same commit', () => {
    const tag: GitHistoryItemRef = { id: 'refs/tags/v1', name: 'v1', category: 'tags' }
    const refs = [local('main'), remote('origin/main'), tag]

    expect(dedupeRemoteTrackingRefs(refs).map((ref) => ref.name)).toEqual(['main', 'v1'])
    expect(refs.map((ref) => ref.name)).toEqual(['main', 'origin/main', 'v1'])
  })

  it('keeps main and origin/main on different commits', () => {
    const rows = [[local('main')], [remote('origin/main')]]

    expect(rows.map((refs) => dedupeRemoteTrackingRefs(refs).map((ref) => ref.name))).toEqual([
      ['main'],
      ['origin/main']
    ])
  })

  it('keeps multiple matching remotes on the same commit', () => {
    const refs = [local('main'), remote('origin/main'), remote('upstream/main')]

    expect(dedupeRemoteTrackingRefs(refs).map((ref) => ref.name)).toEqual([
      'main',
      'origin/main',
      'upstream/main'
    ])
  })

  it('keeps a remote badge with an ambiguous slash boundary', () => {
    const refs = [local('bar/main'), remote('foo/bar/main')]

    expect(dedupeRemoteTrackingRefs(refs).map((ref) => ref.name)).toEqual([
      'bar/main',
      'foo/bar/main'
    ])
  })
})
