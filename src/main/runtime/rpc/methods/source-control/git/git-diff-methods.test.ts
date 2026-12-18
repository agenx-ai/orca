import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitBlameResult } from '../../../../../../shared/git/blame/git-blame-types'
import { remoteRpcContentBudget } from '../../../../../../shared/remote-runtime/rpc/remote-rpc-content-budget'
import { Store } from '../../../../../persistence/loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore
} from '../../../../../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../../../../orca-runtime'
import type { RpcContext } from '../../../core'
import { GIT_DIFF_METHODS } from './git-diff-methods'

const REQUEST_ID = 'req-budget'
const BUDGET = remoteRpcContentBudget(REQUEST_ID)

let sandbox: string
let runtime: OrcaRuntimeService

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'orca-git-diff-methods-'))
  const store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
  runtime = new OrcaRuntimeService(store)
})

afterEach(async () => {
  await closeTestStores()
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

function blameMethod() {
  const found = GIT_DIFF_METHODS.find((method) => method.name === 'git.blame')
  if (!found) {
    throw new Error('git.blame method is missing')
  }
  return found
}

function blameResult(headText: string, withOrigins: boolean): GitBlameResult {
  return {
    kind: 'ready',
    headOid: 'a'.repeat(40),
    commits: [
      {
        oid: 'a'.repeat(40),
        author: 'Ada',
        authorEmail: 'ada@example.com',
        authorTime: 1_700_000_000_000,
        summary: 'Initial commit'
      }
    ],
    ranges: [1, 1, 0],
    ...(withOrigins
      ? {
          origins: Array.from({ length: 128 }, (_, index) => ({
            originalStartLine: index + 1,
            originalPath: `moved/${'p'.repeat(160)}-${index}.txt`
          }))
        }
      : {}),
    headText,
    currentUser: { name: 'Ada', email: 'ada@example.com' }
  }
}

async function callBlame(result: GitBlameResult): Promise<unknown> {
  const spy = vi.spyOn(runtime, 'getRuntimeGitBlame').mockResolvedValue(result)
  const params = blameMethod().params.parse({
    worktree: 'repo-1::/work/repo',
    filePath: 'src/a.ts'
  })
  const context: RpcContext = { runtime, clientKind: 'runtime', requestId: REQUEST_ID }
  const reply = await blameMethod().handler(params, context)
  expect(spy).toHaveBeenCalledWith(
    'repo-1::/work/repo',
    'src/a.ts',
    undefined,
    undefined,
    undefined
  )
  return reply
}

describe('git.blame remote reply budget', () => {
  it('drops only origins when the rest of the reply fits the content budget', async () => {
    const skeletonBytes = Buffer.byteLength(JSON.stringify(blameResult('', false)), 'utf8')
    const headText = 'x'.repeat(BUDGET - skeletonBytes - 64)
    const result = blameResult(headText, true)
    expect(Buffer.byteLength(JSON.stringify(result), 'utf8')).toBeGreaterThan(BUDGET)

    const reply = await callBlame(result)

    expect(reply).not.toHaveProperty('origins')
    expect(reply).toEqual({
      kind: 'ready',
      headOid: 'a'.repeat(40),
      commits: result.kind === 'ready' ? result.commits : [],
      ranges: [1, 1, 0],
      headText,
      currentUser: { name: 'Ada', email: 'ada@example.com' }
    })
  })

  it('returns too-large when even the reply without origins and index text exceeds the budget', async () => {
    const result: GitBlameResult = {
      ...blameResult('y'.repeat(BUDGET + 1024), true),
      indexText: 'z'.repeat(BUDGET)
    }

    await expect(callBlame(result)).resolves.toEqual({ kind: 'too-large' })
  })
})
