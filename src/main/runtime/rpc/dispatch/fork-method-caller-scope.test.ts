import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrcaRuntimeService } from '../../orca-runtime'
import { partialRuntimeStore } from '../../construction/test-context/runtime-store-partial-fixture'
import { RpcDispatcher } from '../dispatcher'
import { eraseRpcMethods } from '../core'
import type { RpcCallerScope } from '../callers/rpc-caller-scope'
import { FOLDER_REPO_METHODS } from '../methods/projects/folder-repos-rpc-methods'
import { GIT_METHODS } from '../methods/source-control/git/git'
import { ORCAD_TERMINAL_INVENTORY_METHODS } from '../methods/orcad/orcad-terminal-inventory'
import { ORCAD_TERMINAL_INVENTORY_METHOD } from '../../../../shared/remote-runtime/orcad-lifecycle/orcad-update-blocking-terminals'
import type { GitStatusResult } from '../../../../shared/git/status/git-status-types'
import type { GitHistoryResult } from '../../../../shared/git/history/git-history-types'

const listLiveDaemonTerminals = vi.hoisted(() => vi.fn())
const listInProcessTerminals = vi.hoisted(() => vi.fn())

vi.mock('../../../daemon/providers/lifecycle/daemon-provider-state', () => ({
  listLiveDaemonTerminals,
  listInProcessTerminals
}))

const OWNER_SCOPE: RpcCallerScope = { kind: 'owner' }
const PAIRED_SCOPE: RpcCallerScope = { kind: 'runtime-paired', grants: [] }
const BOT_SHARE_SCOPE: RpcCallerScope = {
  kind: 'bot-share',
  botId: 'bot-shared',
  accountId: 'acct-teammate'
}

const STATUS_RESULT: GitStatusResult = {
  entries: [],
  conflictOperation: 'unknown'
}
const HISTORY_RESULT: GitHistoryResult = {
  items: [],
  hasIncomingChanges: false,
  hasOutgoingChanges: false,
  hasMore: false,
  limit: 50
}

let folder: string
let runtime: OrcaRuntimeService
let dispatcher: RpcDispatcher
let getRuntimeGitStatus: ReturnType<typeof vi.spyOn>
let getRuntimeGitHistory: ReturnType<typeof vi.spyOn>
let listRuntimeGitWorktrees: ReturnType<typeof vi.spyOn>
let listRuntimeGitContributors: ReturnType<typeof vi.spyOn>

beforeEach(async () => {
  folder = await realpath(await mkdtemp(join(tmpdir(), 'orca-fork-scope-')))
  runtime = new OrcaRuntimeService(partialRuntimeStore({ getRepos: () => [] }))
  vi.spyOn(runtime, 'resolveRuntimeFileTarget').mockResolvedValue({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: folderRepos handlers read only worktree.path and executionHostId.
    worktree: { path: folder } as never,
    executionHostId: 'local'
  })
  getRuntimeGitStatus = vi.spyOn(runtime, 'getRuntimeGitStatus').mockResolvedValue(STATUS_RESULT)
  getRuntimeGitHistory = vi.spyOn(runtime, 'getRuntimeGitHistory').mockResolvedValue(HISTORY_RESULT)
  listRuntimeGitWorktrees = vi.spyOn(runtime, 'listRuntimeGitWorktrees').mockResolvedValue([])
  listRuntimeGitContributors = vi.spyOn(runtime, 'listRuntimeGitContributors').mockResolvedValue([])
  listLiveDaemonTerminals.mockReset().mockResolvedValue([
    {
      id: 'daemon-pty-1',
      cwd: '/srv/app',
      title: 'shell',
      foregroundProcess: 'vim',
      protocolVersion: 7
    }
  ])
  listInProcessTerminals.mockReset().mockResolvedValue([
    {
      id: 'in-process-pty-1',
      cwd: '/srv/app',
      title: 'node server.js'
    }
  ])
  dispatcher = new RpcDispatcher({
    runtime,
    methods: [...FOLDER_REPO_METHODS, ...GIT_METHODS, ...ORCAD_TERMINAL_INVENTORY_METHODS]
  })
})

afterEach(async () => {
  vi.restoreAllMocks()
  await rm(folder, { recursive: true, force: true })
})

async function call(
  scope: RpcCallerScope,
  method: string,
  params: unknown
): Promise<Awaited<ReturnType<RpcDispatcher['dispatch']>>> {
  return dispatcher.dispatch(
    { id: `${method}-${scope.kind}`, authToken: 'test', method, params },
    { callerScope: scope }
  )
}

