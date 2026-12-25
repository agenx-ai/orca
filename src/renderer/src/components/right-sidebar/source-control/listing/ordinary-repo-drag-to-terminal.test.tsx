// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { parsePaneKey } from '../../../../../../shared/workspace-layout/stable-pane-id'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { WorktreeGitCopy } from '@/lib/workspace/ownership/worktree-git-copy'
import type { PaneManager } from '@/lib/pane-manager/pane-manager'
import type { ManagedPane } from '@/lib/pane-manager/pane-manager-types'
import type { PtyTransport } from '@/components/terminal-pane/pty-transport/pty-transport-types'
import { useAppStore } from '@/store/index'
import {
  readWorkspaceFileDragPaths,
  readWorkspaceFileDragSource,
  writeWorkspaceFileDragPaths,
  writeWorkspaceFileDragSource,
  WORKSPACE_FILE_DRAG_SOURCE_MIME
} from '@/lib/files/drop/workspace-file-drag'
import {
  clearActiveWorkspaceFileDragForTest,
  WORKSPACE_FILE_DRAG_TOKEN_MIME
} from '@/lib/files/drop/workspace-file-drag-session'
import { handleInternalTerminalFileDrop } from '@/components/terminal-pane/input/file-drop/terminal-drop-handler'
import { SourceControlScopeProvider, type SourceControlScope } from '../panel/worktree-scope'
import { BranchEntryRow } from './branch-entry-row'

