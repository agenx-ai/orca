import { describe, expect, it } from 'vitest'
import type {
  GitBranchUpstream,
  GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import { incomingSnapshot } from './commits-incoming-snapshot'

function history(head: string, upstream: string, branch = 'main'): GitHistoryResult {
  return {
    items: [],
    hasIncomingChanges: true,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50,
    currentRef: { id: `refs/heads/${branch}`, name: branch, revision: head, category: 'branches' },
    remoteRef: {
      id: 'refs/remotes/origin/main',
      name: 'origin/main',
      revision: upstream,
      category: 'remote branches'
    }
  }
}

const upstream: GitBranchUpstream = { name: 'origin/main', ahead: 0, behind: 3, remote: 'origin' }

describe('incomingSnapshot', () => {
  it('pairs the count with the range once both reads answer for the same refs', () => {
    expect(
      incomingSnapshot({
        current: 'main',
        upstream,
        upstreamSettled: true,
        result: history('h1', 'u2'),
        historySettled: true
      })
    ).toEqual({ behind: 3, remote: 'origin', upstreamOid: 'u2', headOid: 'h1' })
  })

  it('holds while either read is still answering for older refs or failed', () => {
    const base = { current: 'main', upstream, result: history('h1', 'u1') }
    expect(
      incomingSnapshot({ ...base, upstreamSettled: true, historySettled: false })
    ).toBeUndefined()
    expect(
      incomingSnapshot({ ...base, upstreamSettled: false, historySettled: true })
    ).toBeUndefined()
  })

  it('shows nothing when the reads name different branches or nothing is incoming', () => {
    const settled = { upstreamSettled: true, historySettled: true }
    expect(
      incomingSnapshot({ ...settled, current: 'feature', upstream, result: history('h1', 'u1') })
    ).toBeNull()
    expect(
      incomingSnapshot({
        ...settled,
        current: 'main',
        upstream: { ...upstream, name: 'fork/main' },
        result: history('h1', 'u1')
      })
    ).toBeNull()
    expect(
      incomingSnapshot({
        ...settled,
        current: 'main',
        upstream: { ...upstream, behind: 0 },
        result: history('h1', 'u1')
      })
    ).toBeNull()
  })
})
