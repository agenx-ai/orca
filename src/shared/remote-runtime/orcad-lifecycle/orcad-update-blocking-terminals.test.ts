import { describe, expect, it } from 'vitest'
import {
  censusAfterEndingOrcadTerminals,
  classifyOrcadUpdateBlockingTerminals,
  type OrcadListedTerminal
} from './orcad-update-blocking-terminals'
import type { OrcadTerminalCensus } from './orcad-terminal-census'

const listed: OrcadListedTerminal[] = [
  { handle: 'term_a', ptyId: 'pty-a', worktreePath: '/srv/app', title: 'bash' },
  { handle: 'term_b', ptyId: 'pty-b', worktreePath: '/srv/api', title: null },
  // Neither a pane without a process nor an exited one blocks the update.
  { handle: 'term_unspawned', ptyId: null, worktreePath: '/srv/app', title: null },
  { handle: 'term_exited', ptyId: 'pty-c', worktreePath: '/srv/app', title: null, exitCause: {} }
]

const census = (overrides: Partial<OrcadTerminalCensus>): OrcadTerminalCensus => ({
  liveSessions: 2,
  startedSinceActivation: null,
  daemonProtocolVersion: 61,
  daemonProtocolVersions: [61],
  inProcessSessions: 0,
  answered: true,
  ...overrides
})

// The new build reaches protocol 61 daemons, not 52.
const attaches = (protocol: number): boolean => protocol === 61

const daemonEntry = (ptyId: string, protocolVersion: number) => ({
  ptyId,
  cwd: null,
  foregroundProcess: null,
  protocolVersion
})

describe('classifyOrcadUpdateBlockingTerminals with the host inventory', () => {
  it('judges each daemon terminal by its own generation and ends in-process ones', () => {
    const result = classifyOrcadUpdateBlockingTerminals({
      listed: [
        ...listed,
        { handle: 'term_d', ptyId: 'pty-d', worktreePath: '/srv/w', title: null }
      ],
      census: census({ liveSessions: 3, inProcessSessions: 1, daemonProtocolVersions: [52, 61] }),
      inventory: {
        daemon: [
          { ptyId: 'pty-a', cwd: '/srv/app/src', foregroundProcess: 'vim', protocolVersion: 61 },
          daemonEntry('pty-b', 52)
        ],
        inProcess: [{ ptyId: 'pty-d', cwd: null, foregroundProcess: 'node' }]
      },
      attaches
    })
    expect(result.terminals.map(({ handle, fate, runsIn }) => [handle, fate, runsIn])).toEqual([
      ['term_a', 'kept', 'daemon'],
      ['term_b', 'ends', 'daemon'],
      ['term_d', 'ends', 'in-process']
    ])
    expect(result.terminals[0]).toMatchObject({ cwd: '/srv/app/src', foregroundProcess: 'vim' })
    expect(result.terminals[2]).toMatchObject({ cwd: '/srv/w', foregroundProcess: 'node' })
  })

  it('lists only terminals the providers run, and counts the rest of the inventory as unlisted', () => {
    const result = classifyOrcadUpdateBlockingTerminals({
      listed,
      census: census({ liveSessions: 2 }),
      inventory: { daemon: [daemonEntry('pty-a', 61), daemonEntry('pty-x', 61)], inProcess: [] },
      attaches
    })
    expect(result.terminals.map((terminal) => terminal.handle)).toEqual(['term_a'])
    expect(result.unlisted).toBe(1)
  })

  it('leaves terminals unplaced when a daemon generation could not list them', () => {
    const result = classifyOrcadUpdateBlockingTerminals({
      listed,
      census: census({ liveSessions: null, daemonProtocolVersion: null }),
      inventory: {
        daemon: null,
        inProcess: [{ ptyId: 'pty-b', cwd: null, foregroundProcess: null }]
      },
      attaches
    })
    expect(result.terminals.map(({ handle, fate }) => [handle, fate])).toEqual([
      ['term_a', 'unknown'],
      ['term_b', 'ends']
    ])
    expect(result).toMatchObject({ unlisted: null, uncounted: true })
  })
})