const mocks = vi.hoisted(() => ({ toastError: vi.fn() }))
vi.mock('sonner', () => ({
  toast: { error: mocks.toastError, success: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))

const REPO_ID = 'repo-ordinary'
const WORKTREE_ID = `${REPO_ID}::/work/app`
const ENV_ID = 'env-1'

type FakeDataTransfer = {
  effectAllowed: string
  readonly types: string[]
  getData: (type: string) => string
  setData: (type: string, value: string) => void
}

function createDataTransfer(): FakeDataTransfer {
  const data = new Map<string, string>()
  return {
    effectAllowed: 'all',
    get types() {
      return [...data.keys()]
    },
    getData: (type: string) => data.get(type) ?? '',
    setData: (type: string, value: string) => {
      data.set(type, value)
    }
  }
}

function makeScope(repo: Repo, worktree: ReturnType<typeof makeWorktree>): SourceControlScope {
  const gitCopy: WorktreeGitCopy = {
    worktreeId: worktree.id,
    hostId: 'runtime:env-1',
    connectionId: undefined,
    transport: { kind: 'environment', environmentId: ENV_ID }
  }
  return {
    worktreeId: worktree.id,
    repoId: repo.id,
    executionHostId: 'runtime:env-1',
    worktree,
    repo,
    placementWorkspaceId: worktree.id,
    attachedAt: worktree.createdAt ?? 0,
    gitCopy
  }
}

function seedWorkspace(): { repo: Repo; worktree: ReturnType<typeof makeWorktree> } {
  const repo: Repo = {
    id: REPO_ID,
    path: '/work/app',
    displayName: 'app',
    badgeColor: '#000',
    addedAt: 1,
    kind: 'git',
    executionHostId: 'runtime:env-1'
  }
  const worktree = makeWorktree({
    id: WORKTREE_ID,
    repoId: repo.id,
    path: '/work/app',
    hostId: 'runtime:env-1',
    branch: 'main'
  })
  useAppStore.setState({
    repos: [repo],
    worktreesByRepo: { [repo.id]: [worktree] },
    activeWorktreeId: worktree.id,
    activeWorkspaceExecutionHostId: 'runtime:env-1',
    remoteStatusesByWorktree: {},
    gitStatusByWorktree: {}
  })
  return { repo, worktree }
}

function installTerminalHarness(runtimeEnvironmentId: string) {
  const sent: string[] = []
  const container = document.createElement('div')
  const surface = document.createElement('div')
  container.appendChild(surface)
  document.body.appendChild(container)
  const leaf = parsePaneKey('tab-1:11111111-1111-4111-8111-111111111111')
  if (!leaf) {
    throw new Error('expected terminal leaf id')
  }
  const pane: ManagedPane = Object.create(null)
  pane.id = 1
  pane.leafId = leaf.leafId
  pane.container = container
  pane.terminal = Object.create(null)
  pane.terminal.focus = vi.fn()
  const manager: PaneManager = Object.create(null)
  manager.getPanes = () => [pane]
  manager.getActivePane = () => pane
  const transport: PtyTransport = Object.create(null)
  transport.getPtyId = () => 'pty-1'
  transport.isConnected = () => true
  transport.getExecutionHostId = () => 'local'
  transport.getRuntimeEnvironmentId = () => runtimeEnvironmentId
  transport.sendInput = (data: string) => sent.push(data) > 0
  transport.sendInputAccepted = async (data: string) => sent.push(data) > 0
  transport.isHoldingInput = () => false
  const paneTransports = new Map<number, PtyTransport>([[pane.id, transport]])
  return {
    sent,
    drop: (dataTransfer: FakeDataTransfer) =>
      handleInternalTerminalFileDrop({
        manager,
        paneTransports,
        worktreeId: WORKTREE_ID,
        tabId: 'tab-1',
        cwd: undefined,
        dataTransfer,
        dropTarget: surface,
        paneLeafId: leaf.leafId
      })
  }
}

function renderBranchRow(scope: SourceControlScope) {
  return render(
    <SourceControlScopeProvider owner={scope}>
      <TooltipProvider>
        <BranchEntryRow
          entry={{ path: 'src/my file.txt', status: 'modified', added: 1, removed: 0 }}
          currentWorktreeId={scope.worktreeId}
          worktreePath="/work/app"
          onRevealInExplorer={() => {}}
          connectionId={undefined}
          onOpen={() => {}}
          commentCount={0}
        />
      </TooltipProvider>
    </SourceControlScopeProvider>
  )
}

function dragRow(element: Element): FakeDataTransfer {
  const dataTransfer = createDataTransfer()
  fireEvent.dragStart(element, { dataTransfer })
  return dataTransfer
}

beforeEach(() => {
  clearActiveWorkspaceFileDragForTest()
  mocks.toastError.mockReset()
})

afterEach(() => {
  cleanup()
  clearActiveWorkspaceFileDragForTest()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('ordinary repository drag to terminal', () => {
  it('drags an ordinary SCM row into a same paired-host terminal and writes the quoted path', async () => {
    const { repo, worktree } = seedWorkspace()
    const scope = makeScope(repo, worktree)
    const { sent, drop } = installTerminalHarness(ENV_ID)
    const { container } = renderBranchRow(scope)
    const row = container.querySelector('[data-source-control-area="branch"]')
    if (!row) {
      throw new Error('Branch row missing')
    }

    const dataTransfer = dragRow(row)
    expect(readWorkspaceFileDragSource(dataTransfer)).toEqual({
      executionHostId: 'runtime:env-1',
      workspaceId: WORKTREE_ID,
      runtimeEnvironmentId: ENV_ID
    })
    expect(readWorkspaceFileDragPaths(dataTransfer)).toMatchObject({
      status: 'accepted',
      paths: ['/work/app/src/my file.txt']
    })

    const result = await drop(dataTransfer)
    expect(result).toEqual({ status: 'pasted', pathCount: 1 })
    expect(sent.join('')).toBe("'/work/app/src/my file.txt' ")
  })

  it('rejects a drag from another paired host without writing to the terminal', async () => {
    const { repo, worktree } = seedWorkspace()
    const scope = makeScope(repo, worktree)
    const { sent, drop } = installTerminalHarness('env-2')
    const { container } = renderBranchRow(scope)
    const row = container.querySelector('[data-source-control-area="branch"]')
    if (!row) {
      throw new Error('Branch row missing')
    }

    const result = await drop(dragRow(row))
    expect(result).toEqual({ status: 'rejected', reason: 'source-host-mismatch' })
    expect(sent).toEqual([])
    expect(mocks.toastError).toHaveBeenCalledTimes(1)
  })
})

describe('workspace drag session token', () => {
  it('accepts a same-window drag while active and rejects replay after the drag ends or from another window', async () => {
    const { repo, worktree } = seedWorkspace()
    const scope = makeScope(repo, worktree)
    const sameWindow = installTerminalHarness(ENV_ID)
    const { container } = renderBranchRow(scope)
    const row = container.querySelector('[data-source-control-area="branch"]')
    if (!row) {
      throw new Error('Branch row missing')
    }

    const dataTransfer = dragRow(row)
    expect(await sameWindow.drop(dataTransfer)).toEqual({ status: 'pasted', pathCount: 1 })
    expect(sameWindow.sent.join('')).toBe("'/work/app/src/my file.txt' ")

    // A separate Orca window has no active drag token, even with copied MIME payloads.
    const copied = createDataTransfer()
    for (const type of dataTransfer.types) {
      copied.setData(type, dataTransfer.getData(type))
    }
    clearActiveWorkspaceFileDragForTest()
    const otherWindow = installTerminalHarness(ENV_ID)
    expect(await otherWindow.drop(copied)).toEqual({ status: 'ignored', reason: 'empty' })
    expect(otherWindow.sent).toEqual([])

    // Replay after the originating drag ended in the same window is also rejected.
    const replay = dragRow(row)
    fireEvent.dragEnd(row)
    const reopenedWindow = installTerminalHarness(ENV_ID)
    expect(await reopenedWindow.drop(replay)).toEqual({ status: 'ignored', reason: 'empty' })
    expect(reopenedWindow.sent).toEqual([])
  })

  it('does not recognize a payload that carries only source MIME while a token is active', async () => {
    const { sent, drop } = installTerminalHarness(ENV_ID)
    const active = createDataTransfer()
    writeWorkspaceFileDragPaths(active, ['/work/app/active.txt'])
    const token = active.getData(WORKSPACE_FILE_DRAG_TOKEN_MIME)
    expect(token).not.toBe('')

    const sourceOnly = createDataTransfer()
    writeWorkspaceFileDragSource(sourceOnly, {
      executionHostId: 'runtime:env-1',
      workspaceId: WORKTREE_ID,
      runtimeEnvironmentId: ENV_ID
    })
    sourceOnly.setData(WORKSPACE_FILE_DRAG_TOKEN_MIME, token)
    expect(sourceOnly.getData(WORKSPACE_FILE_DRAG_SOURCE_MIME)).not.toBe('')
    expect(readWorkspaceFileDragPaths(sourceOnly)).toMatchObject({ status: 'accepted', paths: [] })

    expect(await drop(sourceOnly)).toEqual({ status: 'ignored', reason: 'empty' })
    expect(sent).toEqual([])
  })
})
