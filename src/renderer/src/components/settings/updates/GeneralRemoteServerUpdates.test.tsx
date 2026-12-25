// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { RemoteServerUpdateCheck } from '@/store/slices/runtime-host-updates/remote-server-updates'
import type { RemoteServerUpdateEntry } from '../../../../../shared/remote-runtime/host-updates/remote-server-update-coordinator'
import { RemoteServerUpdateDialog } from '../runtime-environments/updates/RemoteServerUpdateDialog'
import { GeneralRemoteServerUpdates } from './GeneralRemoteServerUpdates'

const READY: RemoteServerUpdateEntry = {
  environmentId: 'env-build',
  name: 'build-box',
  phase: 'available',
  currentVersion: '1.4.270',
  targetVersion: '1.4.281',
  progress: null,
  runtimeId: null,
  liveTabCount: 0,
  liveLeafCount: 0,
  support: null,
  error: null
}
const FAILED: RemoteServerUpdateEntry = {
  ...READY,
  environmentId: 'env-ci',
  name: 'ci-runner',
  phase: 'failed',
  error: 'Download failed'
}
const HELD: RemoteServerUpdateEntry = {
  ...READY,
  environmentId: 'env-gpu',
  name: 'gpu-box',
  updateAnyway: { incumbentVersion: 'build-a' }
}
const CURRENT: RemoteServerUpdateEntry = {
  ...READY,
  environmentId: 'env-nas',
  name: 'nas',
  phase: 'current',
  currentVersion: '1.4.281'
}

const start = vi.fn<AppState['startRemoteServerUpdates']>(async () => {})
let checks: ((check: RemoteServerUpdateCheck) => void)[] = []

function showServers(...entries: RemoteServerUpdateEntry[]): void {
  useAppStore.setState({
    remoteServerUpdates: new Map(entries.map((entry) => [entry.environmentId, entry]))
  })
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const queryButton = (name: string) => screen.queryByRole('button', { name })

/** Every server button asks once more before it restarts anything. */
function confirmRestart(): void {
  fireEvent.click(screen.getByRole('button', { name: /may drop/ }))
}

beforeEach(() => {
  checks = []
  start.mockClear()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
      unobserve(): void {}
    }
  )
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    remoteServerUpdatesCheckRevision: 1,
    refreshRemoteServerUpdates: () => new Promise((resolve) => checks.push(resolve)),
    startRemoteServerUpdates: start
  })
  showServers(READY, FAILED, HELD, CURRENT)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('servers in Settings', () => {
  beforeEach(() => {
    render(
      <TooltipProvider>
        <GeneralRemoteServerUpdates forceVisible />
      </TooltipProvider>
    )
  })
  const unfold = () => fireEvent.click(screen.getByRole('button', { name: /^Servers/ }))
  const finishCheck = (revision = 1) => act(async () => checks.at(-1)?.({ revision }))

  it('updates one server from its row, after a confirming click', async () => {
    unfold()
    await finishCheck()
    fireEvent.click(button('Update build-box'))
    expect(start).not.toHaveBeenCalled()

    confirmRestart()
    expect(start.mock.calls).toEqual([[['env-build'], { revision: 1 }, undefined]])
  })

  it('updates only the servers that can update with Update all', async () => {
    unfold()
    await finishCheck()
    fireEvent.click(button('Update all'))
    confirmRestart()
    expect(start.mock.calls).toEqual([[['env-build', 'env-ci'], { revision: 1 }, undefined]])
  })

  it('updates past live terminals only on the held row that asked', async () => {
    unfold()
    await finishCheck()
    fireEvent.click(button('Update anyway gpu-box'))
    confirmRestart()
    expect(start.mock.calls).toEqual([[['env-gpu'], { revision: 1 }, { updateAnyway: true }]])
  })

  it('starts nothing until the check for this list has answered', async () => {
    // From the folded list the first click already asks, while the check still runs.
    fireEvent.click(button('Update all'))
    confirmRestart()
    expect(start).not.toHaveBeenCalled()
    expect(button('Update anyway gpu-box').disabled).toBe(true)

    await finishCheck()
    expect(button('Update anyway gpu-box').disabled).toBe(false)
    confirmRestart()
    expect(start).toHaveBeenCalledTimes(1)
  })

  it('blocks the rows again once their check is out of date', async () => {
    unfold()
    await finishCheck()
    act(() => useAppStore.setState({ remoteServerUpdatesCheckRevision: 2 }))
    expect(button('Update build-box').disabled).toBe(true)
    expect(button('Update anyway gpu-box').disabled).toBe(true)
  })

  it('withdraws the question when the servers it named change', async () => {
    unfold()
    await finishCheck()
    fireEvent.click(button('Update all'))
    act(() => showServers({ ...READY, phase: 'updated' }, FAILED, HELD))
    expect(screen.queryByRole('button', { name: /may drop/ })).toBeNull()
  })

  it('follows each row through its update', async () => {
    unfold()
    await finishCheck()
    act(() => showServers({ ...READY, phase: 'downloading', progress: 40 }, FAILED, HELD))
    expect(
      screen.getByRole('progressbar', { name: 'build-box' }).getAttribute('aria-valuenow')
    ).toBe('40')
    expect(queryButton('Update build-box')).toBeNull()
    expect(button('Update anyway gpu-box').disabled).toBe(false)

    act(() => showServers({ ...READY, phase: 'updated', currentVersion: '1.4.281' }, FAILED, HELD))
    expect(queryButton('Update build-box')).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })
})

describe('the update dialog', () => {
  beforeEach(async () => {
    useAppStore.setState({ remoteServerUpdateDialogOpen: true })
    render(
      <TooltipProvider>
        <RemoteServerUpdateDialog />
      </TooltipProvider>
    )
    await act(async () => checks[0]({ revision: 1 }))
  })

  it.each([
    ['Update server', ['env-build'], undefined],
    ['Retry', ['env-ci'], undefined],
    ['Update anyway', ['env-gpu'], { updateAnyway: true }]
  ])('%s acts on its own server', (label, ids, options) => {
    fireEvent.click(button(label))
    expect(start.mock.calls).toEqual([[ids, { revision: 1 }, options]])
  })

  it('counts only the servers Update all can run and grants no row consent', () => {
    fireEvent.click(button('Update all (2)'))
    expect(start.mock.calls).toEqual([[undefined, { revision: 1 }]])
  })
})
