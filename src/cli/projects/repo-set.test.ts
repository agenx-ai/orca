import { afterEach, describe, expect, it, vi } from 'vitest'
import { REPO_HANDLERS } from './repo'
import type { HandlerContext } from '../dispatch/dispatch'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'
import { findCommandSpec } from '../arguments/args'
import { COMMAND_SPECS } from '../specs'
import { formatCommandHelp } from '../discovery/help'

function createClient(returnedKind: 'folder' | 'git' = 'folder') {
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'repo.update') {
      return {
        id: 'rpc',
        ok: true,
        result: {
          repo: {
            id: 'repo-1',
            path: '/projects/workspace',
            displayName: 'workspace',
            kind: (params?.updates as { kind?: 'folder' | 'git' } | undefined)?.kind ?? returnedKind
          }
        },
        _meta: { runtimeId: 'r' }
      }
    }
    throw new Error(`unexpected ${method}`)
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: repo set only calls client.call.
  return { call, client: { call, isRemote: false } as unknown as RuntimeClient }
}

async function runRepoSet(
  client: RuntimeClient,
  flags: Record<string, string | boolean>,
  json = true
): Promise<void> {
  const context: HandlerContext = {
    flags: new Map(Object.entries({ repo: 'id:repo-1', ...flags })),
    client,
    cwd: '/projects',
    json
  }
  await REPO_HANDLERS['repo set'](context)
}

describe('orca repo set --kind', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('sends repo.update with kind: folder', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { call, client } = createClient('folder')

    await runRepoSet(client, { kind: 'folder' })

    expect(call).toHaveBeenCalledWith('repo.update', {
      repo: 'id:repo-1',
      updates: { kind: 'folder' }
    })
  })

  it('sends repo.update with kind: git', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { call, client } = createClient('git')

    await runRepoSet(client, { kind: 'git' })

    expect(call).toHaveBeenCalledWith('repo.update', {
      repo: 'id:repo-1',
      updates: { kind: 'git' }
    })
  })

  it('rejects an invalid --kind value', async () => {
    const { call, client } = createClient()

    await expect(runRepoSet(client, { kind: 'svn' })).rejects.toMatchObject({
      code: 'invalid_argument',
      message: '--kind must be git or folder'
    })
    expect(call).not.toHaveBeenCalled()
  })

  it('rejects when no update flags are passed', async () => {
    const { call, client } = createClient()

    const error = await runRepoSet(client, {}).then(
      () => null,
      (caught: unknown) => caught
    )
    expect(error).toBeInstanceOf(RuntimeClientError)
    expect(error).toMatchObject({
      code: 'invalid_argument',
      message: 'Pass --kind, --external-worktree-visibility, or --browser-profile.'
    })
    expect(call).not.toHaveBeenCalled()
  })

  it('documents --kind folder|git in repo set command help without affecting other --kind commands', () => {
    const repoSetSpec = findCommandSpec(COMMAND_SPECS, ['repo', 'set'])
    expect(repoSetSpec?.allowedFlags).toContain('kind')
    const help = formatCommandHelp(repoSetSpec!)
    expect(help).toContain('--kind folder|git')

    const googleSetupSpec = findCommandSpec(COMMAND_SPECS, ['bot', 'google-setup', 'set'])
    expect(formatCommandHelp(googleSetupSpec!)).not.toContain('--kind folder|git')
  })
})
