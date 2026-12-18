import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import type { GitBlameTarget } from './git-blame-target'
import { subscribeGitBlameReloads } from './git-blame-reloads'

type TestState = {
  activeTabType: string
  activeFileId: string | null
  gitStatusByWorktree: Record<string, GitStatusEntry[]>
  gitStatusHeadByWorktree: Record<string, string | undefined>
}

const appListeners = new Set<(state: unknown, previous: unknown) => void>()
let appState: TestState = {
  activeTabType: 'editor',
  activeFileId: 'file-a',
  gitStatusByWorktree: {},
  gitStatusHeadByWorktree: { wt: 'head-1' }
}
const scmListeners = new Set<(state: unknown, previous: unknown) => void>()

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => appState,
    subscribe: (listener: (state: unknown, previous: unknown) => void) => {
      appListeners.add(listener)
      return () => appListeners.delete(listener)
    }
  }
}))

vi.mock('@/lib/source-control/scm-view/scm-view-store', () => ({
  useScmViewStore: {
    getState: () => ({ scopeKey: 'scope', repos: [] }),
    subscribe: (listener: (state: unknown, previous: unknown) => void) => {
      scmListeners.add(listener)
      return () => scmListeners.delete(listener)
    }
  }
}))

const TARGET: GitBlameTarget = {
  git: { target: { kind: 'local' }, worktreeId: 'wt', worktreePath: '/repo' },
  relativePath: 'a.ts'
}

function updateAppState(next: Partial<TestState>): void {
  const previous = appState
  appState = { ...appState, ...next }
  for (const listener of appListeners) {
    listener(appState, previous)
  }
}

function stagedEntry(indexOid: string): GitStatusEntry[] {
  return [{ path: 'a.ts', status: 'modified', area: 'staged', indexOid }]
}

describe('subscribeGitBlameReloads status refreshes', () => {
  const stops: (() => void)[] = []

  beforeEach(() => {
    appState = {
      activeTabType: 'editor',
      activeFileId: 'file-a',
      gitStatusByWorktree: { wt: stagedEntry('oid-1') },
      gitStatusHeadByWorktree: { wt: 'head-1' }
    }
  })

  afterEach(() => {
    for (const stop of stops.splice(0)) {
      stop()
    }
    appListeners.clear()
    scmListeners.clear()
  })

  it('does not request blame again when a status refresh keeps the staged index OID', () => {
    const load = vi.fn(async () => {})
    stops.push(
      subscribeGitBlameReloads({
        fileId: 'file-a',
        indexTracked: () => true,
        current: () => ({ target: TARGET, loadOwed: false }),
        load,
        update: () => {}
      })
    )

    updateAppState({
      gitStatusByWorktree: {
        wt: [
          ...stagedEntry('oid-1'),
          { path: 'unrelated.ts', status: 'modified', area: 'unstaged' }
        ]
      }
    })
    expect(load).not.toHaveBeenCalled()

    updateAppState({
      gitStatusByWorktree: {
        wt: [
          ...stagedEntry('oid-2'),
          { path: 'unrelated.ts', status: 'modified', area: 'unstaged' }
        ]
      }
    })
    expect(load).toHaveBeenCalledTimes(1)
    expect(load).toHaveBeenLastCalledWith('status')
  })
})
