import { expect, it, vi } from 'vitest'
import { removeWorktree } from '../../../git/worktrees/removal/worktree-removal'
import { prepareRegisteredLocalWorktreeRemoval } from '../../../ipc/worktrees/removal/registered-local-worktree-preflight'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import { removeRuntimeRegisteredLocalWorktree } from './runtime-registered-local-worktree-removal'

vi.mock('../../../git/worktrees/removal/worktree-removal', () => ({
  removeWorktree: vi.fn(async () => ({}))
}))
vi.mock('../../../ipc/worktrees/removal/registered-local-worktree-preflight', () => ({
  prepareRegisteredLocalWorktreeRemoval: vi.fn()
}))
vi.mock('../../../ipc/worktrees/listing/worktree-change-invalidators', () => ({
  runWorktreeChangeInvalidators: () => {}
}))
vi.mock('../../../workspaces/removal/worktree-background-removal', () => ({
  removesInBackground: () => false,
  waitForPendingWorktreeRemoval: () => undefined
}))

it('waits for watcher closure and PTY stop before deleting a registered checkout', async () => {
  const path = String.raw`C:\worktrees\feature`
  const worktree = {
    path,
    head: 'abc',
    branch: 'refs/heads/feature',
    isBare: false,
    isMainWorktree: false
  }
  vi.mocked(prepareRegisteredLocalWorktreeRemoval).mockResolvedValue({
    refreshed: worktree,
    markerMissing: false,
    guard: { gitdir: undefined, markerOptions: {}, verify: async () => {} },
    verifyUnlocked: async () => {},
    // Upstream prepares the linked-path delete itself; the waits still gate it.
    removeLinkedPaths: async () => {}
  })
  const watcherStarted = Promise.withResolvers<void>()
  const watcherClosed = Promise.withResolvers<void>()
  const ptyStarted = Promise.withResolvers<void>()
  const ptyStopped = Promise.withResolvers<void>()
  const removal = removeRuntimeRegisteredLocalWorktree({
    repo: {
      id: 'repo',
      path: String.raw`C:\repo`,
      displayName: 'repo',
      badgeColor: '',
      addedAt: 0
    },
    target: { id: `repo::${path}`, repoId: 'repo', path },
    registeredWorktree: worktree,
    isArchive: false,
    removedPushTarget: undefined,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: no push target or stored metadata is read.
    store: {} as RuntimeStore,
    localOptions: {},
    hasLocalOptions: false,
    force: false,
    runHooks: false,
    allowFailedArchiveHook: false,
    allowUnverifiedPtyStop: false,
    deleteBranch: false,
    acquireWatcherRemoval: async () => {
      watcherStarted.resolve()
      await watcherClosed.promise
      return { finish: async () => {} }
    },
    stopPtys: async () => {
      ptyStarted.resolve()
      await ptyStopped.promise
    },
    closeWatchers: async () => {},
    preserveBranchHead: (result) => result ?? {},
    finishRemoval: () => {},
    onRemoved: () => {},
    publish: () => {}
  })

  await watcherStarted.promise
  await new Promise<void>(setImmediate)
  expect(removeWorktree).not.toHaveBeenCalled()
  watcherClosed.resolve()
  await ptyStarted.promise
  await new Promise<void>(setImmediate)
  expect(removeWorktree).not.toHaveBeenCalled()
  ptyStopped.resolve()

  await expect(removal).resolves.toEqual({})
  expect(removeWorktree).toHaveBeenCalledWith(String.raw`C:\repo`, path, false, expect.anything())
})
