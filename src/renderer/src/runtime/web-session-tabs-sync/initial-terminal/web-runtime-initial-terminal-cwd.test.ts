import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { createWebRuntimeSessionTerminal } from '@/runtime/hosted-terminals/creation/web-runtime-terminal-creation'
import { ensureWebRuntimeWorktreeTerminalAfterWake } from '@/runtime/hosted-terminals/restoration/web-runtime-worktree-terminal-after-wake'
import { shouldSkipWebRuntimeWakeTerminalRespawn } from '@/runtime/hosted-terminals/restoration/web-runtime-wake-terminal-respawn'
import { dispatchWebRuntimeInitialTerminalBootstrap } from './web-runtime-initial-terminal-bootstrap-dispatch'
import { makeSnapshot } from '../testing/web-session-tabs-sync.test-fixture'
import { rememberHostTerminalTabCount } from '../tracking/tracking'
import {
  installGlobalSessionTabsSubscriptions,
  type GlobalSubscriptionRefs
} from '../subscriptions/global-session-subscription'
import { replaceRuntimeEnvironmentRevisions } from '../../rpc/environment-revisions/runtime-environment-revision'
import { clearWebSessionTabsTrackingForWorktree } from '../tracking/tracking-lifecycle'
import {
  clearAllWebRuntimeInitialTerminalBootstraps,
  releaseWebRuntimeInitialTerminalBootstrapOnMirrorFrame,
  setWebRuntimeInitialTerminalCwd
} from './web-runtime-initial-terminal-bootstrap'

vi.mock('@/runtime/hosted-terminals/creation/web-runtime-terminal-creation', () => ({
  createWebRuntimeSessionTerminal: vi.fn()
}))

const create = vi.mocked(createWebRuntimeSessionTerminal)
const ENV = 'alpha'
const WT = 'repo::/repo'
const CWD = '/repo/selected'
const initialState = useAppStore.getState()

afterEach(() => {
  clearAllWebRuntimeInitialTerminalBootstraps()
  replaceRuntimeEnvironmentRevisions([])
  useAppStore.setState(initialState, true)
  create.mockReset()
})

it('starts only the matching first terminal in the selected subdirectory after repeat opens and workspace switches', async () => {
  create.mockResolvedValue({ status: 'created' })
  setWebRuntimeInitialTerminalCwd(ENV, WT, CWD)
  setWebRuntimeInitialTerminalCwd(ENV, WT, undefined)
  setWebRuntimeInitialTerminalCwd('beta', WT, undefined)
  setWebRuntimeInitialTerminalCwd(ENV, 'other::/other', '/other/selected')
  setWebRuntimeInitialTerminalCwd(null, 'local::/local', undefined)

  await dispatchWebRuntimeInitialTerminalBootstrap('beta', WT)
  await dispatchWebRuntimeInitialTerminalBootstrap(ENV, 'other::/other')
  await dispatchWebRuntimeInitialTerminalBootstrap(ENV, WT)
  expect(create.mock.calls.map(([args]) => args.cwd)).toEqual([undefined, '/other/selected', CWD])
})

it.each(['wake', 'bootstrap'] as const)(
  'keeps cwd after a failed %s create and discards it after the retry succeeds',
  async (firstAttempt) => {
    useAppStore.setState({
      getKnownWorktreeById: () => makeWorktree({ id: WT, repoId: 'repo', path: '/repo' }),
      tabsByWorktree: {}
    })
    create
      .mockResolvedValueOnce({ status: 'failed', message: 'disconnected during create' })
      .mockResolvedValue({ status: 'created' })
    setWebRuntimeInitialTerminalCwd(ENV, WT, CWD)
    const wake = async () => {
      expect(
        ensureWebRuntimeWorktreeTerminalAfterWake(WT, {
          runtimeEnvironmentId: ENV,
          unknownHostCountIsEmpty: true
        })
      ).toBe(true)
      await expect.poll(() => shouldSkipWebRuntimeWakeTerminalRespawn(WT)).toBe(false)
    }
    if (firstAttempt === 'wake') {
      await wake()
      await expect(dispatchWebRuntimeInitialTerminalBootstrap(ENV, WT)).resolves.toBe(true)
    } else {
      await expect(dispatchWebRuntimeInitialTerminalBootstrap(ENV, WT)).resolves.toBe(false)
      await wake()
    }
    releaseWebRuntimeInitialTerminalBootstrapOnMirrorFrame(ENV, WT)
    await expect(dispatchWebRuntimeInitialTerminalBootstrap(ENV, WT)).resolves.toBe(true)
    expect(create.mock.calls.map(([args]) => args.cwd)).toEqual([CWD, CWD, undefined])
  }
)

