import { describe, expect, it } from 'vitest'
import { sourceControlSshConnectionId } from '../../sync/source-control-ssh-owner'

describe('source control SSH owner stamp', () => {
  it('ignores local and runtime stamps while still routing an explicit ssh:<target> stamp', () => {
    const localRepo = { executionHostId: 'local', connectionId: 'stale-connection' } as const
    expect(sourceControlSshConnectionId({ hostId: 'local' }, localRepo, 'ssh:box')).toBeNull()
    expect(
      sourceControlSshConnectionId({ hostId: 'runtime:env-1' }, localRepo, 'runtime:env-1')
    ).toBeNull()
    expect(sourceControlSshConnectionId({ hostId: 'local' }, localRepo, 'local')).toBeNull()
    expect(
      sourceControlSshConnectionId(
        { hostId: 'ssh:box' },
        { executionHostId: 'local', connectionId: 'stale-connection' },
        'ssh:box'
      )
    ).toBe('box')
  })
})
