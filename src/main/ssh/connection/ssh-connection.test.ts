import { describe, expect, it } from 'vitest'
import type { SshConnectionState, SshTarget } from '../../../shared/remote-runtime/ssh/ssh-types'
import { admitSshConnectionState } from '../../../shared/remote-runtime/ssh/ssh-retained-payload-admission'
import { SshConnection } from './ssh-connection'

const target: SshTarget = {
  id: 'devbox',
  label: 'devbox',
  host: 'devbox.example.com',
  port: 22,
  username: 'me'
}

class TestSshConnection extends SshConnection {
  readonly attempts: {
    connectGeneration: number | undefined
    backgroundReconnect: true | undefined
  }[] = []
  readonly states: SshConnectionState[] = []
  backgroundGate: Promise<void> | null = null
  private failCount = 0

  constructor() {
    super(target, {
      onStateChange: (_targetId, state) => this.states.push(state)
    })
  }

  failNext(count: number): void {
    this.failCount = count
  }

  protected override async attemptConnect(
    connectGeneration?: number,
    backgroundReconnect?: true
  ): Promise<void> {
    this.attempts.push({ connectGeneration, backgroundReconnect })
    this.setState('connecting', undefined, backgroundReconnect)
    if (backgroundReconnect && this.backgroundGate) {
      await this.backgroundGate
      if (!this.isCurrentConnectAttempt(connectGeneration ?? 0)) {
        return
      }
    }
    if (this.failCount > 0) {
      this.failCount -= 1
      throw new Error('handshake failed')
    }
    this.setState('connected')
  }
}

function summarize(states: SshConnectionState[]) {
  return states.map(({ status, backgroundReconnect }) => ({
    status,
    ...(backgroundReconnect ? { backgroundReconnect } : {})
  }))
}

describe('SshConnection state sequences', () => {
  it('treats a user connect as a first connect without backgroundReconnect', async () => {
    const connection = new TestSshConnection()
    await connection.connect()

    expect(connection.attempts).toEqual([{ connectGeneration: 1, backgroundReconnect: undefined }])
    expect(summarize(connection.states)).toEqual([
      { status: 'connecting' },
      { status: 'connected' }
    ])
    const connecting = connection.states[0]!
    expect(admitSshConnectionState(connecting, target.id)).toMatchObject({
      targetId: target.id,
      status: 'connecting',
      error: null,
      reconnectAttempt: 0
    })
    expect(admitSshConnectionState(connecting, target.id)).not.toHaveProperty('backgroundReconnect')
    expect(connection.getState()).toMatchObject({ status: 'connected' })
    expect(connection.getState()).not.toHaveProperty('backgroundReconnect')
  })

  it('marks only a background redial as backgroundReconnect and clears it on connected', async () => {
    const connection = new TestSshConnection()
    await connection.connect()
    connection.states.length = 0

    await connection.reconnect()

    expect(connection.attempts.at(-1)?.backgroundReconnect).toBe(true)
    expect(summarize(connection.states)).toEqual([
      { status: 'reconnecting' },
      { status: 'connecting', backgroundReconnect: true },
      { status: 'connected' }
    ])
    const backgroundConnecting = connection.states[1]!
    expect(admitSshConnectionState(backgroundConnecting, target.id)).toMatchObject({
      status: 'connecting',
      backgroundReconnect: true
    })
  })

  it('starts a manual connect as a first connect while a background redial is in flight', async () => {
    const connection = new TestSshConnection()
    await connection.connect()
    connection.states.length = 0
    let releaseBackground = (): void => {}
    connection.backgroundGate = new Promise((resolve) => {
      releaseBackground = resolve
    })

    const redial = connection.reconnect()
    expect(summarize(connection.states)).toEqual([
      { status: 'reconnecting' },
      { status: 'connecting', backgroundReconnect: true }
    ])
    await connection.connect()

    expect(connection.attempts).toEqual([
      { connectGeneration: 1, backgroundReconnect: undefined },
      { connectGeneration: 3, backgroundReconnect: true },
      { connectGeneration: 4, backgroundReconnect: undefined }
    ])
    expect(summarize(connection.states)).toEqual([
      { status: 'reconnecting' },
      { status: 'connecting', backgroundReconnect: true },
      { status: 'connecting' },
      { status: 'connected' }
    ])
    const manualConnecting = connection.states[2]!
    expect(admitSshConnectionState(manualConnecting, target.id)).not.toHaveProperty(
      'backgroundReconnect'
    )

    releaseBackground()
    await redial
    expect(connection.getState()).toMatchObject({ status: 'connected' })
    expect(connection.getState()).not.toHaveProperty('backgroundReconnect')
  })
})
