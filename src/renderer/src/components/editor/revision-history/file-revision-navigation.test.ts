import { describe, expect, it } from 'vitest'
import type {
  GitHistoryItem,
  GitHistoryResult
} from '../../../../../shared/git/history/git-history-types'
import { scanAncestryNewerCommit, scanNewerCommit } from './file-revision-navigation'

function item(id: string): GitHistoryItem {
  return { id, parentIds: [], subject: id, message: id }
}

/**
 * A host that pages `ids` `size` at a time, echoing `skip` unless it predates paging. A followed
 * history (`truncatesAt`) lists only that many commits and ends there.
 */
function pager(ids: string[], size: number, { echoSkip = true, truncatesAt = Infinity } = {}) {
  const requests: number[] = []
  const listed = ids.slice(0, truncatesAt)
  const readPage = async (skip: number): Promise<GitHistoryResult> => {
    requests.push(skip)
    const start = echoSkip ? skip : 0
    return {
      items: listed.slice(start, start + size).map(item),
      hasMore: start + size < listed.length,
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      limit: size,
      ...(echoSkip ? { skip } : {})
    }
  }
  return { readPage, requests }
}

describe('scanNewerCommit', () => {
  it('finds the newer commit across page boundaries', async () => {
    const { readPage, requests } = pager(['e', 'd', 'c', 'b', 'a'], 2)
    expect(await scanNewerCommit(readPage, 'b', { cap: 100 })).toEqual({
      kind: 'found',
      newer: item('c')
    })
    expect(requests).toEqual([0, 2])
  })

  it('reports the newest commit as having nothing newer', async () => {
    const { readPage } = pager(['c', 'b', 'a'], 2)
    expect(await scanNewerCommit(readPage, 'c', { cap: 100 })).toEqual({
      kind: 'found',
      newer: null
    })
  })

  it('tells a commit missing from the whole history from one past the cap', async () => {
    expect(await scanNewerCommit(pager(['c', 'b', 'a'], 2).readPage, 'z', { cap: 100 })).toEqual({
      kind: 'offBranch'
    })
    const capped = pager(['e', 'd', 'c', 'b', 'a'], 2)
    expect(await scanNewerCommit(capped.readPage, 'a', { cap: 4 })).toEqual({ kind: 'limit' })
    expect(capped.requests).toEqual([0, 2])
  })

  it('treats the end of a truncated followed history as the cap', async () => {
    const { readPage } = pager(['e', 'd', 'c', 'b', 'a'], 2, { truncatesAt: 4 })
    expect(await scanNewerCommit(readPage, 'a', { cap: 100, truncatesAt: 4 })).toEqual({
      kind: 'limit'
    })
    const short = pager(['c', 'b'], 2, { truncatesAt: 4 })
    expect(await scanNewerCommit(short.readPage, 'z', { cap: 100, truncatesAt: 4 })).toEqual({
      kind: 'offBranch'
    })
  })

  it('stops after one page from a host that ignores skip', async () => {
    const { readPage, requests } = pager(['c', 'b', 'a'], 2, { echoSkip: false })
    expect(await scanNewerCommit(readPage, 'a', { cap: 100 })).toEqual({ kind: 'limit' })
    expect(requests).toEqual([0])
  })

  it('gives up when the pinned history is gone', async () => {
    const readPage = async (): Promise<GitHistoryResult> => ({
      items: [],
      hasMore: false,
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      limit: 2,
      historyChanged: true
    })
    expect(await scanNewerCommit(readPage, 'a', { cap: 100 })).toEqual({ kind: 'limit' })
  })
})

describe('scanAncestryNewerCommit', () => {
  it('returns the oldest commit across pages on the ancestry path', async () => {
    const { readPage, requests } = pager(['e', 'd', 'c'], 2)
    expect(await scanAncestryNewerCommit(readPage, async () => false, { cap: 100 })).toEqual({
      kind: 'found',
      newer: item('c')
    })
    expect(requests).toEqual([0, 2])
  })

  it('uses isAncestor to distinguish newest on HEAD from off-branch when the chain is empty', async () => {
    const empty = pager([], 2)
    expect(await scanAncestryNewerCommit(empty.readPage, async () => true, { cap: 100 })).toEqual({
      kind: 'found',
      newer: null
    })
    expect(await scanAncestryNewerCommit(empty.readPage, async () => false, { cap: 100 })).toEqual({
      kind: 'offBranch'
    })
  })

  it('reports limit when the ancestry chain hits the cap, follow truncation, or non-paging host', async () => {
    const capped = pager(['e', 'd', 'c', 'b', 'a'], 2)
    expect(await scanAncestryNewerCommit(capped.readPage, async () => true, { cap: 4 })).toEqual({
      kind: 'limit'
    })
    const truncated = pager(['e', 'd', 'c', 'b', 'a'], 2, { truncatesAt: 4 })
    expect(
      await scanAncestryNewerCommit(truncated.readPage, async () => true, {
        cap: 100,
        truncatesAt: 4
      })
    ).toEqual({ kind: 'limit' })
    const noSkip = pager(['c', 'b', 'a'], 2, { echoSkip: false })
    expect(await scanAncestryNewerCommit(noSkip.readPage, async () => true, { cap: 100 })).toEqual({
      kind: 'limit'
    })
  })
})
