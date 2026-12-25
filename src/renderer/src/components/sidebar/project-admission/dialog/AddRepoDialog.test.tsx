// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as RuntimeRpcCall from '@/runtime/rpc/calls/runtime-rpc-call'
import {
  connectedRuntimeStatus,
  publicRuntimeEnvironment
} from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { useAppStore } from '@/store/index'
import {
  MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION,
  RUNTIME_PROTOCOL_VERSION
} from '../../../../../../shared/remote-runtime/protocol/protocol-version'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { AddRepoDialogEntryRequest } from './add-repo-dialog-types'

const callRuntimeRpc = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeRpcCall>()),
  callRuntimeRpc
}))

import AddRepoDialog from './AddRepoDialog'

const SERVER = 'runtime:env-1'
const CONNECTED = connectedRuntimeStatus('runtime-1', 1)
const SERVER_STATUS = {
  ...CONNECTED,
  status: CONNECTED.status && {
    ...CONNECTED.status,
    runtimeProtocolVersion: RUNTIME_PROTOCOL_VERSION,
    minCompatibleRuntimeClientVersion: MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION
  }
}
const FAILURE = { error: 'Disk is full' }

const repos = {
  isGitAvailable: vi.fn(async () => true),
  getDefaultCreateProjectParent: vi.fn(async () => '/home/dev/projects'),
  create: vi.fn(async (_args: unknown): Promise<{ repo: Repo } | { error: string }> => FAILURE),
  clone: vi.fn(async (_args: unknown) => {
    throw new Error('clone refused')
  }),
  cloneAbort: vi.fn(async () => {}),
  onCloneProgress: () => () => {}
}

let nextEntryId = 1

async function open(
  entry: { kind: 'create' | 'clone' | 'browse-runtime'; hostId: 'local' | typeof SERVER } | null
): Promise<void> {
  const entryRequest: AddRepoDialogEntryRequest | null = entry
    ? { id: nextEntryId++, ...entry }
    : null
  await act(async () => useAppStore.getState().openModal('add-repo', { entryRequest }))
}

async function reopen(entry: Parameters<typeof open>[0]): Promise<void> {
  await act(async () => useAppStore.getState().closeModal())
  await open(entry)
}

async function openOnServer(): Promise<void> {
  await open(null)
  fireEvent.click(screen.getByRole('combobox'))
  await act(async () =>
    fireEvent.click(await screen.findByRole('option', { name: /Build server/ }))
  )
}

function type(field: HTMLElement, value: string): void {
  fireEvent.change(field, { target: { value } })
}

/** The message a screen reader announces for the field, or null when it is valid. */
function fieldError(field: HTMLElement): string | null {
  if (field.getAttribute('aria-invalid') !== 'true') {
    return null
  }
  const described = document.getElementById(field.getAttribute('aria-describedby') ?? '')
  return described?.getAttribute('role') === 'alert' ? described.textContent : 'not announced'
}

const REQUIRED = 'This field is required.'
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const nameField = () => screen.getByLabelText('Name')
const kind = (name: string) => screen.getByRole('radio', { name })
const locationToggle = () => screen.getByRole('button', { name: / in / })

