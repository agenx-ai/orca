import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { FsChangeEvent } from '../../../../shared/file-watch/filesystem-change-event'
import type { PluginWorkspaceFilesChanged } from '../../../../shared/plugins/events/plugin-events'
import { PluginWorkspaceFileWatches } from '../../../plugins/events/plugin-workspace-file-watches'
import { pluginRuntimeFileWatch } from '../../../plugins/runtime/plugin-runtime-file-watch'
import { executePluginHostCall } from '../../../plugins/workers/host-api/plugin-host-methods'
import { bindPluginHostServices } from '../../../plugins/workers/host-api/plugin-host-service-bindings'
import type { FileWatchStreamRuntime } from '../../rpc/methods/files/file-watch-stream-lifecycle'
import { watchWindowsRuntimeFileExplorer } from './windows-file-watch'

describe('watchWindowsRuntimeFileExplorer', () => {
  // libuv before 1.53 re-arms a deleted watched directory forever without an fs.watch error.
  it.runIf(process.platform === 'win32')(
    'ends the watch with a terminal error when its root directory is deleted',
    async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      const root = mkdtempSync(join(tmpdir(), 'orca-windows-file-watch-'))
      const batches: FsChangeEvent[][] = []
      const terminalErrors: string[] = []
      const dispose = watchWindowsRuntimeFileExplorer(
        root,
        (events) => batches.push(events),
        (error) => terminalErrors.push(error.message)
      )
      try {
        rmSync(root, { recursive: true, force: true })

        await vi.waitFor(() => expect(terminalErrors).toEqual(['File watcher root was deleted']), {
          timeout: 5_000
        })
        expect(batches.at(-1)).toEqual([{ kind: 'overflow', absolutePath: root }])
        await expect(dispose()).resolves.toBeUndefined()
      } finally {
        consoleError.mockRestore()
        rmSync(root, { recursive: true, force: true })
      }
    }
  )

  it.runIf(process.platform === 'win32')(
    'keeps legacy overflow while opted-in desktop consumers get filenames',
    async () => {
      const root = mkdtempSync(join(tmpdir(), 'orca-windows-file-watch-'))
      const file = join(root, 'board.md')
      const coarse: FsChangeEvent[] = []
      const precise: FsChangeEvent[] = []
      const dispose = watchWindowsRuntimeFileExplorer(
        root,
        (events) => coarse.push(...events),
        (error) => {
          throw error
        },
        (event) => precise.push(event)
      )
      try {
        writeFileSync(file, 'board')
        await vi.waitFor(
          () => {
            expect(precise).toContainEqual(expect.objectContaining({ absolutePath: file }))
            expect(coarse).toContainEqual({ kind: 'overflow', absolutePath: root })
          },
          { timeout: 5_000 }
        )
      } finally {
        await dispose()
        rmSync(root, { recursive: true, force: true })
      }
    }
  )
  it.runIf(process.platform === 'win32')(
    'delivers real file relative paths to a plugin watch started through watchStart',
    async () => {
      const root = mkdtempSync(join(tmpdir(), 'orca-windows-plugin-watch-'))
      const boardDir = join(root, '.orca-board')
      mkdirSync(boardDir, { recursive: true })
      let disposed = false
      const cleanups = new Map<string, () => void | Promise<void>>()
      const runtime: FileWatchStreamRuntime = {
        async watchFileExplorer(_worktree, callback, onTerminalError, _signal, options) {
          options?.onRootPath?.(root)
          const close = watchWindowsRuntimeFileExplorer(
            root,
            callback,
            (error) => onTerminalError?.(error),
            (event) => callback([event])
          )
          return async () => {
            await close()
            disposed = true
          }
        },
        registerSubscriptionCleanup: (id, cleanup) => {
          cleanups.set(id, cleanup)
        },
        retrySubscriptionCleanupAfter: () => undefined,
        cleanupSubscription: (id) => {
          const cleanup = cleanups.get(id)
          if (cleanup) {
            cleanups.delete(id)
            void Promise.resolve(cleanup()).catch(() => undefined)
          }
        },
        cleanupSubscriptionAndWait: async (id) => {
          const cleanup = cleanups.get(id)
          if (cleanup) {
            cleanups.delete(id)
            await cleanup()
          }
        }
      }
      const events: PluginWorkspaceFilesChanged[] = []
      const watches = new PluginWorkspaceFileWatches((_pluginId, event) => {
        events.push(event)
      })
      const hostServices = bindPluginHostServices({
        pluginsDataDir: '',
        workspaceFileWatches: watches,
        declaresWorkspaceFileEvents: true,
        delegate: {
          callRuntime: async (method) =>
            method === 'worktree.show'
              ? { worktree: { id: 'workspace-1', path: root, hostId: 'local' } }
              : undefined,
          watchRuntimeFiles: pluginRuntimeFileWatch(runtime, '', async () => {
            throw new Error('a local watch must not use a paired environment')
          }),
          resolveActiveWorktreeContext: async () => null,
          listTerminals: async () => ({ terminals: [] }),
          sendTerminal: async () => ({ accepted: false }),
          dispatchPluginNotification: async () => ({ delivered: false })
        }
      })
      const call = (method: string, params: unknown) =>
        executePluginHostCall({
          pluginId: 'test.windows',
          method,
          params,
          surface: 'worker',
          grantedCapabilities: ['files:read'],
          services: hostServices,
          audit: { record: async () => undefined },
          scope: { assertActive: () => undefined, signal: new AbortController().signal }
        })
      let watchId: string | undefined
      try {
        const started = await call('workspaceFiles.watchStart', { workspaceId: 'workspace-1' })
        expect(started).toMatchObject({ ok: true, value: { watchId: expect.any(String) } })
        if (!started.ok) {
          throw new Error('watchStart failed')
        }
        if (
          typeof started.value !== 'object' ||
          started.value === null ||
          !('watchId' in started.value) ||
          typeof started.value.watchId !== 'string'
        ) {
          throw new Error('watchStart returned no watchId')
        }
        watchId = started.value.watchId
        writeFileSync(join(boardDir, 'card.md'), 'hello')
        await vi.waitFor(
          () => {
            const event = events.find(
              (candidate) => candidate.relativePath === '.orca-board/card.md'
            )
            expect(event).toBeDefined()
            expect(event).toEqual({
              workspaceId: 'workspace-1',
              relativePath: '.orca-board/card.md',
              kind: 'update'
            })
          },
          { timeout: 5_000 }
        )
        expect(JSON.stringify(events)).not.toContain(root.replaceAll('\\', '\\\\'))
        const stopped = await call('workspaceFiles.watchStop', { watchId })
        expect(stopped).toEqual({ ok: true, value: { ok: true } })
        await vi.waitFor(() => expect(disposed).toBe(true), { timeout: 15_000 })
      } finally {
        if (watchId) {
          watches.stop('test.windows', watchId)
        }
        rmSync(root, { recursive: true, force: true })
      }
    }
  )
})
