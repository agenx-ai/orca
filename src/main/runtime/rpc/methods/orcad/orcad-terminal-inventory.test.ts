import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OrcaRuntimeService } from '../../../orca-runtime'
import { partialRuntimeStore } from '../../../construction/test-context/runtime-store-partial-fixture'
import { RpcDispatcher } from '../../dispatcher'
import {
  ORCAD_RUNTIME_CAPABILITIES,
  ORCAD_TERMINAL_INVENTORY_RUNTIME_CAPABILITY
} from '../../../../../shared/remote-runtime/protocol/orcad-runtime-capabilities'
import { ORCAD_TERMINAL_INVENTORY_METHOD } from '../../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import { ORCAD_TERMINAL_INVENTORY_METHODS } from './orcad-terminal-inventory'

const listLiveDaemonTerminals = vi.hoisted(() => vi.fn())
const listInProcessTerminals = vi.hoisted(() => vi.fn())

vi.mock('../../../../daemon/providers/lifecycle/daemon-provider-state', () => ({
  listLiveDaemonTerminals,
  listInProcessTerminals
}))

function dispatcher(): RpcDispatcher {
  return new RpcDispatcher({
    runtime: new OrcaRuntimeService(partialRuntimeStore()),
    methods: ORCAD_TERMINAL_INVENTORY_METHODS
  })
}

async function callInventory() {
  return dispatcher().dispatch({
    id: 'terminal-inventory-1',
    authToken: 'test',
    method: ORCAD_TERMINAL_INVENTORY_METHOD,
    params: null
  })
}

beforeEach(() => {
  listLiveDaemonTerminals.mockReset()
  listInProcessTerminals.mockReset()
})

describe('orcad.terminalInventory RPC', () => {
  it('is advertised and returns registered daemon PTYs plus unattached in-process PTYs', async () => {
    expect(ORCAD_RUNTIME_CAPABILITIES).toContain(ORCAD_TERMINAL_INVENTORY_RUNTIME_CAPABILITY)
    listLiveDaemonTerminals.mockResolvedValue([
      {
        id: 'daemon-pty-1',
        cwd: '/srv/app',
        title: 'shell',
        foregroundProcess: 'vim',
        protocolVersion: 7
      },
      {
        id: 'daemon-pty-2',
        cwd: '',
        title: 'shell',
        protocolVersion: 6
      }
    ])
    listInProcessTerminals.mockResolvedValue([
      {
        id: 'in-process-pty-1',
        cwd: '/home/me',
        title: 'node server.js'
      },
      {
        id: 'in-process-pty-2',
        cwd: '',
        title: 'bash',
        foregroundProcess: 'top'
      }
    ])

    await expect(callInventory()).resolves.toEqual({
      id: 'terminal-inventory-1',
      ok: true,
      result: {
        daemon: [
          {
            ptyId: 'daemon-pty-1',
            cwd: '/srv/app',
            foregroundProcess: 'vim',
            protocolVersion: 7
          },
          {
            ptyId: 'daemon-pty-2',
            cwd: null,
            foregroundProcess: null,
            protocolVersion: 6
          }
        ],
        inProcess: [
          {
            ptyId: 'in-process-pty-1',
            cwd: '/home/me',
            foregroundProcess: 'node server.js'
          },
          {
            ptyId: 'in-process-pty-2',
            cwd: null,
            foregroundProcess: 'top'
          }
        ]
      },
      _meta: expect.any(Object)
    })
  })

  it('returns null for an unavailable inventory and [] for an empty one', async () => {
    const daemonEntry = {
      id: 'daemon-pty-1',
      cwd: '/srv/app',
      title: 'shell',
      protocolVersion: 7
    }
    const inProcessEntry = { id: 'in-process-pty-1', cwd: '/srv/app', title: 'shell' }

    listLiveDaemonTerminals.mockRejectedValueOnce(new Error('daemon unreachable'))
    listInProcessTerminals.mockResolvedValueOnce([inProcessEntry])
    await expect(callInventory()).resolves.toMatchObject({
      ok: true,
      result: {
        daemon: null,
        inProcess: [{ ptyId: 'in-process-pty-1', cwd: '/srv/app', foregroundProcess: 'shell' }]
      }
    })

    listLiveDaemonTerminals.mockResolvedValueOnce([daemonEntry])
    listInProcessTerminals.mockRejectedValueOnce(new Error('in-process provider unavailable'))
    await expect(callInventory()).resolves.toMatchObject({
      ok: true,
      result: {
        daemon: [
          {
            ptyId: 'daemon-pty-1',
            cwd: '/srv/app',
            foregroundProcess: null,
            protocolVersion: 7
          }
        ],
        inProcess: null
      }
    })

    listLiveDaemonTerminals.mockResolvedValueOnce([])
    listInProcessTerminals.mockResolvedValueOnce([])
    await expect(callInventory()).resolves.toMatchObject({
      ok: true,
      result: { daemon: [], inProcess: [] }
    })
  })
})
