// @vitest-environment happy-dom
import React from 'react'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { TooltipProvider } from '@/components/ui/tooltip'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { useAppStore } from '@/store/index'
import {
  toRuntimeExecutionHostId,
  toSshExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { TreeNode } from '../../file-explorer/tree/file-explorer-types'
import type { AddRepoDirectoryEntry } from '@/components/sidebar/project-admission/dialog/add-repo-dialog-types'
import { FileExplorerRow } from '../../file-explorer/panel/FileExplorerRow'
import {
  buildAddProjectFromFolderEntry,
  canShowAddAsProjectAction
} from './file-explorer-add-project-action'
import { useAddRepoServerPathFlow } from '@/components/sidebar/project-admission/dialog/useAddRepoServerPathFlow'
import { AddRepoServerPathStartStep } from '@/components/sidebar/project-admission/dialog/AddRepoServerStartStep'
import type * as StoreActionsModule from '@/store/actions'

vi.mock('@/store/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof StoreActionsModule>()
  return {
    ...actual,
    appStoreActions: {
      ...actual.appStoreActions,
      fetchProjectGroups: vi.fn(async () => {})
    }
  }
})

const noop = (): void => {}
const noopAsync = async (): Promise<void> => {}

function makeRepo(id: string, path: string, executionHostId: Repo['executionHostId']): Repo {
  return {
    id,
    path,
    displayName: id,
    badgeColor: '#64748b',
    addedAt: 1,
    executionHostId
  }
}

const ALPHA_ENV = 'env-alpha'
const BETA_ENV = 'env-beta'
const LOCAL_DIR: TreeNode = {
  name: 'local-git',
  path: '/Users/me/local-git',
  relativePath: 'local-git',
  isDirectory: true,
  depth: 0,
  operationOwner: { kind: 'local' }
}
const ALPHA_DIR: TreeNode = {
  name: 'alpha-git',
  path: '/srv/alpha/paired-git',
  relativePath: 'alpha-git',
  isDirectory: true,
  depth: 0,
  operationOwner: {
    kind: 'runtime',
    environmentId: ALPHA_ENV,
    executionHostId: toRuntimeExecutionHostId(ALPHA_ENV)
  }
}
const BETA_DIR: TreeNode = {
  name: 'beta-git',
  path: '/srv/beta/paired-git',
  relativePath: 'beta-git',
  isDirectory: true,
  depth: 0,
  operationOwner: {
    kind: 'runtime',
    environmentId: BETA_ENV,
    executionHostId: toRuntimeExecutionHostId(BETA_ENV)
  }
}
const SSH_DIR: TreeNode = {
  name: 'ssh-git',
  path: '/srv/ssh/repo',
  relativePath: 'ssh-git',
  isDirectory: true,
  depth: 0,
  operationOwner: { kind: 'ssh', connectionId: 'ssh-target-1' }
}
const UNRESOLVED_DIR: TreeNode = {
  name: 'unresolved',
  path: '/srv/unresolved',
  relativePath: 'unresolved',
  isDirectory: true,
  depth: 0,
  operationOwner: { kind: 'unresolved' }
}
const LOCAL_FILE: TreeNode = {
  name: 'notes.txt',
  path: '/Users/me/local-git/notes.txt',
  relativePath: 'notes.txt',
  isDirectory: false,
  depth: 0,
  operationOwner: { kind: 'local' }
}

const ALPHA_FOCUS = makeRepo('alpha-repo', '/srv/alpha', toRuntimeExecutionHostId(ALPHA_ENV))
const BETA_FOCUS = makeRepo('beta-repo', '/srv/beta', toRuntimeExecutionHostId(BETA_ENV))

