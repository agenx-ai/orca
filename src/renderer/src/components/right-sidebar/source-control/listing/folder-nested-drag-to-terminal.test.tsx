// @vitest-environment happy-dom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { parsePaneKey } from '../../../../../../shared/workspace-layout/stable-pane-id'
import type { FolderNestedRepo } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { useAppStore } from '@/store/index'
import { readWorkspaceFileDragSource } from '@/lib/files/drop/workspace-file-drag'
import { clearActiveWorkspaceFileDragForTest } from '@/lib/files/drop/workspace-file-drag-session'
import { folderNestedRepoScope } from '../folder/folder-nested-repo-scope'
import { TooltipProvider } from '@/components/ui/tooltip'
import { SourceControlScopeProvider } from '../panel/worktree-scope'
import type { PaneManager } from '@/lib/pane-manager/pane-manager'
import type { ManagedPane } from '@/lib/pane-manager/pane-manager-types'
import type { PtyTransport } from '@/components/terminal-pane/pty-transport/pty-transport-types'
import { handleInternalTerminalFileDrop } from '@/components/terminal-pane/input/file-drop/terminal-drop-handler'
import { BranchEntryRow } from './branch-entry-row'
import { UncommittedEntryRow } from './uncommitted-entry-row'

const HOST = 'runtime:env-1'
const ENVIRONMENT_ID = 'env-1'
const NESTED_RELATIVE_PATH = 'packages/app'
const FOLDER_ID = 'f1'
const FOLDER_WORKTREE_ID = `folder:${FOLDER_ID}`
const NESTED_PATH = '/work/root/packages/app'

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

function nestedScope() {
  const folderRepo: Repo = {
    id: 'folder-repo',
    path: '/work/root',
    displayName: 'root',
    badgeColor: 'gray',
    addedAt: 0,
    kind: 'folder',
    executionHostId: HOST
  }
  const folderWorktree = makeWorktree({
    id: FOLDER_WORKTREE_ID,
    repoId: folderRepo.id,
    path: '/work/root',
    displayName: 'root',
    hostId: HOST
  })
  const nestedRepo: FolderNestedRepo = {
    relativePath: NESTED_RELATIVE_PATH,
    displayName: 'app',
    depth: 1,
    branch: 'main'
  }
  const target: RuntimeClientTarget = { kind: 'environment', environmentId: ENVIRONMENT_ID }
  const scope = folderNestedRepoScope({
    folderRepo,
    folderWorktree,
    folderPath: '/work/root',
    repo: nestedRepo,
    target,
    executionHostId: HOST
  })
  if (!scope) {
    throw new Error('expected folder nested scope')
  }
  return { scope, folderRepo }
}

function seedHostCatalog(folderRepo: Repo): void {
  useAppStore.setState({
    folderWorkspaces: [
      folder(FOLDER_ID, 'g1', {
        name: 'root',
        folderPath: '/work/root',
        executionHostId: HOST
      })
    ],
    projectGroups: [group('g1', 'root', { executionHostId: HOST })],
    repos: [folderRepo],
    activeWorktreeId: FOLDER_WORKTREE_ID
  })
}

function installTerminalHarness(scope: { worktreeId: string }) {
  const sent: string[] = []
  const container = document.createElement('div')
  const surface = document.createElement('div')
  container.appendChild(surface)
  document.body.appendChild(container)
  const leaf = parsePaneKey('tab-1:11111111-1111-4111-8111-111111111111')
  if (!leaf) {
    throw new Error('expected terminal leaf id')
  }
  const focus = vi.fn()
  const pane: ManagedPane = Object.create(null)
  pane.id = 1
  pane.leafId = leaf.leafId
  pane.container = container
  pane.terminal = Object.create(null)
  pane.terminal.focus = focus

  const manager: PaneManager = Object.create(null)
  manager.getPanes = () => [pane]
  manager.getActivePane = () => pane

  const transport: PtyTransport = Object.create(null)
  transport.getPtyId = () => 'pty-1'
  transport.isConnected = () => true
  transport.getExecutionHostId = () => 'local'
  transport.getRuntimeEnvironmentId = () => ENVIRONMENT_ID
  transport.sendInput = (data: string) => {
    sent.push(data)
    return true
  }
  transport.sendInputAccepted = async (data: string) => {
    sent.push(data)
    return true
  }
  transport.isHoldingInput = () => false

  const paneTransports = new Map<number, PtyTransport>([[pane.id, transport]])
  return {
    sent,
    paneTransports,
    drop: (dataTransfer: FakeDataTransfer) =>
      handleInternalTerminalFileDrop({
        manager,
        paneTransports,
        worktreeId: FOLDER_WORKTREE_ID,
        tabId: 'tab-1',
        cwd: undefined,
        dataTransfer,
        dropTarget: surface,
        paneLeafId: leaf.leafId
      }),
    worktreeId: scope.worktreeId,
    focus
  }
}

