import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  fenceHostSpawnsForManagedUpdate,
  resetManagedUpdateSpawnFencesForTests
} from '../../../managed-server/lifecycle/orcad-managed-update-spawn-fence'
import { callFromWindow } from './runtime-environment-window-call'

const transport = vi.hoisted(() => ({ call: vi.fn() }))

vi.mock('../../../../shared/remote-runtime/host-store/runtime-environment-store', () => ({
  resolveEnvironment: async () => ({ id: 'env-1', runtimeId: 'runtime-1', pairingRevision: 1 })
}))
vi.mock('../requests/runtime-environment-transport-routing', () => ({
  callPairedRuntimeEnvironment: transport.call,
  callRuntimeEnvironment: vi.fn()
}))

afterEach(() => {
  resetManagedUpdateSpawnFencesForTests()
  vi.clearAllMocks()
})

describe('host spawn fence through a window call', () => {
  it('refuses a pane start while a managed update holds the host without dialing it', async () => {
    const release = fenceHostSpawnsForManagedUpdate('env-1')
    const response = await callFromWindow(() => '/user-data', undefined, {
      selector: 'env-1',
      method: 'terminal.create',
      params: { cols: 80, rows: 24 },
      timeoutMs: 10
    })
    expect(response).toMatchObject({
      ok: false,
      error: { code: 'managed_server_update_in_progress' }
    })
    expect(transport.call).not.toHaveBeenCalled()

    release()
    transport.call.mockResolvedValueOnce({ id: 'terminal.create', ok: true, result: {} })
    const admitted = await callFromWindow(() => '/user-data', undefined, {
      selector: 'env-1',
      method: 'terminal.create',
      params: { cols: 80, rows: 24 },
      timeoutMs: 5000
    })
    expect(admitted).toMatchObject({ ok: true })
    expect(transport.call).toHaveBeenCalledTimes(1)
    expect(transport.call.mock.calls[0]?.[2]).toBe('terminal.create')
  })
})
