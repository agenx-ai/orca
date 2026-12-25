import { describe, expect, it, vi } from 'vitest'
import {
  endOrcadUpdateBlockingTerminals,
  listOrcadUpdateBlockingTerminals,
  type OrcadHostCall
} from './orcad-update-blocking-terminals'

vi.mock('../requests/runtime-environment-transport-routing', () => ({
  callRuntimeEnvironment: vi.fn()
}))

type Listed = { handle: string; ptyId: string | null; worktreePath: string; title: null }

const terminal = (handle: string): Listed => ({
  handle,
  ptyId: `pty-${handle}`,
  worktreePath: '/srv',
  title: null
})
const target = (handle: string) => ({ handle, ptyId: `pty-${handle}` })

/** A host whose providers drop a closed PTY only after `lingers` more reads. */
function host(options: {
  terminals: Listed[]
  inventory: boolean
  refuse?: ReadonlySet<string>
  lingers?: number
  unreadable?: boolean
  /** Only the inventory read fails, as with a reply that does not parse. */
  inventoryFails?: boolean
  /** What `terminal.close` answers; by default a confirmed stop. */
  closeReply?: Record<string, unknown>
}) {
  let terminals = options.terminals
  let lingering = new Set<string>()
  let reads = 0
  const closed: string[] = []
  const call: OrcadHostCall = async (method, params) => {
    if (method === 'status.get') {
      return { capabilities: options.inventory ? ['orcad.terminal-inventory.v1'] : [] }
    }
    if (method === 'terminal.close') {
      const handle =
        params && typeof params === 'object' && 'terminal' in params ? String(params.terminal) : ''
      if (options.refuse?.has(handle)) {
        throw new Error('refused')
      }
      closed.push(handle)
      // The pane leaves the list at once; its PTY may outlive it in the provider.
      terminals = terminals.filter((entry) => entry.handle !== handle)
      lingering.add(`pty-${handle}`)
      return { close: { handle, tabId: 't', ptyKilled: true, ...options.closeReply } }
    }
    if (options.unreadable) {
      throw new Error('host stopped answering')
    }
    reads += 1
    if (reads > (options.lingers ?? 0)) {
      lingering = new Set()
    }
    if (method === 'terminal.list') {
      return { terminals }
    }
    if (method === 'orcad.terminalInventory') {
      if (options.inventoryFails) {
        return { daemon: 'garbled' }
      }
      const live = [...terminals.map((entry) => entry.ptyId ?? ''), ...lingering]
      return {
        daemon: [],
        inProcess: live.map((ptyId) => ({ ptyId, cwd: null, foregroundProcess: null }))
      }
    }
    throw new Error(`unexpected ${method}`)
  }
  return { call, closed }
}

const noSleep = async (): Promise<void> => {}

describe('endOrcadUpdateBlockingTerminals', () => {
  it('waits for the PTY to leave the host inventory, not just its pane list', async () => {
    const { call, closed } = host({
      terminals: [terminal('a'), terminal('b'), terminal('kept')],
      inventory: true,
      lingers: 2
    })
    const sleep = vi.fn(noSleep)
    await expect(
      endOrcadUpdateBlockingTerminals(call, [target('a'), target('b')], sleep)
    ).resolves.toEqual({ closed: 2, stillRunning: 0, unconfirmed: 0, notClosed: 0 })
    expect(closed).toEqual(['a', 'b'])
    expect(sleep).toHaveBeenCalledTimes(2)
  })

  it('reports a terminal the host still runs apart from one it cannot confirm ended', async () => {
    const running = host({ terminals: [terminal('a')], inventory: true, refuse: new Set(['a']) })
    await expect(
      endOrcadUpdateBlockingTerminals(running.call, [target('a')], noSleep)
    ).resolves.toEqual({ closed: 1, stillRunning: 1, unconfirmed: 0, notClosed: 0 })
    // An unreadable inventory leaves each close's own receipt.
    const refused = host({
      terminals: [terminal('a'), terminal('b')],
      inventory: true,
      unreadable: true,
      refuse: new Set(['b'])
    })
    await expect(
      endOrcadUpdateBlockingTerminals(refused.call, [target('a'), target('b')], noSleep)
    ).resolves.toEqual({ closed: 2, stillRunning: 0, unconfirmed: 1, notClosed: 0 })
  })

  it('never takes a pane leaving the list as proof, on hosts without the inventory', async () => {
    // Every close drops its pane from the list; only the close's stop receipt counts.
    const unproven = host({
      terminals: [terminal('a')],
      inventory: false,
      closeReply: { ptyKilled: false }
    })
    await expect(
      endOrcadUpdateBlockingTerminals(unproven.call, [target('a')], noSleep)
    ).resolves.toEqual({ closed: 1, stillRunning: 0, unconfirmed: 1, notClosed: 0 })
    const live = host({
      terminals: [terminal('a')],
      inventory: false,
      closeReply: { ptyKilled: false, ptyStopVerdict: 'live' }
    })
    await expect(
      endOrcadUpdateBlockingTerminals(live.call, [target('a')], noSleep)
    ).resolves.toEqual({ closed: 1, stillRunning: 1, unconfirmed: 0, notClosed: 0 })
    const stopped = host({ terminals: [terminal('a')], inventory: false })
    await expect(
      endOrcadUpdateBlockingTerminals(stopped.call, [target('a')], noSleep)
    ).resolves.toEqual({ closed: 1, stillRunning: 0, unconfirmed: 0, notClosed: 0 })
  })
})

describe('endOrcadUpdateBlockingTerminals as the admission fence may lapse', () => {
  it('closes none past the deadline and reports the rest as left running', async () => {
    const { call, closed } = host({
      terminals: [terminal('a'), terminal('b'), terminal('c')],
      inventory: true
    })
    let checks = 0
    // The deadline passes after the first close.
    const stillFenced = (): boolean => (checks += 1) === 1
    await expect(
      endOrcadUpdateBlockingTerminals(
        call,
        [target('a'), target('b'), target('c')],
        noSleep,
        stillFenced
      )
    ).resolves.toEqual({ closed: 1, stillRunning: 0, unconfirmed: 0, notClosed: 2 })
    expect(closed).toEqual(['a'])
  })
})

describe('listOrcadUpdateBlockingTerminals', () => {
  const census = {
    liveSessions: 1,
    startedSinceActivation: 0,
    daemonProtocolVersion: 61,
    daemonProtocolVersions: [61],
    inProcessSessions: 0,
    answered: true as const
  }

  it('places terminals by count on a host without the inventory', async () => {
    const { call } = host({ terminals: [terminal('a')], inventory: false })
    await expect(listOrcadUpdateBlockingTerminals(call, census)).resolves.toMatchObject({
      terminals: [{ handle: 'a', fate: 'kept' }],
      idleProvable: true
    })
  })

  it('offers nothing when the host advertises an inventory it cannot read', async () => {
    const { call } = host({ terminals: [terminal('a')], inventory: true, inventoryFails: true })
    await expect(listOrcadUpdateBlockingTerminals(call, census)).rejects.toThrow()
  })
})