describe('classifyOrcadUpdateBlockingTerminals from counts alone', () => {
  const fates = (overrides: Partial<OrcadTerminalCensus>) =>
    classifyOrcadUpdateBlockingTerminals({
      listed,
      census: census(overrides),
      inventory: null,
      attaches
    }).terminals.map((terminal) => terminal.fate)

  it('keeps terminals only when every one must be on a reachable daemon', () => {
    expect(fates({})).toEqual(['kept', 'kept'])
    expect(fates({ daemonProtocolVersion: 52, daemonProtocolVersions: [52] })).toEqual([
      'ends',
      'ends'
    ])
  })

  it('ends terminals only when every one must run in-process', () => {
    expect(fates({ inProcessSessions: 2, daemonProtocolVersions: [] })).toEqual(['ends', 'ends'])
  })

  it('marks the rest unknown, which Orca never closes', () => {
    // Which terminal runs in-process, or in the unreachable generation, is not known.
    expect(fates({ liveSessions: 3, inProcessSessions: 1 })).toEqual(['unknown', 'unknown'])
    expect(fates({ daemonProtocolVersion: null, daemonProtocolVersions: [52, 61] })).toEqual([
      'unknown',
      'unknown'
    ])
    expect(fates({ liveSessions: null, daemonProtocolVersion: null })).toEqual([
      'unknown',
      'unknown'
    ])
  })

  it('can wait for idle only on a count, or on an inventory', () => {
    const provable = (liveSessions: number | null, withInventory: boolean) =>
      classifyOrcadUpdateBlockingTerminals({
        listed,
        census: census({ liveSessions }),
        inventory: withInventory ? { daemon: null, inProcess: null } : null,
        attaches
      }).idleProvable
    expect(provable(2, false)).toBe(true)
    expect(provable(null, true)).toBe(true)
    // An uncounted daemon on a host without the inventory never shows it runs nothing.
    expect(provable(null, false)).toBe(false)
  })
})

describe('censusAfterEndingOrcadTerminals', () => {
  it('drops a generation once every terminal left is placed in another one', () => {
    const before = census({
      liveSessions: 3,
      inProcessSessions: 1,
      daemonProtocolVersion: null,
      daemonProtocolVersions: [52, 61]
    })
    const { terminals } = classifyOrcadUpdateBlockingTerminals({
      listed: [
        ...listed,
        { handle: 'term_d', ptyId: 'pty-d', worktreePath: '/srv/w', title: null }
      ],
      census: before,
      inventory: {
        daemon: [daemonEntry('pty-a', 61), daemonEntry('pty-b', 52)],
        inProcess: [{ ptyId: 'pty-d', cwd: null, foregroundProcess: null }]
      },
      attaches
    })
    expect(
      censusAfterEndingOrcadTerminals(before, terminals, new Set(['term_b', 'term_d']))
    ).toMatchObject({
      liveSessions: 1,
      inProcessSessions: 0,
      daemonProtocolVersion: 61,
      daemonProtocolVersions: [61]
    })
    // A terminal it cannot place keeps every generation counted.
    expect(
      censusAfterEndingOrcadTerminals(
        { ...before, liveSessions: 4 },
        terminals,
        new Set(['term_b', 'term_d'])
      )
    ).toMatchObject({ liveSessions: 2, daemonProtocolVersions: [52, 61] })
  })

  it('takes ended in-process terminals off an uncounted census', () => {
    const before = census({ liveSessions: null, daemonProtocolVersion: null, inProcessSessions: 2 })
    const { terminals } = classifyOrcadUpdateBlockingTerminals({
      listed,
      census: before,
      inventory: {
        daemon: [],
        inProcess: [
          { ptyId: 'pty-a', cwd: null, foregroundProcess: null },
          { ptyId: 'pty-b', cwd: null, foregroundProcess: null }
        ]
      },
      attaches
    })
    expect(
      censusAfterEndingOrcadTerminals(before, terminals, new Set(['term_a', 'term_b']))
    ).toMatchObject({ liveSessions: null, inProcessSessions: 0 })
  })
})
