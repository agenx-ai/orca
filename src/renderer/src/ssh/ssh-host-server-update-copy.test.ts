import { describe, expect, it } from 'vitest'
import { admitSshManagedServerStatus } from '../../../shared/remote-runtime/ssh/ssh-managed-server-status-admission'
import { managedUpdateLine } from './ssh-host-server-update-copy'

describe('managedUpdateLine', () => {
  it('explains terminal-blocked deferrals and points to Remote Orca Servers', () => {
    const admitted = admitSshManagedServerStatus({
      kind: 'managed',
      environmentId: 'env-1',
      update: {
        state: 'deferred',
        code: 'orcad_update_terminals_running',
        detail: '2 terminals running'
      }
    })
    const update =
      admitted.managedServer?.kind === 'managed' ? admitted.managedServer.update : undefined
    expect(update).toEqual({
      state: 'deferred',
      code: 'orcad_update_terminals_running',
      detail: '2 terminals running'
    })
    expect(managedUpdateLine(update!)).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; an update is pending while terminals run. Open Remote Orca Servers to update now.',
      detail: '2 terminals running'
    })
  })

  it('keeps the later-connect wording for non-terminal deferrals', () => {
    expect(
      managedUpdateLine({
        state: 'deferred',
        code: 'orcad_activation_fence_busy',
        detail: 'fence busy'
      })
    ).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; it updates on a later connect.',
      detail: 'fence busy'
    })
    expect(managedUpdateLine({ state: 'deferred' })).toEqual({
      tone: 'muted',
      text: 'Runs Orca’s server; it updates on a later connect.'
    })
  })
})
