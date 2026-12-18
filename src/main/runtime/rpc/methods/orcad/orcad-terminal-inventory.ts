import { defineMethod } from '../../core'
import {
  ORCAD_TERMINAL_INVENTORY_METHOD,
  type OrcadTerminalInventory
} from '../../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import type { PtyProcessInfo } from '../../../../providers/pty/process-info'

type InventoryEntry = NonNullable<OrcadTerminalInventory['inProcess']>[number]

function inventoryEntry(process: PtyProcessInfo): InventoryEntry {
  return {
    ptyId: process.id,
    cwd: process.cwd || null,
    foregroundProcess: process.foregroundProcess || null
  }
}

/** The in-process provider reports its live foreground process as the title, not as foregroundProcess. */
function inProcessEntry(process: PtyProcessInfo): InventoryEntry {
  return {
    ...inventoryEntry(process),
    foregroundProcess: process.foregroundProcess || process.title || null
  }
}

export const ORCAD_TERMINAL_INVENTORY_METHODS = [
  defineMethod({
    name: ORCAD_TERMINAL_INVENTORY_METHOD,
    permission: 'host-admin',
    share: 'not-shared',
    params: null,
    handler: async (): Promise<OrcadTerminalInventory> => {
      // Import lazily: daemon modules install xterm's global window and must not contaminate every dispatcher process.
      const { listInProcessTerminals, listLiveDaemonTerminals } =
        await import('../../../../daemon/providers/lifecycle/daemon-provider-state')
      const [daemon, inProcess] = await Promise.all([
        listLiveDaemonTerminals().catch(() => null),
        listInProcessTerminals().catch(() => null)
      ])
      return {
        daemon:
          daemon?.map((process) => ({
            ...inventoryEntry(process),
            protocolVersion: process.protocolVersion
          })) ?? null,
        inProcess: inProcess?.map(inProcessEntry) ?? null
      }
    }
  })
]