beforeEach(() => {
  vi.clearAllMocks()
  repos.isGitAvailable.mockResolvedValue(true)
  repos.getDefaultCreateProjectParent.mockResolvedValue('/home/dev/projects')
  repos.create.mockResolvedValue(FAILURE)
  callRuntimeRpc.mockImplementation(async (_target: unknown, method: string) => {
    if (method === 'repo.gitAvailable') {
      return { available: true }
    }
    if (method === 'repo.defaultCreateParent') {
      return { parentPath: '/srv/projects' }
    }
    if (method === 'repo.create') {
      return FAILURE
    }
    throw new Error(`Unexpected ${method}`)
  })
  Object.assign(window, { api: { repos } })
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    runtimeEnvironments: [publicRuntimeEnvironment({ id: 'env-1', name: 'Build server' })],
    runtimeStatusByEnvironmentId: new Map([['env-1', SERVER_STATUS]]),
    fetchWorktrees: vi.fn().mockResolvedValue(true),
    fetchProjectGroups: async () => {}
  })
  render(
    <TooltipProvider>
      <AddRepoDialog />
    </TooltipProvider>
  )
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('choosing Git or Folder for a new project', () => {
  it.each([
    ['git', 'Git repository'],
    ['folder', 'Folder']
  ])('creates a %s project on this computer', async (expected, label) => {
    await open({ kind: 'create', hostId: 'local' })
    type(nameField(), 'notes')
    fireEvent.click(kind(label))
    await act(async () => fireEvent.click(button('Create project')))

    expect(repos.create.mock.calls).toEqual([
      [{ parentPath: '/home/dev/projects', name: 'notes', kind: expected }]
    ])
    expect(screen.getByRole('alert').textContent).toBe('Disk is full')
  })

  it('picks Folder when this computer has no Git, and creates it', async () => {
    repos.isGitAvailable.mockResolvedValue(false)
    repos.create.mockResolvedValue({
      repo: {
        id: 'repo-notes',
        path: '/home/dev/projects/notes',
        displayName: 'notes',
        badgeColor: '#000',
        addedAt: 1,
        kind: 'folder'
      }
    })
    await open({ kind: 'create', hostId: 'local' })
    expect(kind('Folder').getAttribute('aria-checked')).toBe('true')

    type(nameField(), 'notes')
    await act(async () => fireEvent.click(button('Create project')))

    expect(repos.create.mock.calls).toEqual([
      [{ parentPath: '/home/dev/projects', name: 'notes', kind: 'folder' }]
    ])
    await waitFor(() => expect(useAppStore.getState().activeModal).toBe('none'))
    expect(useAppStore.getState().repos.map((repo) => repo.id)).toEqual(['repo-notes'])
  })

  it('blocks a Git project without Git, keeping the user choice', async () => {
    repos.isGitAvailable.mockResolvedValue(false)
    await open({ kind: 'create', hostId: 'local' })
    type(nameField(), 'notes')
    fireEvent.click(kind('Git repository'))

    expect(button('Create project').disabled).toBe(true)
    fireEvent.click(kind('Folder'))
    expect(button('Create project').disabled).toBe(false)
  })

  it('forgets the chosen type when the dialog reopens', async () => {
    await open({ kind: 'create', hostId: 'local' })
    fireEvent.click(kind('Folder'))
    await reopen({ kind: 'create', hostId: 'local' })
    expect(kind('Git repository').getAttribute('aria-checked')).toBe('true')
  })

  it('creates the folder on the selected server, never on this computer', async () => {
    await open({ kind: 'create', hostId: SERVER })
    type(nameField(), 'notes')
    fireEvent.click(kind('Folder'))
    await act(async () => fireEvent.click(button('Create project')))

    expect(callRuntimeRpc.mock.calls.filter(([, method]) => method === 'repo.create')).toEqual([
      [
        { kind: 'environment', environmentId: 'env-1' },
        'repo.create',
        { parentPath: '/srv/projects', name: 'notes', kind: 'folder' },
        expect.any(Object)
      ]
    ])
    expect(repos.create).not.toHaveBeenCalled()
  })
})

describe('the ways to add a project', () => {
  it('offers no SSH host option for this computer', async () => {
    await open(null)
    expect(button('Clone from URL Clone a remote Git repository').disabled).toBe(false)
    expect(screen.queryByRole('button', { name: /SSH/ })).toBeNull()
  })

  it('explains on a paired server that its SSH hosts are not available', async () => {
    await openOnServer()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: /SSH host/ }).disabled).toBe(true)
    expect(button('Create new project Start from an empty folder').disabled).toBe(false)
  })
})

