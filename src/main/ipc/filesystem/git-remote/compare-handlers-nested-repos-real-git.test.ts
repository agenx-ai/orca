import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IpcHandleListener } from '../../lazy-ipc-handle-group'
import { addLocalRepoFromPath } from '../../repos/local-repo-registration'
import { createSenderScopedRequestCancellations } from '../../renderer-requests/sender-scoped-request-cancellation'
import { Store } from '../../../persistence/loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore
} from '../../../persistence/persistence-test-harness'
import {
  createFilesystemHandlerContext,
  type FilesystemHandlerContext
} from '../filesystem-handler-context'
import { registerGitRemoteCompareHandlers } from './compare-handlers'

const execFileAsync = promisify(execFile)

vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('../../../wsl/filesystem/wsl-unc-access-gate', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  assertWslUncPathRunning: vi.fn()
}))
vi.mock('../../preflight/preflight-wsl-refusal-retry', () => ({
  broadcastWhenRefusedWslDistroRuns: vi.fn()
}))

async function git(cwd: string, ...args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('git', args, { cwd })
  return stdout.trim()
}

async function createBranchRepo(
  path: string,
  filePrefix: string
): Promise<{ baseOid: string; headOid: string }> {
  await mkdir(path, { recursive: true })
  await git(path, 'init', '-q', '-b', 'main')
  await git(path, 'config', 'user.name', 'Test')
  await git(path, 'config', 'user.email', 'test@example.test')
  await git(path, 'config', 'commit.gpgsign', 'false')
  await git(path, 'config', 'core.hooksPath', '')
  await writeFile(join(path, `base-${filePrefix}.txt`), 'base\n')
  await git(path, 'add', '.')
  await git(path, 'commit', '-qm', 'base')
  await git(path, 'checkout', '-qb', 'feature')
  await writeFile(join(path, `feature-${filePrefix}.txt`), 'feature\n')
  await git(path, 'add', '.')
  await git(path, 'commit', '-qm', 'feature')
  const headOid = await git(path, 'rev-parse', 'refs/heads/feature')
  await git(path, 'checkout', '-q', 'main')
  return { baseOid: await git(path, 'rev-parse', 'refs/heads/main'), headOid }
}

let sandbox: string
let handlers: Map<string, IpcHandleListener>

async function invoke(channel: string, args: unknown): Promise<unknown> {
  const listener = handlers.get(channel)
  if (!listener) {
    throw new Error(`No handler for ${channel}`)
  }
  const result: unknown = await Reflect.apply(listener, undefined, [{}, args])
  return result
}

beforeEach(async () => {
  handlers = new Map()
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-compare-nested-ipc-')))
})

afterEach(async () => {
  await closeTestStores()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

describe('branch compare IPC for nested repositories', () => {
  it('compares same-named branches against each explicitly targeted nested repository', async () => {
    const folder = join(sandbox, 'workspace')
    const repoA = join(folder, 'a')
    const repoB = join(folder, 'b')
    const a = await createBranchRepo(repoA, 'a')
    const b = await createBranchRepo(repoB, 'b')
    const store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
    const addedFolder = await addLocalRepoFromPath(store, folder, 'folder')
    const addedA = await addLocalRepoFromPath(store, repoA, 'git')
    const addedB = await addLocalRepoFromPath(store, repoB, 'git')
    if ('error' in addedFolder) {
      throw new Error(addedFolder.error)
    }
    if ('error' in addedA) {
      throw new Error(addedA.error)
    }
    if ('error' in addedB) {
      throw new Error(addedB.error)
    }

    const context: FilesystemHandlerContext = createFilesystemHandlerContext(
      store,
      undefined,
      createSenderScopedRequestCancellations(),
      createSenderScopedRequestCancellations()
    )
    registerGitRemoteCompareHandlers(context, {
      handle: (channel, listener) => {
        handlers.set(channel, listener)
      }
    })

    const resultA = await invoke('git:branchCompare', {
      worktreePath: repoA,
      baseRef: 'refs/heads/main',
      headRef: 'refs/heads/feature'
    })
    expect(resultA).toMatchObject({
      summary: {
        baseRef: 'refs/heads/main',
        baseOid: a.baseOid,
        compareRef: 'feature',
        headOid: a.headOid,
        status: 'ready'
      },
      entries: [{ path: 'feature-a.txt' }]
    })

    const resultB = await invoke('git:branchCompare', {
      worktreePath: repoB,
      baseRef: 'refs/heads/main',
      headRef: 'refs/heads/feature'
    })
    expect(resultB).toMatchObject({
      summary: {
        baseRef: 'refs/heads/main',
        baseOid: b.baseOid,
        compareRef: 'feature',
        headOid: b.headOid,
        status: 'ready'
      },
      entries: [{ path: 'feature-b.txt' }]
    })
    expect(a.baseOid).not.toBe(b.baseOid)
    expect(a.headOid).not.toBe(b.headOid)
  })
})
