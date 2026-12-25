import { describe, expect, it } from 'vitest'
import type {
  GitHistoryItem,
  GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import {
  appendCommitsPage,
  loadCommitsPages,
  unpushedCommitIds,
  type CommitsPageFetch,
  type CommitsPageRequest
} from './commits-history-pages'

function commit(id: string, parentIds: string[]): GitHistoryItem {
  return { id, parentIds, subject: id, message: id }
}

function page(items: GitHistoryItem[], extra: Partial<GitHistoryResult> = {}): GitHistoryResult {
  return {
    items,
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50,
    ...extra
  }
}

const remote = (revision: string) => ({
  id: 'refs/remotes/origin/main',
  name: 'origin/main',
  revision
})

describe('unpushedCommitIds', () => {
  const linear = [commit('c3', ['c2']), commit('c2', ['c1']), commit('c1', [])]

  it('marks nothing without an upstream', () => {
    expect([...unpushedCommitIds(page(linear))]).toEqual([])
  })

  it('marks commits above the merge base with the upstream', () => {
    expect([
      ...unpushedCommitIds(page(linear, { remoteRef: remote('c2'), mergeBase: 'c2' }))
    ]).toEqual(['c3'])
  })

  it('marks nothing when HEAD is level with the upstream', () => {
    expect([...unpushedCommitIds(page(linear, { remoteRef: remote('c3') }))]).toEqual([])
  })

  it('marks a merged side branch the upstream lacks', () => {
    const items = [
      commit('m', ['a2', 'b1']),
      commit('a2', ['a1']),
      commit('b1', ['a1']),
      commit('a1', [])
    ]
    expect([
      ...unpushedCommitIds(page(items, { remoteRef: remote('a2'), mergeBase: 'a2' }))
    ]).toEqual(['m', 'b1'])
  })

  it('marks every shown commit while the merge base is on a later page', () => {
    expect([
      ...unpushedCommitIds(page(linear.slice(0, 2), { remoteRef: remote('c1'), mergeBase: 'c1' }))
    ]).toEqual(['c3', 'c2'])
  })

  it('counts both sides of a criss-cross merge as pushed from every merge base', () => {
    const items = [
      commit('mx', ['x1', 'y1']),
      commit('x1', ['b']),
      commit('y1', ['b']),
      commit('b', [])
    ]
    expect([
      ...unpushedCommitIds(
        page(items, { remoteRef: remote('my'), mergeBase: 'x1', mergeBases: ['x1', 'y1'] })
      )
    ]).toEqual(['mx'])
    // Hosts sending one merge base keep the old walk from it.
    expect([
      ...unpushedCommitIds(page(items, { remoteRef: remote('my'), mergeBase: 'x1' }))
    ]).toEqual(['mx', 'y1'])
  })
})

describe('appendCommitsPage', () => {
  it('appends the next page without repeating shown commits', () => {
    const first = page([commit('c3', ['c2']), commit('c2', ['c1'])], { hasMore: true })
    const next = page([commit('c2', ['c1']), commit('c1', [])], { hasMore: false })
    const merged = appendCommitsPage(first, next)
    expect(merged.items.map((item) => item.id)).toEqual(['c3', 'c2', 'c1'])
    expect(merged.hasMore).toBe(false)
  })
})

/** A paging host over `commits` newest first; a token pins the snapshot it was issued for. */
function fakeHost(
  commits: string[],
  { echoSkip = true }: { echoSkip?: boolean } = {}
): {
  fetch: CommitsPageFetch
  requests: CommitsPageRequest[]
  rewrite: (next: string[]) => void
} {
  let history = commits
  let snapshot = 1
  const requests: CommitsPageRequest[] = []
  const fetch: CommitsPageFetch = async (request) => {
    requests.push(request)
    const token = `t${snapshot}`
    if (request.historyToken !== undefined && request.historyToken !== token) {
      return page([], { historyChanged: true })
    }
    const start = echoSkip ? request.skip : 0
    const items = history
      .slice(start, start + request.limit)
      .map((id, index) => commit(id, [history[start + index + 1]].filter(Boolean)))
    return page(items, {
      hasMore: start + request.limit < history.length,
      limit: request.limit,
      historyToken: token,
      ...(echoSkip ? { skip: request.skip } : {})
    })
  }
  return {
    fetch,
    requests,
    rewrite: (next) => {
      history = next
      snapshot += 1
    }
  }
}

const ids = (prefix: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}${index}`)

describe('loadCommitsPages', () => {
  it('pins later pages to the snapshot of the first', async () => {
    const host = fakeHost(ids('a', 120))
    const first = await loadCommitsPages(host.fetch, null, 50)
    const more = await loadCommitsPages(host.fetch, first, 100)
    expect(host.requests).toEqual([
      { refs: 'head', limit: 50, skip: 0 },
      { refs: 'head', limit: 50, skip: 50, historyToken: 't1' }
    ])
    expect(more?.items.map((item) => item.id)).toEqual(ids('a', 100))
    expect(more?.hasMore).toBe(true)
  })

  it('reloads a changed history instead of appending to the old one', async () => {
    const host = fakeHost(ids('a', 120))
    const first = await loadCommitsPages(host.fetch, null, 50)
    host.rewrite(ids('b', 120))
    const more = await loadCommitsPages(host.fetch, first, 100)
    expect(host.requests.slice(1)).toEqual([
      { refs: 'head', limit: 50, skip: 50, historyToken: 't1' },
      { refs: 'head', limit: 100, skip: 0 }
    ])
    expect(more?.items.map((item) => item.id)).toEqual(ids('b', 100))
  })

  it('fails when the history changes again while reloading', async () => {
    const host = fakeHost(ids('a', 120))
    const first = await loadCommitsPages(host.fetch, null, 50)
    const changing: CommitsPageFetch = async (request) => {
      host.rewrite(ids('c', 120))
      return host.fetch({ ...request, historyToken: request.historyToken ?? 'stale' })
    }
    await expect(loadCommitsPages(changing, first, 100)).rejects.toThrow()
  })

  it('restores a deep list page by page on one snapshot', async () => {
    const host = fakeHost(ids('a', 1000))
    const restored = await loadCommitsPages(host.fetch, null, 450)
    expect(host.requests).toEqual([
      { refs: 'head', limit: 200, skip: 0 },
      { refs: 'head', limit: 200, skip: 200, historyToken: 't1' },
      { refs: 'head', limit: 50, skip: 400, historyToken: 't1' }
    ])
    expect(restored?.items).toHaveLength(450)
    expect(restored?.hasMore).toBe(true)
  })

  it('stops restoring at the end of the history', async () => {
    const host = fakeHost(ids('a', 260))
    const restored = await loadCommitsPages(host.fetch, null, 450)
    expect(host.requests).toHaveLength(2)
    expect(restored?.items).toHaveLength(260)
    expect(restored?.hasMore).toBe(false)
  })

  it('stops paging on hosts that do not echo skip', async () => {
    const host = fakeHost(ids('a', 1000), { echoSkip: false })
    const first = await loadCommitsPages(host.fetch, null, 450)
    expect(host.requests).toHaveLength(1)
    expect(first?.items).toHaveLength(200)
    expect(first?.hasMore).toBe(false)
  })

  it('drops pages that arrive after the load was superseded', async () => {
    const host = fakeHost(ids('a', 120))
    expect(await loadCommitsPages(host.fetch, null, 50, () => false)).toBeNull()
  })
})