describe('inline errors in Create project', () => {
  it('marks the empty name and creates nothing, then clears once filled', async () => {
    await open({ kind: 'create', hostId: 'local' })
    expect(fieldError(nameField())).toBeNull()

    fireEvent.click(button('Create project'))
    expect(fieldError(nameField())).toBe(REQUIRED)
    expect(repos.create).not.toHaveBeenCalled()

    type(nameField(), 'notes')
    expect(fieldError(nameField())).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('opens Location with its error when no parent folder is chosen', async () => {
    repos.getDefaultCreateProjectParent.mockResolvedValue('')
    await open({ kind: 'create', hostId: 'local' })
    type(nameField(), 'notes')
    expect(locationToggle().getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(button('Create project'))

    expect(locationToggle().getAttribute('aria-expanded')).toBe('true')
    expect(fieldError(button('Choose parent folder...'))).toBe(REQUIRED)
    expect(repos.create).not.toHaveBeenCalled()
  })

  it('starts without errors when the dialog reopens', async () => {
    await open({ kind: 'create', hostId: 'local' })
    fireEvent.click(button('Create project'))
    await reopen({ kind: 'create', hostId: 'local' })
    expect(fieldError(nameField())).toBeNull()
  })
})

describe('inline errors in Clone from URL', () => {
  it('marks both empty fields on Enter and clones only once they are filled', async () => {
    await open({ kind: 'clone', hostId: 'local' })
    const url = screen.getByLabelText('Git URL')
    const parent = screen.getByLabelText('Parent folder')
    expect(button('Clone').disabled).toBe(false)

    fireEvent.keyDown(url, { key: 'Enter' })
    expect([fieldError(url), fieldError(parent)]).toEqual([REQUIRED, REQUIRED])

    type(url, 'https://example.com/team/app.git')
    fireEvent.click(button('Clone'))
    expect([fieldError(url), fieldError(parent)]).toEqual([null, REQUIRED])
    expect(repos.clone).not.toHaveBeenCalled()

    type(parent, '/home/dev/projects')
    await act(async () => fireEvent.keyDown(parent, { key: 'Enter' }))
    expect(repos.clone).toHaveBeenCalledTimes(1)
  })
})

describe('inline errors for a host path', () => {
  it.each(['Add Git Project', 'Open as Folder'])('marks the empty path on %s', async (action) => {
    await open({ kind: 'browse-runtime', hostId: SERVER })
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    const path = within(screen.getByRole('dialog')).getByLabelText('Host path')
    fireEvent.click(button(action))
    expect(fieldError(path)).toBe(REQUIRED)
  })

  it('marks the empty path of a chosen folder on Enter, and adds once when it is filled', async () => {
    const scan = vi.fn(() => new Promise<null>(() => {}))
    useAppStore.setState({ scanNestedRepos: scan })
    const entryRequest: AddRepoDialogEntryRequest = {
      id: nextEntryId++,
      kind: 'directory',
      path: '/srv/app',
      hostId: SERVER,
      runtimeEnvironmentId: 'env-1'
    }
    await act(async () => useAppStore.getState().openModal('add-repo', { entryRequest }))
    const path = screen.getByLabelText('Host path')
    const pressEnter = () => act(async () => fireEvent.keyDown(path, { key: 'Enter' }))

    type(path, '  ')
    await pressEnter()
    expect(fieldError(path)).toBe(REQUIRED)
    expect(scan).not.toHaveBeenCalled()

    type(path, '/srv/other')
    expect(fieldError(path)).toBeNull()
    await pressEnter()
    // The first add is still running.
    await pressEnter()
    expect(scan.mock.calls).toEqual([['/srv/other', undefined, expect.anything()]])
  })

  it('drops the error after going back to the other ways to add', async () => {
    await openOnServer()
    fireEvent.click(screen.getByRole('button', { name: /Browse folder/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    fireEvent.click(button('Add Git Project'))
    expect(fieldError(screen.getByLabelText('Host path'))).toBe(REQUIRED)

    fireEvent.click(button('Back to add options'))
    fireEvent.click(button('Enter host path'))

    expect(fieldError(screen.getByLabelText('Host path'))).toBeNull()
  })
})
