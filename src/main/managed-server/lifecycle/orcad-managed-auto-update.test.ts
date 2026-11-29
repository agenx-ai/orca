import { afterEach, describe, expect, it, vi } from 'vitest'
import { waitForManagedUpdateSpawnFence } from './orcad-managed-update-spawn-fence'

const mocks = vi.hoisted(() => ({ runUpdate: vi.fn() }))

vi.mock('./orcad-managed-lifecycle', () => ({
  withManagedOrcadLifecycle: async (
    _path: string,
    _selector: string,
    run: (managed: unknown) => Promise<unknown>
  ) => run({ environment: { id: 'env-1' }, deployment: { sshTargetId: 'ssh-1' } })
}))
vi.mock('./orcad-managed-migration-status', () => ({
  findIncompleteManagedOrcadMigration: () => null
}))
vi.mock('./orcad-managed-runtime-context', () => ({
  resolveLinkedOrcadContext: async () => ({ serverTarget: 'linux-x64', activationRecord: {} })
}))
vi.mock('./orcad-managed-update-decision', () => ({
  planManagedOrcadAutoUpdate: () => ({ action: 'update' })
}))
vi.mock('../../orcad/artifact-slots/orcad-artifact-materializer', () => ({
  materializeOrcadArtifact: async () => '/local/orcad'
}))
vi.mock('../install/remote-versioned-install', () => ({ readLocalFullVersion: async () => 'v2' }))
vi.mock('./orcad-runtime-maintenance', () => ({ runManagedOrcadUpdate: mocks.runUpdate }))

const { autoUpdateManagedOrcadEnvironment } = await import('./orcad-managed-auto-update')

afterEach(() => {
  vi.resetAllMocks()
})

describe('autoUpdateManagedOrcadEnvironment', () => {
  it('leaves pane starts open while it uploads; only the switch inside the update fences them', async () => {
    const fencedDuringUpdate: boolean[] = []
    mocks.runUpdate.mockImplementation(async () => {
      // A zero budget answers at once: false while a fence holds the start back.
      fencedDuringUpdate.push(
        !(await waitForManagedUpdateSpawnFence('env-1', 'terminal.create', 0))
      )
      return { outcome: 'updated', activeVersion: 'v2' }
    })
    await expect(
      autoUpdateManagedOrcadEnvironment('/user-data', {
        environmentId: 'env-1',
        appVersion: '1.0.0',
        failedBefore: () => false,
        onUpdating: () => {}
      })
    ).resolves.toEqual({ outcome: 'updated', activeVersion: 'v2' })
    expect(fencedDuringUpdate).toEqual([false])
  })
})
