import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REPO_HANDLERS } from './repo'
import type { HandlerContext } from '../dispatch/dispatch'
import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError, RuntimeRpcFailureError } from '../runtime/connection/types'

type Group = { id: string; name: string; parentGroupId: string | null }
type RepoRow = { id: string; projectGroupId: string | null; projectGroupOrder?: number }

const ADDED_REPO: RepoRow = { id: 'repo-1', projectGroupId: null }

function createClient(options: {
  addedRepo?: RepoRow
  groups?: Group[]
  listError?: Error
  createdGroup?: Group
  movedGroupId?: string | null
  moveError?: Error
}) {
  const addedRepo = options.addedRepo ?? ADDED_REPO
  const call = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    const ok = (result: unknown) => ({ id: 'rpc', ok: true, result, _meta: { runtimeId: 'r' } })
    switch (method) {
      case 'repo.add':
        return ok({ repo: addedRepo })
      case 'projectGroup.list':
        if (options.listError) {
          throw options.listError
        }
        return ok({ groups: options.groups ?? [] })
      case 'projectGroup.create':
        return ok({ group: options.createdGroup })
      case 'projectGroup.moveProject':
        if (options.moveError) {
          throw options.moveError
        }
        return ok({
          repo: {
            ...addedRepo,
            projectGroupId:
              options.movedGroupId === undefined ? params?.groupId : options.movedGroupId,
            projectGroupOrder: 99
          }
        })
      default:
        throw new Error(`unexpected ${method}`)
    }
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the repo add handler reads only call and isRemote.
  return { call, client: { call, isRemote: false } as unknown as RuntimeClient }
}

function hostFailure(code: string, message: string): RuntimeRpcFailureError {
  return new RuntimeRpcFailureError({ id: 'rpc', ok: false, error: { code, message } })
}

async function runRepoAdd(
  client: RuntimeClient,
  flags: Record<string, string>,
  json = false
): Promise<void> {
  const context: HandlerContext = {
    flags: new Map(Object.entries({ path: '/abs/app', ...flags })),
    client,
    cwd: '/abs',
    json
  }
  await REPO_HANDLERS['repo add'](context)
}

function calledMethods(call: ReturnType<typeof createClient>['call']): string[] {
  return call.mock.calls.map(([method]) => method)
}

function moveCall(groupId: string) {
  return ['projectGroup.moveProject', { repo: 'id:repo-1', groupId, connectionId: null }] as const
}

async function repoAddError(
  client: RuntimeClient,
  flags: Record<string, string>
): Promise<RuntimeClientError> {
  const error = await runRepoAdd(client, flags).then(
    () => null,
    (caught: unknown) => caught
  )
  if (!(error instanceof RuntimeClientError)) {
    throw new Error('expected repo add to fail with a RuntimeClientError')
  }
  return error
}

