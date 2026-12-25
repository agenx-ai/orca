import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Store } from '../../../../../persistence/loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore
} from '../../../../../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../../../../orca-runtime'
import type { RpcCallerScope } from '../../../callers/rpc-caller-scope'
import type { RpcRequest, RpcResponse } from '../../../core'
import { RpcDispatcher } from '../../../dispatcher'
import { CLIENT_UI_METHODS } from '../../client-state/client-ui'
import { WORKTREE_METHODS } from '../../workspaces/worktree'
import { GIT_METHODS } from './git'

const SELECTOR = 'id:repo-1::/work/repo'
const PAIRED: RpcCallerScope = { kind: 'runtime-paired', grants: [] }
const BASE_OID = 'a'.repeat(40)
const TIP_OID = 'b'.repeat(40)
const STASH_OID = 'abc1234def'

let sandbox: string
let runtime: OrcaRuntimeService
let dispatcher: RpcDispatcher

async function call(method: string, params: unknown): Promise<RpcResponse> {
  return await dispatcher.dispatch(
    { id: 'client-request', authToken: 'test', method, params } satisfies RpcRequest,
    { callerScope: PAIRED }
  )
}

beforeEach(async () => {
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-git-schema-dispatch-')))
  const store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  runtime = new OrcaRuntimeService(store)
  dispatcher = new RpcDispatcher({
    runtime,
    methods: [...GIT_METHODS, ...WORKTREE_METHODS, ...CLIENT_UI_METHODS]
  })
})

afterEach(async () => {
  await closeTestStores()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

describe('client RPC schema dispatch preserves fork parameters', () => {
  it('preserves amend, stash OID and range history values and rejects invalid values before the handler', async () => {
    const commit = vi.spyOn(runtime, 'commitRuntimeGit').mockResolvedValue({ success: true })
    vi.spyOn(runtime, 'runRuntimeGitUserAct').mockImplementation((_selector, act) => act())
    const applyStash = vi.spyOn(runtime, 'applyRuntimeGitStash').mockResolvedValue({ ok: true })
    const history = vi.spyOn(runtime, 'getRuntimeGitHistory').mockResolvedValue({
      items: [],
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      hasMore: false,
      limit: 50
    })

    expect(
      await call('git.commit', { worktree: SELECTOR, message: 'amend me', amend: true })
    ).toMatchObject({ ok: true })
    expect(commit).toHaveBeenCalledWith(SELECTOR, 'amend me', { amend: true })

    commit.mockClear()
    expect(
      await call('git.commit', { worktree: SELECTOR, message: 'bad amend', amend: 'yes' })
    ).toMatchObject({ ok: false })
    expect(commit).not.toHaveBeenCalled()

    expect(
      await call('git.stashApply', {
        worktree: SELECTOR,
        index: 0,
        commit: STASH_OID
      })
    ).toMatchObject({ ok: true })
    expect(applyStash).toHaveBeenCalledWith(SELECTOR, 0, false, STASH_OID)

    applyStash.mockClear()
    expect(
      await call('git.stashApply', {
        worktree: SELECTOR,
        index: 0,
        commit: 'not-a-sha'
      })
    ).toMatchObject({ ok: false })
    expect(applyStash).not.toHaveBeenCalled()

    expect(
      await call('git.history', {
        worktree: SELECTOR,
        branchOnly: true,
        refs: [TIP_OID],
        baseRef: BASE_OID,
        limit: 1
      })
    ).toMatchObject({ ok: true })
    expect(history).toHaveBeenCalledWith(
      SELECTOR,
      {
        branchOnly: true,
        refs: [TIP_OID],
        baseRef: BASE_OID,
        limit: 1
      },
      false
    )

    history.mockClear()
    expect(
      await call('git.history', {
        worktree: SELECTOR,
        branchOnly: true,
        refs: ['not-a-ref'],
        baseRef: BASE_OID
      })
    ).toMatchObject({ ok: false })
    expect(history).not.toHaveBeenCalled()
  })

  it('preserves expectedHead for paired worktree branch deletion and rejects a missing expectedHead', async () => {
    const forceDelete = vi
      .spyOn(runtime, 'forceDeletePreservedBranch')
      .mockResolvedValue({ deleted: true })

    expect(
      await call('worktree.forceDeleteBranch', {
        worktree: SELECTOR,
        branchName: 'feature',
        expectedHead: 'abcdef1234567890'
      })
    ).toMatchObject({ ok: true })
    expect(forceDelete).toHaveBeenCalledWith(SELECTOR, 'feature', 'abcdef1234567890')

    forceDelete.mockClear()
    expect(
      await call('worktree.forceDeleteBranch', {
        worktree: SELECTOR,
        branchName: 'feature',
        expectedHead: ''
      })
    ).toMatchObject({ ok: false })
    expect(forceDelete).not.toHaveBeenCalled()
  })

  it('preserves status bar entries and migration flags while dropping invalid values before ui.set', async () => {
    const updateUI = vi.spyOn(runtime, 'updateUIState')
    const valid = {
      statusBarItems: ['source-control', 'editor-status'],
      _sourceControlStatusBarDefaultAdded: true,
      _editorStatusStatusBarDefaultAdded: true,
      _gitBlameStatusBarDefaultAdded: false
    }

    // Updating statusBarItems stamps every default-on migration flag; the schema still preserves the input.
    expect(await call('ui.set', valid)).toMatchObject({
      ok: true,
      result: {
        ui: expect.objectContaining({
          statusBarItems: valid.statusBarItems,
          _sourceControlStatusBarDefaultAdded: true,
          _editorStatusStatusBarDefaultAdded: true,
          _gitBlameStatusBarDefaultAdded: true
        })
      }
    })
    expect(updateUI).toHaveBeenCalledWith(valid)

    updateUI.mockClear()
    expect(
      await call('ui.set', {
        statusBarItems: ['source-control', 'not-a-status-item'],
        _sourceControlStatusBarDefaultAdded: 'yes',
        statusBarVisible: true
      })
    ).toMatchObject({ ok: true })
    // Unknown item ids are dropped one by one; the known ones in the same list survive.
    expect(updateUI).toHaveBeenCalledWith({
      statusBarItems: ['source-control'],
      statusBarVisible: true
    })

    updateUI.mockClear()
    expect(
      await call('ui.set', { statusBarItems: ['source-control'], unknownUiKey: true })
    ).toMatchObject({ ok: false })
    expect(updateUI).not.toHaveBeenCalled()
  })
})