function dragRow(element: Element): FakeDataTransfer {
  const dataTransfer = createDataTransfer()
  fireEvent.dragStart(element, { dataTransfer })
  return dataTransfer
}

beforeEach(() => {
  clearActiveWorkspaceFileDragForTest()
})

afterEach(() => {
  cleanup()
  clearActiveWorkspaceFileDragForTest()
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

it('Changes row drag into a same paired-host terminal fills the quoted folder workspace path', async () => {
  const { scope, folderRepo } = nestedScope()
  seedHostCatalog(folderRepo)
  const { sent, drop, paneTransports } = installTerminalHarness(scope)
  const { container } = render(
    <SourceControlScopeProvider owner={scope}>
      <TooltipProvider>
        <UncommittedEntryRow
          entryKey="unstaged:src/my file.txt"
          entry={{ path: 'src/my file.txt', status: 'modified', area: 'unstaged' }}
          currentWorktreeId={scope.worktreeId}
          worktreePath={NESTED_PATH}
          selected={false}
          onRevealInExplorer={() => {}}
          connectionId={null}
          onOpen={() => {}}
          onStage={async () => {}}
          onResolveConflict={async () => {}}
          onUnstage={async () => {}}
          onDiscard={() => {}}
          commentCount={0}
        />
      </TooltipProvider>
    </SourceControlScopeProvider>
  )

  const row = container.querySelector('[data-testid="source-control-entry"]')
  if (!row) {
    throw new Error('Changes row missing')
  }
  const dataTransfer = dragRow(row)

  expect(readWorkspaceFileDragSource(dataTransfer)).toEqual({
    executionHostId: HOST,
    workspaceId: FOLDER_WORKTREE_ID,
    runtimeEnvironmentId: ENVIRONMENT_ID
  })

  const result = await drop(dataTransfer)

  expect(result).toEqual({ status: 'pasted', pathCount: 1 })
  expect(sent.join('')).toBe("'/work/root/packages/app/src/my file.txt' ")
  expect(paneTransports.size).toBe(1)
})

it('branch row drag into a same paired-host terminal fills the quoted folder workspace path', async () => {
  const { scope, folderRepo } = nestedScope()
  seedHostCatalog(folderRepo)
  const { sent, drop } = installTerminalHarness(scope)
  const { container } = render(
    <SourceControlScopeProvider owner={scope}>
      <TooltipProvider>
        <BranchEntryRow
          entry={{ path: 'docs/a b.md', status: 'modified', added: 1, removed: 0 }}
          currentWorktreeId={scope.worktreeId}
          worktreePath={NESTED_PATH}
          onRevealInExplorer={() => {}}
          connectionId={null}
          onOpen={() => {}}
          commentCount={0}
        />
      </TooltipProvider>
    </SourceControlScopeProvider>
  )

  const row = container.querySelector('[data-source-control-area="branch"]')
  if (!row) {
    throw new Error('branch row missing')
  }
  const dataTransfer = dragRow(row)

  expect(readWorkspaceFileDragSource(dataTransfer)).toEqual({
    executionHostId: HOST,
    workspaceId: FOLDER_WORKTREE_ID,
    runtimeEnvironmentId: ENVIRONMENT_ID
  })

  const result = await drop(dataTransfer)

  expect(result).toEqual({ status: 'pasted', pathCount: 1 })
  expect(sent.join('')).toBe("'/work/root/packages/app/docs/a b.md' ")
})
