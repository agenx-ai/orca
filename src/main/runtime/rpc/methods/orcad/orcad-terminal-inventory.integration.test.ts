import '../../../../daemon/pty-subprocess/testing/mock-descendant-sweep'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DaemonServer } from '../../../../daemon/server/daemon-server'
import { DaemonPtyAdapter } from '../../../../daemon/providers/adapter/daemon-pty-adapter'
import { getDaemonSocketPath } from '../../../../daemon/launch/daemon-spawner'
import type { SubprocessHandle } from '../../../../daemon/sessions/session-subprocess-handle'
import { DegradedDaemonPtyProvider } from '../../../../daemon/providers/routing/degraded-daemon-pty-provider'
import {
  disconnectDaemon,
  replaceDaemonProvider
} from '../../../../daemon/providers/lifecycle/daemon-provider-state'
import { LocalPtyProvider } from '../../../../providers/local-pty/local-pty-provider'
import { setLocalPtyProvider } from '../../../../ipc/pty/provider/registry'
import { OrcaRuntimeService } from '../../../orca-runtime'
import { partialRuntimeStore } from '../../../construction/test-context/runtime-store-partial-fixture'
import { RpcDispatcher } from '../../dispatcher'
import {
  ORCAD_RUNTIME_CAPABILITIES,
  ORCAD_TERMINAL_INVENTORY_RUNTIME_CAPABILITY
} from '../../../../../shared/remote-runtime/protocol/orcad-runtime-capabilities'
import {
  ORCAD_TERMINAL_INVENTORY_METHOD,
  OrcadTerminalInventorySchema
} from '../../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import { ORCAD_TERMINAL_INVENTORY_METHODS } from './orcad-terminal-inventory'

function stubSubprocess(foreground: string): SubprocessHandle {
  let onExit: ((code: number) => void) | undefined
  const exit = (): void => onExit?.(0)
  return {
    pid: process.pid,
    getForegroundProcess: () => foreground,
    write() {},
    resize() {},
    signal() {},
    onData() {},
    dispose() {},
    kill: exit,
    forceKill: exit,
    terminateOwnedTree: () => 'unavailable' as const,
    onExit(callback: (code: number) => void) {
      onExit = callback
    }
  }
}

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).toReversed()) {
    await cleanup().catch(() => {})
  }
  setLocalPtyProvider(new LocalPtyProvider())
})

describe.skipIf(process.platform === 'win32')(
  'orcad terminal inventory from real providers',
  () => {
    it('advertises the capability and separates real daemon and in-process PTYs over RPC', async () => {
      expect(ORCAD_RUNTIME_CAPABILITIES).toContain(ORCAD_TERMINAL_INVENTORY_RUNTIME_CAPABILITY)
      const root = mkdtempSync(join(tmpdir(), 'orcad-inventory-'))
      const daemonCwd = join(root, 'daemon-cwd')
      const localCwd = join(root, 'local-cwd')
      const dir = await import('node:fs/promises').then(async (fs) => {
        await fs.mkdir(daemonCwd, { recursive: true })
        await fs.mkdir(localCwd, { recursive: true })
        return root
      })
      cleanups.push(async () => rmSync(dir, { recursive: true, force: true }))

      const socketPath = getDaemonSocketPath(dir)
      const tokenPath = join(dir, 'daemon.token')
      const server = new DaemonServer({
        socketPath,
        tokenPath,
        spawnSubprocess: () => stubSubprocess('vim'),
        hostTerminalLedgerDir: join(dir, 'terminals')
      })
      await server.start()
      cleanups.push(async () => server.shutdown())
      const adapter = new DaemonPtyAdapter({ socketPath, tokenPath })
      cleanups.push(async () => {
        adapter.dispose()
        await disconnectDaemon()
      })
      const daemonSpawn = await adapter.spawn({
        sessionId: 'daemon-pty-1',
        cols: 80,
        rows: 24,
        cwd: daemonCwd
      })
      expect(daemonSpawn.id).toBe('daemon-pty-1')

      const localProvider = new LocalPtyProvider({ getDefaultShell: () => '/bin/sh' })
      const degraded = new DegradedDaemonPtyProvider({
        current: adapter,
        legacy: [],
        fallback: localProvider
      })
      replaceDaemonProvider(degraded)
      const localSpawn = await localProvider.spawn({ cols: 80, rows: 24, cwd: localCwd })
      cleanups.push(async () => {
        await localProvider.shutdown(localSpawn.id, { immediate: true })
      })

      const dispatcher = new RpcDispatcher({
        runtime: new OrcaRuntimeService(partialRuntimeStore()),
        methods: ORCAD_TERMINAL_INVENTORY_METHODS
      })
      const response = await dispatcher.dispatch({
        id: 'terminal-inventory-real',
        authToken: 'test',
        method: ORCAD_TERMINAL_INVENTORY_METHOD,
        params: null
      })
      expect(response).toMatchObject({ id: 'terminal-inventory-real', ok: true })
      if (!response.ok) {
        throw new Error(response.error.message)
      }
      const inventory = OrcadTerminalInventorySchema.parse(response.result)
      expect(inventory).toMatchObject({
        daemon: [
          {
            ptyId: 'daemon-pty-1',
            cwd: daemonCwd,
            foregroundProcess: 'vim',
            protocolVersion: expect.any(Number)
          }
        ],
        inProcess: [{ ptyId: localSpawn.id, cwd: localCwd }]
      })
      expect(inventory.daemon).toHaveLength(1)
      expect(inventory.inProcess).toHaveLength(1)
    })
  }
)
