import { afterEach, expect, it, vi } from 'vitest'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import { createInputIdentity } from '../../../../../shared/git/status/git-status-line-stats-snapshot'
import { GIT_STATUS_INDEX_OID_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  compatibilityEntry,
  runtimeCompatibilityChecks
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import {
  publishUnchangedGitStatusRead,
  type GitStatusReadHost
} from '@/store/slices/editor/git/unchanged-git-status-reads'
import { areGitStatusEntriesEqual } from '@/store/slices/editor/git/git-status-reconciliation'
import type { AppState } from '@/store/types'
import {
  needsUnchangedGitBlameIndexReread,
  subscribeGitBlameIndexRereads
} from './git-blame-index-rereads'
import { didGitBlameIndexStatusChange, type GitBlameTarget } from './git-blame-target'

const store = vi.hoisted((): { gitStatusByWorktree: Record<string, GitStatusEntry[]> } => ({
  gitStatusByWorktree: {}
}))
vi.mock('@/store/index', () => ({ useAppStore: { getState: () => store } }))

const stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop()
  }
  runtimeCompatibilityChecks.clear()
  store.gitStatusByWorktree = {
    wt: [{ path: 'a.ts', status: 'modified', area: 'staged', added: 1, removed: 1 }]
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

it('skips unchanged-read blame reloads when host supports indexOid and staged row carries it', () => {
  const { load } = deferredLoads()
  runtimeCompatibilityChecks.set(
    'env-a',
    compatibilityEntry({
      runtimeId: 'env-a',
      rendererGraphEpoch: 1,
      graphStatus: 'ready',
      authoritativeWindowId: 0,
      liveTabCount: 0,
      liveLeafCount: 0,
      capabilities: [GIT_STATUS_INDEX_OID_RUNTIME_CAPABILITY]
    })
  )
  store.gitStatusByWorktree = {
    wt: [
      { path: 'a.ts', status: 'modified', area: 'staged', indexOid: 'aaa111', added: 1, removed: 1 }
    ]
  }
  stops.push(
    subscribeGitBlameIndexRereads(
      () => true,
      () => ({ target: TARGET, loadOwed: false }),
      load
    )
  )

  publishUnchangedGitStatusRead('wt', HOST_A)
  expect(load).not.toHaveBeenCalled()

  // Falls back when the host omits indexOid on the staged row or has an unresolved conflict.
  store.gitStatusByWorktree = {
    wt: [
      {
        path: 'a.ts',
        status: 'modified',
        area: 'unstaged',
        conflictStatus: 'unresolved',
        conflictKind: 'both_modified',
        conflictStatusSource: 'git'
      }
    ]
  }
  publishUnchangedGitStatusRead('wt', HOST_A)
  expect(load).toHaveBeenCalledTimes(1)
})

it('skips unchanged-read blame reloads on local hosts when staged row carries indexOid', () => {
  const { load } = deferredLoads()
  const localHost: GitStatusReadHost = { target: { kind: 'local' }, connectionId: null }
  const localTarget: GitBlameTarget = {
    git: { target: { kind: 'local' }, worktreeId: 'wt', worktreePath: '/repo' },
    relativePath: 'a.ts'
  }
  store.gitStatusByWorktree = {
    wt: [
      { path: 'a.ts', status: 'modified', area: 'staged', indexOid: 'bbb222', added: 1, removed: 0 }
    ]
  }
  stops.push(
    subscribeGitBlameIndexRereads(
      () => true,
      () => ({ target: localTarget, loadOwed: false }),
      load
    )
  )

  publishUnchangedGitStatusRead('wt', localHost)
  expect(load).not.toHaveBeenCalled()
  expect(
    needsUnchangedGitBlameIndexReread(
      [{ path: 'a.ts', status: 'modified', area: 'staged', indexOid: 'bbb222' }],
      'a.ts',
      false
    )
  ).toBe(true)
})

it('recomputes staged blame only when target indexOid changes or host lacks indexOid', () => {
  const stateOf = (
    gitStatusByWorktree: Record<string, GitStatusEntry[]>
  ): Pick<AppState, 'gitStatusByWorktree'> => ({ gitStatusByWorktree })

  const base: GitStatusEntry[] = [
    { path: 'a.ts', status: 'modified', area: 'staged', indexOid: '1111', added: 1, removed: 1 }
  ]
  // Unrelated file changes while a.ts keeps the same indexOid -> no reload.
  expect(
    didGitBlameIndexStatusChange(
      stateOf({
        wt: [...base, { path: 'b.ts', status: 'modified', area: 'unstaged' }]
      }),
      stateOf({ wt: base }),
      TARGET
    )
  ).toBe(false)

  // Staged blob OID changes even with identical line counts -> reload.
  expect(
    didGitBlameIndexStatusChange(
      stateOf({
        wt: [
          {
            path: 'a.ts',
            status: 'modified',
            area: 'staged',
            indexOid: '2222',
            added: 1,
            removed: 1
          }
        ]
      }),
      stateOf({ wt: base }),
      TARGET
    )
  ).toBe(true)

  // Older orcad without indexOid preserves reload fallback when status array updates.
  expect(
    didGitBlameIndexStatusChange(
      stateOf({
        wt: [{ path: 'a.ts', status: 'modified', area: 'staged', added: 1, removed: 1 }]
      }),
      stateOf({
        wt: [{ path: 'a.ts', status: 'modified', area: 'staged', added: 1, removed: 1 }]
      }),
      TARGET
    )
  ).toBe(true)
})

it('detects staged indexOid changes in areGitStatusEntriesEqual and createInputIdentity', () => {
  const a: GitStatusEntry[] = [
    { path: 'a.ts', status: 'modified', area: 'staged', indexOid: '1111', added: 1, removed: 1 }
  ]
  const bSame: GitStatusEntry[] = [
    { path: 'a.ts', status: 'modified', area: 'staged', indexOid: '1111', added: 1, removed: 1 }
  ]
  const bChanged: GitStatusEntry[] = [
    { path: 'a.ts', status: 'modified', area: 'staged', indexOid: '2222', added: 1, removed: 1 }
  ]

  expect(areGitStatusEntriesEqual(a, bSame)).toBe(true)
  expect(areGitStatusEntriesEqual(a, bChanged)).toBe(false)
  expect(createInputIdentity('head', a)).toBe(createInputIdentity('head', bSame))
  expect(createInputIdentity('head', a)).not.toBe(createInputIdentity('head', bChanged))
})