function rowProps(
  node: TreeNode,
  activeRepo: Repo | null,
  entries: (AddRepoDirectoryEntry | null)[]
) {
  return {
    node,
    isExpanded: false,
    isLoading: false,
    isSelected: false,
    isFlashing: false,
    selectedPaths: new Set<string>(),
    nodeStatus: null,
    statusColor: null,
    isIgnored: false,
    deleteShortcutLabel: '',
    canOpenInOrcaBrowser: false,
    canCollapseFolderSubtree: false,
    targetDir: node.isDirectory ? node.path : '/srv/alpha',
    targetDepth: 0,
    selectionSize: 1,
    onClick: noop,
    onDoubleClick: noop,
    onViewFile: noop,
    onContextMenuSelect: noop,
    onCopyPaths: noop,
    onCut: noop,
    onCopy: noop,
    onPaste: noop,
    canPaste: false,
    onStartNew: noop,
    onStartRename: noop,
    onDuplicate: noop,
    onAddFolderAsProject: (target?: TreeNode) => {
      entries.push(target ? buildAddProjectFromFolderEntry(target, activeRepo) : null)
    },
    canAddAsProject: (target: TreeNode) => canShowAddAsProjectAction(target, activeRepo),
    onOpenInTerminal: noop,
    onRequestDelete: noop,
    onCollapseFolderSubtree: noop,
    onFindInFolder: noop,
    onMoveDrop: noop,
    onDragTargetChange: noop,
    onDragSourceChange: noop,
    onDragExpandDir: noop,
    onNativeDragTargetChange: noop,
    onNativeDragExpandDir: noop
  }
}

function ExplorerAdmissionRows({
  activeRepo,
  entries
}: {
  activeRepo: Repo | null
  entries: (AddRepoDirectoryEntry | null)[]
}): React.JSX.Element {
  return (
    <TooltipProvider>
      <div>
        <FileExplorerRow {...rowProps(ALPHA_DIR, activeRepo, entries)} />
        <FileExplorerRow {...rowProps(BETA_DIR, activeRepo, entries)} />
        <FileExplorerRow {...rowProps(SSH_DIR, activeRepo, entries)} />
      </div>
    </TooltipProvider>
  )
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  document.body.innerHTML = ''
})