it.each(['wake', 'bootstrap'] as const)(
  'does not send a second initial create while %s is still starting the first terminal',
  async (firstAttempt) => {
    useAppStore.setState({
      getKnownWorktreeById: () => makeWorktree({ id: WT, repoId: 'repo', path: '/repo' }),
      tabsByWorktree: {}
    })
    const first = Promise.withResolvers<{ status: 'failed'; message: string }>()
    create.mockReturnValueOnce(first.promise).mockResolvedValue({ status: 'created' })
    setWebRuntimeInitialTerminalCwd(ENV, WT, CWD)
    const wake = () =>
      ensureWebRuntimeWorktreeTerminalAfterWake(WT, {
        runtimeEnvironmentId: ENV,
        unknownHostCountIsEmpty: true
      })
    let bootstrap: Promise<boolean> | undefined
    if (firstAttempt === 'wake') {
      wake()
      bootstrap = dispatchWebRuntimeInitialTerminalBootstrap(ENV, WT)
    } else {
      bootstrap = dispatchWebRuntimeInitialTerminalBootstrap(ENV, WT)
      wake()
    }
    const startsBeforeFailure = create.mock.calls.map(([args]) => args.cwd)
    first.resolve({ status: 'failed', message: 'disconnected during create' })
    await bootstrap
    await expect.poll(() => shouldSkipWebRuntimeWakeTerminalRespawn(WT)).toBe(false)
    expect(startsBeforeFailure).toEqual([CWD])
    await expect(dispatchWebRuntimeInitialTerminalBootstrap(ENV, WT)).resolves.toBe(true)
    expect(create.mock.calls.map(([args]) => args.cwd)).toEqual([CWD, CWD])
  }
)

it('keeps the cwd for a first-terminal retry when an unchanged pairing drops out of the mirror targets', async () => {
  replaceRuntimeEnvironmentRevisions([{ id: ENV, createdAt: 1 }])
  create
    .mockResolvedValueOnce({ status: 'failed', message: 'disconnected during create' })
    .mockResolvedValue({ status: 'created' })
  setWebRuntimeInitialTerminalCwd(ENV, WT, CWD)
  await expect(dispatchWebRuntimeInitialTerminalBootstrap(ENV, WT)).resolves.toBe(false)

  const refs: GlobalSubscriptionRefs = {
    activeRuntimeEnvironmentId: { current: ENV },
    activeRuntimeWorktreeKey: { current: null },
    visibilityResumeOmissions: { current: new Map() },
    snapshotReceipt: { current: () => {} },
    snapshotApply: { current: () => true },
    snapshotAccepted: { current: () => {} },
    ownerRevisions: { current: new Map([[ENV, 1]]) }
  }
  installGlobalSessionTabsSubscriptions({
    runtimeSessionMirrorEnvironmentKey: '',
    workspaceSessionReady: true,
    refs
  })
  expect(refs.ownerRevisions.current.size).toBe(0)

  await expect(dispatchWebRuntimeInitialTerminalBootstrap(ENV, WT)).resolves.toBe(true)
  expect(create.mock.calls.map(([args]) => args.cwd)).toEqual([CWD, CWD])
})

it('discards cwd only for the worktree with an existing host terminal or a removed owner', async () => {
  create.mockResolvedValue({ status: 'created' })
  const removed = 'removed::/removed'
  setWebRuntimeInitialTerminalCwd(ENV, WT, CWD)
  setWebRuntimeInitialTerminalCwd(ENV, removed, '/removed/selected')
  setWebRuntimeInitialTerminalCwd('beta', WT, '/repo/beta')
  rememberHostTerminalTabCount(
    ENV,
    makeSnapshot(
      [
        {
          type: 'terminal',
          id: 'existing::leaf',
          parentTabId: 'existing',
          leafId: 'leaf',
          title: 'Terminal',
          isActive: true,
          status: 'ready',
          terminal: 'existing-handle'
        }
      ],
      { worktree: WT }
    )
  )
  clearWebSessionTabsTrackingForWorktree(ENV, removed)

  await dispatchWebRuntimeInitialTerminalBootstrap(ENV, WT)
  await dispatchWebRuntimeInitialTerminalBootstrap(ENV, removed)
  await dispatchWebRuntimeInitialTerminalBootstrap('beta', WT)
  expect(create.mock.calls.map(([args]) => args.cwd)).toEqual([undefined, undefined, '/repo/beta'])
})

it('does not reuse the old cwd after unpairing or replacing a pairing without a mirror subscription', async () => {
  create.mockResolvedValue({ status: 'created' })
  const withdrawn = { id: 'withdrawn', createdAt: 1 }
  const rebound = { id: 'rebound', createdAt: 1 }
  const unchanged = { id: 'unchanged', createdAt: 1 }
  replaceRuntimeEnvironmentRevisions([withdrawn, rebound, unchanged])
  for (const { id } of [withdrawn, rebound, unchanged]) {
    setWebRuntimeInitialTerminalCwd(id, WT, CWD)
  }
  const replacement = { ...rebound, pairingRevision: 2 }
  replaceRuntimeEnvironmentRevisions([replacement, unchanged])
  replaceRuntimeEnvironmentRevisions([withdrawn, replacement, unchanged])

  await dispatchWebRuntimeInitialTerminalBootstrap(withdrawn.id, WT)
  await dispatchWebRuntimeInitialTerminalBootstrap(replacement.id, WT)
  await dispatchWebRuntimeInitialTerminalBootstrap(unchanged.id, WT)
  expect(create.mock.calls.map(([args]) => args.cwd)).toEqual([undefined, undefined, CWD])
})
