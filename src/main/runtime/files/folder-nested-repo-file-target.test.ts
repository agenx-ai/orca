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
})