describe('Explorer directory Add as Project ownership, prefill, and SSH exclusion', () => {
  it('builds local, Alpha, and Beta directory entries from directory ownership instead of the focused repository', () => {
    expect(canShowAddAsProjectAction(LOCAL_DIR, BETA_FOCUS)).toBe(true)
    expect(buildAddProjectFromFolderEntry(LOCAL_DIR, BETA_FOCUS)).toEqual({
      id: expect.any(Number),
      kind: 'directory',
      path: '/Users/me/local-git',
      hostId: 'local',
      runtimeEnvironmentId: null
    })

    expect(canShowAddAsProjectAction(ALPHA_DIR, BETA_FOCUS)).toBe(true)
    expect(buildAddProjectFromFolderEntry(ALPHA_DIR, BETA_FOCUS)).toEqual({
      id: expect.any(Number),
      kind: 'directory',
      path: '/srv/alpha/paired-git',
      hostId: toRuntimeExecutionHostId(ALPHA_ENV),
      runtimeEnvironmentId: ALPHA_ENV
    })

    expect(canShowAddAsProjectAction(BETA_DIR, ALPHA_FOCUS)).toBe(true)
    expect(buildAddProjectFromFolderEntry(BETA_DIR, ALPHA_FOCUS)).toEqual({
      id: expect.any(Number),
      kind: 'directory',
      path: '/srv/beta/paired-git',
      hostId: toRuntimeExecutionHostId(BETA_ENV),
      runtimeEnvironmentId: BETA_ENV
    })

    expect(canShowAddAsProjectAction(ALPHA_DIR, null)).toBe(false)
    expect(canShowAddAsProjectAction(LOCAL_FILE, BETA_FOCUS)).toBe(false)
    expect(canShowAddAsProjectAction(UNRESOLVED_DIR, BETA_FOCUS)).toBe(false)
    expect(canShowAddAsProjectAction(SSH_DIR, BETA_FOCUS)).toBe(false)
    expect(buildAddProjectFromFolderEntry(SSH_DIR, BETA_FOCUS)).toBeNull()
    expect(
      canShowAddAsProjectAction(
        {
          ...ALPHA_DIR,
          operationOwner: {
            kind: 'runtime',
            environmentId: ALPHA_ENV,
            executionHostId: toSshExecutionHostId(ALPHA_ENV)
          }
        },
        BETA_FOCUS
      )
    ).toBe(false)
  })

  it('shows the context-menu admission action for Alpha and Beta directories but not direct SSH directories', async () => {
    const entries: (AddRepoDirectoryEntry | null)[] = []
    const view = render(<ExplorerAdmissionRows activeRepo={BETA_FOCUS} entries={entries} />)

    const alphaRow = screen.getByRole('button', { name: 'alpha-git' })
    fireEvent.contextMenu(alphaRow, { button: 2, clientX: 16, clientY: 16 })
    const alphaItem = await screen.findByRole('menuitem', { name: 'Add as Project...' })
    fireEvent.click(alphaItem)
    await waitFor(() => expect(entries).toHaveLength(1))
    expect(entries[0]).toEqual({
      id: expect.any(Number),
      kind: 'directory',
      path: '/srv/alpha/paired-git',
      hostId: toRuntimeExecutionHostId(ALPHA_ENV),
      runtimeEnvironmentId: ALPHA_ENV
    })
    await waitFor(() =>
      expect(screen.queryByRole('menuitem', { name: 'Add as Project...' })).toBeNull()
    )

    view.rerender(<ExplorerAdmissionRows activeRepo={ALPHA_FOCUS} entries={entries} />)
    const betaRow = screen.getByRole('button', { name: 'beta-git' })
    fireEvent.contextMenu(betaRow, { button: 2, clientX: 16, clientY: 16 })
    const betaItem = await screen.findByRole('menuitem', { name: 'Add as Project...' })
    fireEvent.click(betaItem)
    await waitFor(() => expect(entries).toHaveLength(2))
    expect(entries[1]).toEqual({
      id: expect.any(Number),
      kind: 'directory',
      path: '/srv/beta/paired-git',
      hostId: toRuntimeExecutionHostId(BETA_ENV),
      runtimeEnvironmentId: BETA_ENV
    })
    await waitFor(() =>
      expect(screen.queryByRole('menuitem', { name: 'Add as Project...' })).toBeNull()
    )

    view.rerender(<ExplorerAdmissionRows activeRepo={BETA_FOCUS} entries={entries} />)
    const sshRow = screen.getByRole('button', { name: 'ssh-git' })
    fireEvent.contextMenu(sshRow, { button: 2, clientX: 16, clientY: 16 })
    await screen.findByRole('menuitem', { name: /Copy Path/i })
    expect(screen.queryByRole('menuitem', { name: 'Add as Project...' })).toBeNull()
  })

  it('prefills the server path step with the directory entry and skips the host file browser', () => {
    for (const node of [ALPHA_DIR, BETA_DIR]) {
      const entry = buildAddProjectFromFolderEntry(node, BETA_FOCUS)
      expect(entry).not.toBeNull()
      if (!entry) {
        continue
      }
      const { result } = renderHook(() =>
        useAddRepoServerPathFlow({
          addRepoPath: async () => null,
          addNonGitFolder: async () => null,
          activeRuntimeEnvironmentId: entry.runtimeEnvironmentId,
          directoryEntry: entry,
          closeModal: noop,
          fetchWorktrees: noopAsync,
          getNestedRepoRuntimeKind: () => 'runtime',
          scanNestedRepos: async () => null,
          setActiveNestedScanId: noop,
          setNestedScanInProgress: noop,
          showNestedRepoReview: noop,
          onGitRepoReady: noopAsync,
          setAddProjectBusyLabel: noop,
          onWindowsDriveRefusal: noop
        })
      )
      expect(result.current.serverPath).toBe(node.path)

      const view = render(
        <TranslationScopeProvider>
          <Dialog open>
            <DialogContent>
              <AddRepoServerPathStartStep
                serverPath={result.current.serverPath}
                directoryEntry={entry}
                runtimeEnvironmentId={entry.runtimeEnvironmentId}
                isAddingServerPath={false}
                addProjectBusyLabel={null}
                onServerPathChange={noop}
                onAddServerPath={noop}
                onOpenCloneStep={noop}
                onOpenCreateStep={noop}
              />
            </DialogContent>
          </Dialog>
        </TranslationScopeProvider>
      )
      expect(screen.getByText('Add Project from Folder')).toBeTruthy()
      expect(screen.getByLabelText('Host path')).toHaveProperty('value', node.path)
      expect(screen.queryByRole('button', { name: 'Browse host filesystem' })).toBeNull()
      view.unmount()
    }
  })
})
