import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFolderNestedGitSelector } from '../../../shared/folder-workspaces/folder-nested-git'
import { PATH_OUTSIDE_ALLOWED_DIRECTORIES } from '../../../shared/file-access/local-file-access'
import type { WorktreeMeta } from '../../../shared/worktree/meta-types'
import { OrcaRuntimeService } from '../orca-runtime'
import { withDurableRuntimeStore } from '../construction/test-context/runtime-durable-store-fixture'
import { RpcDispatcher } from '../rpc/dispatcher'
import { FILE_METHODS } from '../rpc/methods/files/files'

const watchInWatcherProcessMock = vi.hoisted(() => vi.fn())
vi.mock('./watch/file-watcher-host', () => ({
  closeFileExplorerWatcherInWatcherProcess: vi.fn(),
  watchFileExplorerInWatcherProcess: watchInWatcherProcessMock
}))

let base = ''
let linkedRoot = ''
let selector = ''

// The project is registered through a link whose real directory sits under no other allowed root.
beforeEach(async () => {
  watchInWatcherProcessMock.mockReset()
  base = await realpath(await mkdtemp(join(tmpdir(), 'orca-nested-file-target-')))
  const realRoot = join(base, 'real')
  const repo = join(realRoot, 'services', 'api')
  await mkdir(join(repo, '.git', 'objects'), { recursive: true })
  await mkdir(join(repo, '.git', 'refs'), { recursive: true })
  await writeFile(join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n')
  await writeFile(join(repo, 'README.md'), '# api\n')
  await mkdir(join(realRoot, 'web'))
  await writeFile(join(realRoot, 'web', 'secret.txt'), 'sibling\n')
  await symlink(join(realRoot, 'web', 'secret.txt'), join(repo, 'escape.txt'))
  linkedRoot = join(base, 'linked')
  await symlink(realRoot, linkedRoot)
  selector = createFolderNestedGitSelector(`folder-project::${linkedRoot}`, 'services/api')
})

afterEach(async () => {
  await rm(base, { recursive: true, force: true })
})

// No runtime test harness: it mocks file authorization, which these reads must pass for real.
function folderProjectRuntime() {
  const folderRepo = {
    id: 'folder-project',
    path: linkedRoot,
    displayName: 'work',
    badgeColor: 'gray',
    addedAt: 1,
    kind: 'folder' as const
  }
  const store = withDurableRuntimeStore({
    getRepos: () => [folderRepo],
    getRepo: (id: string) => (id === folderRepo.id ? folderRepo : undefined),
    getFolderWorkspaces: () => [],
    getProjectGroups: () => [],
    getAllWorktreeMeta: () => ({}),
    getWorktreeMeta: () => undefined,
    setWorktreeMeta: (_target: unknown, meta: Partial<WorktreeMeta>) => meta,
    getSettings: () => ({}),
    flushOrThrow: () => {}
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: fixture supplies only the store reads nested resolution and file authorization make.
  return new OrcaRuntimeService(store as never)
}

async function call(method: string, params: Record<string, unknown>) {
  const dispatcher = new RpcDispatcher({ runtime: folderProjectRuntime(), methods: FILE_METHODS })
  return dispatcher.dispatch({ id: 'req-1', authToken: 'tok', method, params })
}

type WatchFileEvent = { kind: string; absolutePath: string }
type WatchFrame =
  | { type: 'starting' | 'ready'; subscriptionId: string }
  | { type: 'changed'; worktree: string; events: WatchFileEvent[] }
  | { type: 'error'; message: string }
  | { type: 'end' }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseWatchFileEvent(value: unknown): WatchFileEvent {
  if (
    !isRecord(value) ||
    typeof value.absolutePath !== 'string' ||
    typeof value.kind !== 'string'
  ) {
    throw new Error('unexpected watch file event')
  }
  return { kind: value.kind, absolutePath: value.absolutePath }
}

function parseWatchFrame(value: unknown): WatchFrame {
  if (!isRecord(value) || typeof value.type !== 'string') {
    throw new Error('unexpected watch frame')
  }
  if (value.type === 'starting' || value.type === 'ready') {
    if (typeof value.subscriptionId !== 'string') {
      throw new Error('missing watch subscription id')
    }
    return { type: value.type, subscriptionId: value.subscriptionId }
  }
  if (value.type === 'changed') {
    if (typeof value.worktree !== 'string' || !Array.isArray(value.events)) {
      throw new Error('invalid changed watch frame')
    }
    return {
      type: 'changed',
      worktree: value.worktree,
      events: value.events.map(parseWatchFileEvent)
    }
  }
  if (value.type === 'error') {
    if (typeof value.message !== 'string') {
      throw new Error('missing watch error message')
    }
    return { type: 'error', message: value.message }
  }
  if (value.type === 'end') {
    return { type: 'end' }
  }
  throw new Error(`unexpected watch frame type: ${value.type}`)
}

describe('file RPCs on a repo nested in an "Open as Folder" project', () => {
  it('reads a file of the nested repo through the linked registered root', async () => {
    await expect(
      call('files.read', { worktree: `id:${selector}`, relativePath: 'README.md' })
    ).resolves.toMatchObject({
      ok: true,
      result: { worktree: selector, relativePath: 'README.md', content: '# api\n' }
    })
  })

  it('refuses a link out of the nested repo into a sibling', async () => {
    await expect(
      call('files.read', { worktree: `id:${selector}`, relativePath: 'escape.txt' })
    ).resolves.toMatchObject({
      ok: false,
      error: { message: expect.stringContaining(PATH_OUTSIDE_ALLOWED_DIRECTORIES) }
    })
  })

  it('still refuses writes through a nested selector', async () => {
    await expect(
      call('files.write', { worktree: `id:${selector}`, relativePath: 'README.md', content: 'x' })
    ).resolves.toMatchObject({ ok: false, error: { code: 'selector_not_found' } })
  })

  // Windows watches in-process rather than through the watcher host.
  it.skipIf(process.platform === 'win32')('watches the nested repo root', async () => {
    watchInWatcherProcessMock.mockResolvedValue(async () => {})
    await folderProjectRuntime().watchFileExplorer(`id:${selector}`, vi.fn())
    expect(watchInWatcherProcessMock.mock.calls[0]?.[0]).toBe(join(base, 'real', 'services', 'api'))
  })

  it.skipIf(process.platform === 'win32')(
    'does not deliver events from outside the nested repo root',
    async () => {
      let deliver: ((events: unknown[]) => void) | undefined
      watchInWatcherProcessMock.mockImplementationOnce(
        async (_rootPath: string, callback: (events: unknown[]) => void) => {
          deliver = callback
          return async () => {}
        }
      )
      const received = vi.fn()
      const release = await folderProjectRuntime().watchFileExplorer(`id:${selector}`, received)
      const nestedRoot = join(base, 'real', 'services', 'api')
      const inside = { kind: 'update' as const, absolutePath: join(nestedRoot, 'README.md') }
      deliver?.([
        inside,
        { kind: 'update', absolutePath: join(base, 'real', 'web', 'secret.txt') },
        { kind: 'update', absolutePath: `${nestedRoot}-other/file.txt` }
      ])
      expect(received).toHaveBeenCalledExactlyOnceWith([inside])
      await release()
    }
  )

  it.skipIf(process.platform === 'win32')(
    'streams nested watch changes with the worktree id unprefixed',
    async () => {
      let deliver: ((events: { kind: string; absolutePath: string }[]) => void) | undefined
      watchInWatcherProcessMock.mockImplementationOnce(
        async (
          _rootPath: string,
          callback: (events: { kind: string; absolutePath: string }[]) => void
        ) => {
          deliver = callback
          return async () => {}
        }
      )
      const frames: WatchFrame[] = []
      const controller = new AbortController()
      const dispatcher = new RpcDispatcher({
        runtime: folderProjectRuntime(),
        methods: FILE_METHODS
      })
      const stream = dispatcher.dispatchStreamingObjects(
        {
          id: 'watch-1',
          authToken: 'tok',
          method: 'files.watch',
          params: { worktree: `id:${selector}`, batchCadence: 'interval' }
        },
        (response) => {
          if (response.ok && response.streaming) {
            frames.push(parseWatchFrame(response.result))
          }
        },
        { signal: controller.signal }
      )

      await vi.waitFor(() => {
        expect(frames.some((frame) => frame.type === 'ready')).toBe(true)
      })
      const ready = frames.find((frame) => frame.type === 'ready')
      const starting = frames.find((frame) => frame.type === 'starting')
      const readySubscriptionId = ready?.type === 'ready' ? ready.subscriptionId : undefined
      expect(starting).toEqual({ type: 'starting', subscriptionId: readySubscriptionId })

      const inside = {
        kind: 'update',
        absolutePath: join(base, 'real', 'services', 'api', 'README.md')
      }
      deliver?.([inside])
      await vi.waitFor(() => {
        expect(frames.some((frame) => frame.type === 'changed')).toBe(true)
      })
      const changed = frames.find((frame) => frame.type === 'changed')
      expect(changed).toEqual({
        type: 'changed',
        worktree: selector,
        events: [inside]
      })
      controller.abort()
      await stream
    }
  )

  it.each([
    { method: 'files.list', params: {} },
    { method: 'files.listAll', params: {} },
    { method: 'files.search', params: { query: 'api' } },
    { method: 'files.searchPaths', params: { query: 'api', limit: 10 } },
    { method: 'files.stat', params: { relativePath: 'README.md' } },
    { method: 'files.readChunk', params: { relativePath: 'README.md', offset: 0, length: 5 } },
    { method: 'files.readDir', params: { relativePath: '' } },
    { method: 'files.readPreview', params: { relativePath: 'README.md' } },
    { method: 'files.listMarkdownDocuments', params: {} },
    { method: 'files.pathsExist', params: { relativePaths: ['README.md'] } },
    {
      method: 'files.hostPathsExist',
      params: { paths: [join(base, 'real', 'services', 'api', 'README.md')] }
    },
    { method: 'files.write', params: { relativePath: 'README.md', content: 'x' } },
    {
      method: 'files.writeIfUnchanged',
      params: {
        relativePath: 'README.md',
        content: 'x',
        diskPrecondition: { expectedSignature: 'sig' }
      }
    },
    {
      method: 'files.writeBase64',
      params: { relativePath: 'README.md', contentBase64: 'eA==' }
    },
    {
      method: 'files.writeBase64Chunk',
      params: { relativePath: 'README.md', contentBase64: 'eA==' }
    },
    { method: 'files.createFile', params: { relativePath: 'new.txt' } },
    { method: 'files.createDir', params: { relativePath: 'new-dir' } },
    { method: 'files.createDirNoClobber', params: { relativePath: 'new-dir' } },
    { method: 'files.rename', params: { oldRelativePath: 'README.md', newRelativePath: 'R.md' } },
    {
      method: 'files.copy',
      params: { sourceRelativePath: 'README.md', destinationRelativePath: 'R.md' }
    },
    { method: 'files.delete', params: { relativePath: 'README.md' } },
    { method: 'files.formatText', params: { relativePath: 'README.md', content: 'x' } }
  ])('still refuses $method through a nested selector', async ({ method, params }) => {
    await expect(call(method, { worktree: `id:${selector}`, ...params })).resolves.toMatchObject({
      ok: false,
      error: { code: 'selector_not_found' }
    })
  })
})
