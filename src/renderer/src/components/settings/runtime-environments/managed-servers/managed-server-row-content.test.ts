// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import type { OrcadManagedRuntimeStatus } from '../../../../../../shared/remote-runtime/orcad-lifecycle/orcad-managed-runtime'
import type { ManagedServerLifecycle } from './use-managed-server-lifecycle'
import {
  ManagedServerDetailLines,
  managedServerHasPrimaryAction
} from './managed-server-row-content'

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

afterEach(async () => {
  cleanup()
  await setRendererUiLanguage('en')
})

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

describe('ManagedServerDetailLines', () => {
  it('shows a wait failure inline and clears it once a later update succeeds', () => {
    const terminals = {
      liveSessions: 0,
      startedSinceActivation: 0,
      inProcessSessions: 0,
      chatSessions: 0,
      daemonProtocolVersion: 3,
      answered: true as const
    }
    const failed = render(
      createElement(ManagedServerDetailLines, {
        lifecycle: lifecycle({}, { terminals, updateWhenIdleFailure: 'upload failed' })
      })
    )
    expect(screen.getByText('The automatic update failed: upload failed')).toBeTruthy()
    failed.unmount()

    render(
      createElement(ManagedServerDetailLines, {
        lifecycle: lifecycle({}, { terminals, updateWhenIdleFailure: undefined })
      })
    )
    expect(screen.queryByText(/The automatic update failed/)).toBeNull()
  })

  it('hides the terminal update button while a migration is running', () => {
    const deferral = {
      outcome: 'deferred' as const,
      candidateVersion: '1.2.4',
      code: 'orcad_update_terminals_running',
      reason: 'terminals running',
      deferredAt: '2026-01-01T00:00:00.000Z'
    }
    expect(managedServerHasPrimaryAction(lifecycle({}, { deferredUpdate: deferral }))).toBe(true)
    expect(
      managedServerHasPrimaryAction(
        lifecycle(
          {},
          {
            deferredUpdate: deferral,
            migration: {
              migrationId: 'm',
              phase: 'destination-staged',
              startedAt: '2026-01-01T00:00:00.000Z'
            }
          }
        )
      )
    ).toBe(false)
  })
})
