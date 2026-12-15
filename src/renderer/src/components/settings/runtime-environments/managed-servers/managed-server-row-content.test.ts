import { describe, expect, it } from 'vitest'
import type { OrcadManagedRuntimeStatus } from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import type { ManagedServerLifecycle } from './use-managed-server-lifecycle'
import { managedServerHasPrimaryAction } from './managed-server-row-content'

function lifecycle(
  patch: Partial<ManagedServerLifecycle>,
  status: Partial<OrcadManagedRuntimeStatus> | null = null
): ManagedServerLifecycle {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies only the fields the loader reads.
  return {
    recovery: null,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: test fixture supplies only the fields the loader reads.
    status: status as OrcadManagedRuntimeStatus | null,
    confirmingRestore: false,
    ...patch
  } as ManagedServerLifecycle
}

describe('managedServerHasPrimaryAction', () => {
  it('leaves a normal available update in the row menu', () => {
    expect(managedServerHasPrimaryAction(lifecycle({}, { availableUpdate: '1.2.4' }))).toBe(false)
  })

  it('takes the action slot when terminals block the update', () => {
    expect(
      managedServerHasPrimaryAction(
        lifecycle(
          {},
          {
            deferredUpdate: {
              outcome: 'deferred',
              candidateVersion: '1.2.4',
              code: 'orcad_update_terminals_running',
              reason: 'terminals running',
              deferredAt: '2026-01-01T00:00:00.000Z'
            }
          }
        )
      )
    ).toBe(true)
  })

  it('keeps recovery in the action slot', () => {
    expect(
      managedServerHasPrimaryAction(
        lifecycle(
          {
            recovery: {
              operation: 'rollback',
              phase: 'prepared',
              version: '1.2.3',
              startedAt: '2026-01-01T00:00:00.000Z'
            }
          },
          null
        )
      )
    ).toBe(true)
  })
})