describe('fork RPC methods keep caller-scope permissions through the dispatcher', () => {
  it.each([
    { scopeName: 'owner', scope: OWNER_SCOPE },
    { scopeName: 'complete runtime-paired', scope: PAIRED_SCOPE }
  ])(
    'lets $scopeName calls reach the folder scan, exclusion, terminal inventory and Git handlers',
    async ({ scope }) => {
      const settings = await call(scope, 'folderRepos.settings', { folderWorktree: 'folder:f1' })
      expect(settings).toMatchObject({ ok: true, result: { folderPath: folder } })

      const scan = await call(scope, 'folderRepos.scan', {
        folderWorktree: 'folder:f1',
        scanId: `scan-${scope.kind}`,
        options: { timeoutMs: null }
      })
      expect(scan).toMatchObject({
        ok: true,
        result: { folderPath: folder, repos: [], stopped: false, timedOut: false }
      })

      const progress = await call(scope, 'folderRepos.scanProgress', {
        folderWorktree: 'folder:f1',
        scanId: `scan-${scope.kind}`
      })
      expect(progress).toMatchObject({ ok: true, result: { active: false, reposFound: 0 } })

      const stop = await call(scope, 'folderRepos.cancelScan', {
        folderWorktree: 'folder:f1',
        scanId: `scan-${scope.kind}`
      })
      expect(stop).toMatchObject({ ok: true, result: { cancelled: false } })

      const exclude = await call(scope, 'folderRepos.exclude', {
        folderWorktree: 'folder:f1',
        relativePath: 'vendor/lib'
      })
      expect(exclude).toMatchObject({ ok: true, result: { relativePath: 'vendor/lib' } })

      const inventory = await call(scope, ORCAD_TERMINAL_INVENTORY_METHOD, null)
      expect(inventory).toMatchObject({
        ok: true,
        result: {
          daemon: [
            {
              ptyId: 'daemon-pty-1',
              cwd: '/srv/app',
              foregroundProcess: 'vim',
              protocolVersion: 7
            }
          ],
          inProcess: [
            { ptyId: 'in-process-pty-1', cwd: '/srv/app', foregroundProcess: 'node server.js' }
          ]
        }
      })

      expect(
        await call(scope, 'git.status', {
          worktree: 'id:wt-1',
          includeIgnored: true
        })
      ).toMatchObject({ ok: true, result: STATUS_RESULT })
      expect(getRuntimeGitStatus).toHaveBeenCalledWith('id:wt-1', {
        includeIgnored: true,
        admissionTier: 'status'
      })

      expect(
        await call(scope, 'git.history', {
          worktree: 'id:wt-1',
          path: 'src/app.ts',
          limit: 20
        })
      ).toMatchObject({ ok: true, result: HISTORY_RESULT })
      expect(getRuntimeGitHistory).toHaveBeenCalledWith(
        'id:wt-1',
        { path: 'src/app.ts', limit: 20 },
        false
      )

      expect(await call(scope, 'git.worktreeList', { worktree: 'id:wt-1' })).toMatchObject({
        ok: true,
        result: []
      })
      expect(listRuntimeGitWorktrees).toHaveBeenCalledWith('id:wt-1', false)

      expect(
        await call(scope, 'git.contributors', { worktree: 'id:wt-1', scope: 'head' })
      ).toMatchObject({ ok: true, result: [] })
      expect(listRuntimeGitContributors).toHaveBeenCalledWith('id:wt-1', 'head', false)
    }
  )

  it('refuses every Git, folder scan and terminal inventory method for a shared bot caller', async () => {
    const methodNames = [
      ...new Set(
        eraseRpcMethods([
          ...FOLDER_REPO_METHODS,
          ...GIT_METHODS,
          ...ORCAD_TERMINAL_INVENTORY_METHODS
        ]).map((method) => method.name)
      )
    ]
    expect(methodNames).toEqual(
      expect.arrayContaining([
        'git.status',
        'git.history',
        'git.worktreeList',
        'git.contributors',
        'folderRepos.scan',
        'folderRepos.scanProgress',
        'folderRepos.cancelScan',
        'folderRepos.exclude',
        ORCAD_TERMINAL_INVENTORY_METHOD
      ])
    )

    for (const method of methodNames) {
      await expect(call(BOT_SHARE_SCOPE, method, {})).resolves.toMatchObject({
        ok: false,
        error: {
          code: 'forbidden',
          message: `Method '${method}' is not available to a shared agent's teammates`
        }
      })
    }
    expect(getRuntimeGitStatus).not.toHaveBeenCalled()
    expect(getRuntimeGitHistory).not.toHaveBeenCalled()
    expect(listRuntimeGitWorktrees).not.toHaveBeenCalled()
    expect(listRuntimeGitContributors).not.toHaveBeenCalled()
    expect(listLiveDaemonTerminals).not.toHaveBeenCalled()
    expect(listInProcessTerminals).not.toHaveBeenCalled()
  })
})