describe('repo add --group', () => {
  let logSpy: ReturnType<typeof vi.spyOn>
  const printed = (): string => String(logSpy.mock.calls[0]?.[0])
  const printedJson = (): unknown => JSON.parse(printed())

  beforeEach(() => {
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(() => {
    logSpy.mockRestore()
  })

  it('does not touch project groups without --group', async () => {
    const { call, client } = createClient({})
    await runRepoAdd(client, {}, true)
    expect(calledMethods(call)).toEqual(['repo.add'])
    expect(printedJson()).toEqual({
      id: 'rpc',
      ok: true,
      result: { repo: ADDED_REPO },
      _meta: { runtimeId: 'r' }
    })
  })

  it('matches a group id before a group name', async () => {
    const { call, client } = createClient({
      groups: [
        { id: 'g-named', name: 'g-1', parentGroupId: null },
        { id: 'g-1', name: 'Work', parentGroupId: null }
      ]
    })
    await runRepoAdd(client, { group: 'g-1' })
    expect(call).toHaveBeenCalledWith(...moveCall('g-1'))
    expect(calledMethods(call)).not.toContain('projectGroup.create')
    expect(printed()).toContain('group: Work (g-1)')
  })

  it('moves into the one group with that exact name and prints it in --json', async () => {
    const { call, client } = createClient({
      groups: [
        { id: 'g-1', name: 'Work', parentGroupId: null },
        { id: 'g-2', name: 'work', parentGroupId: null }
      ]
    })
    await runRepoAdd(client, { group: 'Work' }, true)
    expect(call).toHaveBeenCalledWith(...moveCall('g-1'))
    expect(printedJson()).toEqual(
      expect.objectContaining({
        result: {
          repo: { ...ADDED_REPO, projectGroupId: 'g-1', projectGroupOrder: 99 },
          group: { id: 'g-1', name: 'Work', created: false }
        }
      })
    )
  })

  it('matches a name given with surrounding spaces', async () => {
    const { call, client } = createClient({
      groups: [{ id: 'g-1', name: 'Work', parentGroupId: null }]
    })
    await runRepoAdd(client, { group: '  Work  ' })
    expect(call).toHaveBeenCalledWith(...moveCall('g-1'))
    expect(calledMethods(call)).not.toContain('projectGroup.create')
  })

  it('moves into a uniquely named nested group', async () => {
    const { call, client } = createClient({
      groups: [
        { id: 'g-parent', name: 'Clients', parentGroupId: null },
        { id: 'g-child', name: 'Acme', parentGroupId: 'g-parent' }
      ]
    })
    await runRepoAdd(client, { group: 'Acme' })
    expect(call).toHaveBeenCalledWith(...moveCall('g-child'))
  })

  it('keeps a project already in the target group where it is', async () => {
    const inGroup: RepoRow = { id: 'repo-1', projectGroupId: 'g-1', projectGroupOrder: 0 }
    const { call, client } = createClient({
      addedRepo: inGroup,
      groups: [{ id: 'g-1', name: 'Work', parentGroupId: null }]
    })
    await runRepoAdd(client, { group: 'Work' }, true)
    expect(calledMethods(call)).toEqual(['repo.add', 'projectGroup.list'])
    expect(printedJson()).toMatchObject({
      result: { repo: inGroup, group: { id: 'g-1', name: 'Work', created: false } }
    })
  })

  it('refuses a name shared by several groups and lists them without moving', async () => {
    const { call, client } = createClient({
      groups: [
        { id: 'g-parent', name: 'Clients', parentGroupId: null },
        { id: 'g-1', name: 'Work', parentGroupId: null },
        { id: 'g-2', name: 'Work', parentGroupId: 'g-parent' }
      ]
    })
    const error = await repoAddError(client, { group: 'Work' })
    expect(error.code).toBe('project_group_ambiguous')
    expect(error.message).toContain('Project was added to Orca but not moved into a group')
    expect(error.data).toMatchObject({
      repo: ADDED_REPO,
      candidates: [
        { id: 'g-1', name: 'Work', parentGroupId: null, parentGroupName: null },
        { id: 'g-2', name: 'Work', parentGroupId: 'g-parent', parentGroupName: 'Clients' }
      ],
      nextSteps: [expect.stringContaining('--group <group id>')]
    })
    expect(calledMethods(call)).toEqual(['repo.add', 'projectGroup.list'])
    expect(logSpy).not.toHaveBeenCalled()
  })

  it('creates a manual top-level group when nothing matches', async () => {
    const { call, client } = createClient({
      groups: [{ id: 'g-1', name: 'Work', parentGroupId: null }],
      createdGroup: { id: 'g-new', name: 'Side', parentGroupId: null }
    })
    await runRepoAdd(client, { group: 'Side' }, true)
    expect(call).toHaveBeenCalledWith('projectGroup.create', {
      name: 'Side',
      createdFrom: 'manual'
    })
    expect(call).toHaveBeenCalledWith(...moveCall('g-new'))
    expect(printedJson()).toMatchObject({
      result: { group: { id: 'g-new', name: 'Side', created: true } }
    })
  })

  it('reports that the project was added when listing groups fails', async () => {
    const { client } = createClient({ listError: hostFailure('runtime_error', 'store busy') })
    const error = await repoAddError(client, { group: 'Work' })
    expect(error.message).toBe('Project was added to Orca but not moved into a group: store busy')
    expect(error.data).toEqual({ repo: ADDED_REPO })
  })

  it('reports that the project was added when the host refuses the move', async () => {
    const { client } = createClient({
      groups: [{ id: 'g-1', name: 'Work', parentGroupId: null }],
      moveError: hostFailure('runtime_error', 'repo_not_found')
    })
    const error = await repoAddError(client, { group: 'g-1' })
    expect(error.message).toBe(
      'Project was added to Orca but not moved into a group: repo_not_found'
    )
    expect(error.data).toEqual({ repo: ADDED_REPO })
    expect(logSpy).not.toHaveBeenCalled()
  })

  it('says the move is unconfirmed when the host does not answer', async () => {
    const { client } = createClient({
      groups: [{ id: 'g-1', name: 'Work', parentGroupId: null }],
      moveError: new RuntimeClientError('runtime_timeout', 'Timed out.')
    })
    const error = await repoAddError(client, { group: 'g-1' })
    expect(error.code).toBe('runtime_timeout')
    expect(error.message).toContain('could not confirm whether it moved into group Work (g-1)')
    expect(error.data).toMatchObject({
      repo: ADDED_REPO,
      nextSteps: [expect.stringContaining('orca repo show --repo id:repo-1 --json')]
    })
  })

  it('reports a host that kept the project out of the group', async () => {
    const { client } = createClient({
      groups: [{ id: 'g-1', name: 'Work', parentGroupId: null }],
      movedGroupId: null
    })
    const error = await repoAddError(client, { group: 'g-1' })
    expect(error.code).toBe('project_group_not_applied')
    expect(error.message).toContain('Project was added to Orca but not moved into a group')
  })
})
