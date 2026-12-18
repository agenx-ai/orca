import { describe, expect, it, vi } from 'vitest'
import type {
  GitHistoryItemRef,
  GitHistoryOptions,
  GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import { readScmUnpushedRange, scmUnpushedBaseRef } from './scm-unpushed-range'

const branch: GitHistoryItemRef = {
  id: 'refs/heads/feature',
  name: 'feature',
  category: 'branches'
}

function range(items: string[], extra: Partial<GitHistoryResult> = {}): GitHistoryResult {
  return {
    items: items.map((id) => ({ id, parentIds: [], subject: id, message: id })),
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 200,
    ...extra
  }
}

describe('SCM unpublished ranges', () => {
  it('uses a local upstream full ref name even when its short name is disambiguated', () => {
    expect(
      scmUnpushedBaseRef(
        {
          ...branch,
          upstream: {
            name: 'heads/main',
            remote: '.',
            remoteRef: 'refs/heads/main',
            ahead: 1,
            behind: 0
          }
        },
        { current: 'feature', branches: ['feature', 'master', 'main'] }
      )
    ).toBe('refs/heads/main')
  })

  it('uses the highest-ranked default branch and prefers its upstream', () => {
    expect(
      scmUnpushedBaseRef(branch, {
        current: 'feature',
        branches: ['development', 'develop', 'default', 'main', 'feature', 'master'],
        upstreams: { master: { name: 'origin/primary', ahead: 0, behind: 1 } }
      })
    ).toBe('refs/remotes/origin/primary')
    expect(
      scmUnpushedBaseRef(branch, {
        current: 'feature',
        branches: ['feature', 'develop', 'default', 'development']
      })
    ).toBe('refs/heads/default')
  })

  it('does not fall back to a default branch when the upstream is gone', () => {
    const local = { current: 'feature', branches: ['feature', 'master'] }
    const gone = { name: 'origin/feature', gone: true as const, ahead: 0, behind: 0 }
    expect(scmUnpushedBaseRef({ ...branch, upstream: gone }, local)).toBeNull()
    expect(scmUnpushedBaseRef(branch, { ...local, upstreams: { master: gone } })).toBeNull()
  })

  it('reuses a truncated range without inferring unpublished commits past it', async () => {
    const fetch = vi.fn(async (_options: GitHistoryOptions) =>
      range(['tip', 'confirmed'], { hasMore: true })
    )
    const get = () => readScmUnpushedRange('folder-repo-a', 'base', 'tip', true, fetch)
    const initial = await get()
    expect([...initial]).toEqual(['tip', 'confirmed'])
    expect((await get()).has('only-on-later-page')).toBe(false)
    expect(fetch.mock.calls).toEqual([
      [{ refs: ['tip'], branchOnly: true, baseRef: 'base', limit: 200 }]
    ])
    await readScmUnpushedRange('folder-repo-a', 'new-base', 'tip', true, fetch)
    await readScmUnpushedRange('folder-repo-b', 'base', 'tip', true, fetch)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('discards a legacy HEAD range if the branch changed during the read', async () => {
    const read = vi.fn(async () =>
      range(['wrong-tip'], { currentRef: { ...branch, revision: 'wrong-tip' } })
    )
    const ids = await readScmUnpushedRange('legacy', 'base', 'old-tip', false, read)
    expect([...ids]).toEqual([])
  })
})
