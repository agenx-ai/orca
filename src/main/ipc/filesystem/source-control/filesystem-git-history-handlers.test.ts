import { beforeEach, expect, it, vi } from 'vitest'
import type { IpcMainInvokeEvent } from 'electron'
import type { IpcHandleListener } from '../../lazy-ipc-handle-group'
import type { FilesystemHandlerContext } from '../filesystem-handler-context'

const handlers = new Map<string, IpcHandleListener>()

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), removeHandler: vi.fn() }
}))
vi.mock('../../../git/source-control/blame/git-blame-read', () => ({ getBlame: vi.fn() }))
vi.mock('../../../git/source-control/blame/git-commit-line-diff', () => ({
  getCommitLineDiff: vi.fn()
}))
vi.mock('../../../providers/execution-host-provider-dispatch', () => ({
  requireReachableGitRoute: vi.fn()
}))
vi.mock('./wsl-gated-worktree-git-read', () => ({
  readWorktreeGitUnlessWslStopped: vi.fn()
}))

import { getCommitLineDiff } from '../../../git/source-control/blame/git-commit-line-diff'
import { requireReachableGitRoute } from '../../../providers/execution-host-provider-dispatch'
import { readWorktreeGitUnlessWslStopped } from './wsl-gated-worktree-git-read'
import { registerFilesystemGitHistoryHandlers } from './filesystem-git-history-handlers'

const OID = '34dc2d12519b4440cb6ecf27096b0a97d64ebb56'
const lineDiff = { previousOid: null, oldLine: null, newLine: 'const a = 1' }

function register(): void {
  const ipc = {
    handle: (channel: string, handler: IpcHandleListener): void => {
      handlers.set(channel, handler)
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the mocked reader never touches the store.
  registerFilesystemGitHistoryHandlers({ store: {} } as FilesystemHandlerContext, ipc)
}

async function invoke(args: Record<string, unknown>): Promise<unknown> {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handlers ignore the IPC event.
  return handlers.get('git:commitLineDiff')!({} as IpcMainInvokeEvent, args)
}

beforeEach(() => {
  vi.resetAllMocks()
  handlers.clear()
  vi.mocked(readWorktreeGitUnlessWslStopped).mockImplementation(
    async (_store, requestedPath, _wake, read) => read(requestedPath, {})
  )
  register()
})

it('reads the line diff for a validated repo-relative path', async () => {
  vi.mocked(getCommitLineDiff).mockResolvedValue(lineDiff)

  await expect(
    invoke({ worktreePath: '/repo', oid: OID, path: 'src/a.ts', originalLine: 3 })
  ).resolves.toEqual(lineDiff)
  expect(readWorktreeGitUnlessWslStopped).toHaveBeenCalledWith(
    expect.anything(),
    '/repo',
    false,
    expect.any(Function)
  )
  expect(getCommitLineDiff).toHaveBeenCalledWith(
    '/repo',
    { oid: OID, path: 'src/a.ts', originalLine: 3 },
    {}
  )
})

it('rejects a commit id that is not a full object id', async () => {
  await expect(
    invoke({ worktreePath: '/repo', oid: 'abc123', path: 'src/a.ts', originalLine: 3 })
  ).rejects.toThrow('Commit id must be a full git object id')
  expect(readWorktreeGitUnlessWslStopped).not.toHaveBeenCalled()
  expect(getCommitLineDiff).not.toHaveBeenCalled()
})

it('rejects a path that escapes the worktree', async () => {
  await expect(
    invoke({ worktreePath: '/repo', oid: OID, path: '../outside.ts', originalLine: 3 })
  ).rejects.toThrow('invalid_relative_path')
  expect(getCommitLineDiff).not.toHaveBeenCalled()
})

it('refuses direct SSH, where the local git route is not reachable', async () => {
  vi.mocked(requireReachableGitRoute).mockImplementationOnce(() => {
    throw Object.assign(new Error('SSH hosts are not served here'), {
      code: 'ssh_host_not_served'
    })
  })

  await expect(
    invoke({
      worktreePath: '/repo',
      oid: OID,
      path: 'src/a.ts',
      originalLine: 3,
      connectionId: 'ssh-1'
    })
  ).rejects.toMatchObject({ code: 'ssh_host_not_served' })
  expect(readWorktreeGitUnlessWslStopped).not.toHaveBeenCalled()
  expect(getCommitLineDiff).not.toHaveBeenCalled()
})
