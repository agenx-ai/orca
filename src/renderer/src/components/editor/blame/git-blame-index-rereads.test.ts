import { afterEach, expect, it, vi } from 'vitest'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import {
  publishUnchangedGitStatusRead,
  type GitStatusReadHost
} from '@/store/slices/editor/git/unchanged-git-status-reads'
import { subscribeGitBlameIndexRereads } from './git-blame-index-rereads'
import type { GitBlameTarget } from './git-blame-target'

const store = vi.hoisted((): { gitStatusByWorktree: Record<string, GitStatusEntry[]> } => ({
  gitStatusByWorktree: {}
}))
vi.mock('@/store/index', () => ({ useAppStore: { getState: () => store } }))

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop()
  }
})

const HOST_A: GitStatusReadHost = {
  target: { kind: 'environment', environmentId: 'env-a' },
  connectionId: null
}
const HOST_B: GitStatusReadHost = {
  target: { kind: 'environment', environmentId: 'env-b' },
  connectionId: null
}
const TARGET: GitBlameTarget = {
  git: { target: HOST_A.target, worktreeId: 'wt', worktreePath: '/repo' },
  relativePath: 'a.ts'
}

function deferredLoads() {
  const pending: (() => void)[] = []
  const load = vi.fn(
    (_reason: 'focus' | 'status') =>
      new Promise<void>((resolve) => {
        pending.push(resolve)
      })
  )
  return { load, finishNext: () => pending.shift()?.() }
}

store.gitStatusByWorktree = {
  wt: [{ path: 'a.ts', status: 'modified', area: 'staged', added: 1, removed: 1 }]
}

it('reloads only for a read on the target host, one at a time with one queued follow-up', async () => {
  const { load, finishNext } = deferredLoads()
  stops.push(
    subscribeGitBlameIndexRereads(
      () => true,
      () => ({ target: TARGET, loadOwed: false }),
      load
    )
  )

  publishUnchangedGitStatusRead('wt', HOST_B)
  expect(load).not.toHaveBeenCalled()

  publishUnchangedGitStatusRead('wt', HOST_A)
  publishUnchangedGitStatusRead('wt', HOST_A)
  publishUnchangedGitStatusRead('wt', HOST_A)
  expect(load).toHaveBeenCalledTimes(1)

  finishNext()
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2))
  finishNext()
  await Promise.resolve()
  await Promise.resolve()
  expect(load).toHaveBeenCalledTimes(2)
})

it('asks for an owed load the way a focus return does', () => {
  const { load } = deferredLoads()
  let loadOwed = true
  stops.push(
    subscribeGitBlameIndexRereads(
      () => true,
      () => ({ target: TARGET, loadOwed }),
      load
    )
  )
  publishUnchangedGitStatusRead('wt', HOST_A)
  expect(load).toHaveBeenLastCalledWith('status')

  loadOwed = false
  stops.splice(0).forEach((stop) => stop())
  stops.push(
    subscribeGitBlameIndexRereads(
      () => true,
      () => ({ target: TARGET, loadOwed }),
      load
    )
  )
  publishUnchangedGitStatusRead('wt', HOST_A)
  expect(load).toHaveBeenLastCalledWith('focus')
})
