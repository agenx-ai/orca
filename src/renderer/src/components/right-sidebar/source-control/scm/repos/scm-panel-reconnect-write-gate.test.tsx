// @vitest-environment happy-dom

import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { useAppStore } from '@/store/index'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { Repo } from '../../../../../../../shared/repository/repo-types'
import type { FolderNestedRepoScanResult } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import type { SshConnectionState } from '../../../../../../../shared/remote-runtime/ssh/ssh-types'
import { runtimeEnvironmentStatusFromSnapshot } from '../../../../../../../shared/remote-runtime/host-status/runtime-host-status'
import { createFolderNestedGitSelector } from '../../../../../../../shared/folder-workspaces/folder-nested-git'

const FOLDER_REPO: Repo = {
  id: 'folder-project-repo',
  path: '/work/folder',
  displayName: 'folder',
  badgeColor: '#000',
  addedAt: 1,
  kind: 'folder',
  connectionId: 'ssh-target',
  executionHostId: 'runtime:env-1'
}

const FOLDER_WORKTREE = makeWorktree({
  id: 'wt-folder',
  repoId: FOLDER_REPO.id,
  path: FOLDER_REPO.path,
  hostId: 'runtime:env-1',
  branch: 'main'
})

const SCAN: FolderNestedRepoScanResult = {
  folderPath: '/work/folder',
  repos: [
    { relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' },
    { relativePath: 'web', displayName: 'web', depth: 1, branch: 'main' }
  ],
  durationMs: 1,
  maxDepth: 5,
  maxRepos: 100,
  settingsFingerprint: 'fp',
  settingsError: false,
  autorefresh: true,
  autofetch: false,
  autofetchPeriod: 180,
  stopped: false,
  timedOut: false,
  truncated: false
}

const ENVIRONMENT_ID = 'env-1'
const SSH_TARGET = 'ssh-target'
const APP_ID = createFolderNestedGitSelector(FOLDER_WORKTREE.id, 'app')
const WEB_ID = createFolderNestedGitSelector(FOLDER_WORKTREE.id, 'web')
const scanState = vi.hoisted(() => {
  let rootVerified = true
  const listeners = new Set<() => void>()
  return {
    get rootVerified() {
      return rootVerified
    },
    set rootVerified(next: boolean) {
      rootVerified = next
      for (const listener of listeners) {
        listener()
      }
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
})

function sshState(
  status: SshConnectionState['status'],
  backgroundReconnect?: true
): SshConnectionState {
  return {
    targetId: SSH_TARGET,
    status,
    backgroundReconnect,
    error: null,
    reconnectAttempt: status === 'reconnecting' ? 1 : 0
  }
}

function setSshState(state: SshConnectionState): void {
  act(() => {
    useAppStore.setState({
      sshStateByEnvironment: new Map([
        [
          ENVIRONMENT_ID,
          {
            connectionStates: new Map([[SSH_TARGET, state]]),
            targetLabels: new Map(),
            targetGenerations: new Map(),
            removedTargetLabels: new Map(),
            targetsHydrated: true
          }
        ]
      ])
    })
  })
}

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  },
  useIntlLocale: () => 'en-US'
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))
vi.mock('@/components/right-sidebar/source-control/folder/use-folder-repos', async () => {
  const { useSyncExternalStore } = await import('react')
  return {
    useFolderReposScan: () => {
      const rootVerified = useSyncExternalStore(scanState.subscribe, () => scanState.rootVerified)
      return {
        result: SCAN,
        settingsVerified: rootVerified,
        rootVerified,
        scanning: false,
        loading: false,
        error: null,
        scanProgress: null,
        stopped: false,
        rescan: () => {},
        rescanVersion: 0,
        cancelScan: () => {},
        updateRepoBranch: () => {}
      }
    }
  }
})
vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('./use-scm-status-refresh', () => ({
  useScmStatusRefresh: () => ({ refreshRepo: async () => {} })
}))
vi.mock('../changes/use-scm-changes-pane', () => ({
  useScmChangesPane: () => ({
    title: 'Changes',
    visibleByDefault: true,
    children: <div data-testid="mock-changes-pane" />
  })
}))
vi.mock('../views/scm-views-pane-spec', () => ({
  useScmViewsPaneSpec: () => ({
    id: 'views',
    title: 'Views',
    visibleByDefault: false,
    children: <div data-testid="mock-views-pane" />
  })
}))
vi.mock('../panes/scm-pane-stack', () => ({
  ScmPaneStack: ({
    panes
  }: {
    panes: readonly { id: string; title: React.ReactNode; children: React.ReactNode }[]
  }) => (
    <div data-testid="scm-pane-stack">
      {panes.map((pane) => (
        <section key={pane.id} data-scm-pane-id={pane.id}>
          <span>{pane.title}</span>
          {pane.children}
        </section>
      ))}
    </div>
  )
}))
vi.mock('./scm-owner-status-observers', () => ({
  ScmOwnerStatusObservers: () => null
}))
vi.mock('../../panel/ProjectSecretsMissingBanner', () => ({
  ProjectSecretsMissingBanner: () => null
}))
vi.mock('../../panel/use-task-folder-source-control-route', () => ({
  useTaskFolderSourceControlRoute: () => null
}))

import ScmPanel from '../scm-panel'

function setStore(): void {
  const ready = runtimeEnvironmentStatusFromSnapshot({
    environmentId: ENVIRONMENT_ID,
    pairingRevision: 1,
    sequence: 1,
    checkedAt: 0,
    transport: 'ready',
    verification: 'verified',
    status: {
      runtimeId: 'remote',
      rendererGraphEpoch: 0,
      graphStatus: 'ready',
      authoritativeWindowId: null,
      liveTabCount: 0,
      liveLeafCount: 0
    }
  })
  const statusBranch = 'refs/heads/main'
  const upstream = { hasUpstream: true, upstreamName: 'origin/main', ahead: 0, behind: 0 }
  useAppStore.setState({
    repos: [FOLDER_REPO],
    worktreesByRepo: { [FOLDER_REPO.id]: [FOLDER_WORKTREE] },
    activeRepoId: FOLDER_REPO.id,
    activeWorktreeId: FOLDER_WORKTREE.id,
    activeWorkspaceExecutionHostId: 'runtime:env-1',
    activeWorkspaceKey: null,
    folderWorkspaces: [],
    gitStatusByWorktree: { [APP_ID]: [], [WEB_ID]: [] },
    gitStatusHeadByWorktree: { [APP_ID]: 'head-app', [WEB_ID]: 'head-web' },
    gitStatusBranchByWorktree: { [APP_ID]: statusBranch, [WEB_ID]: statusBranch },
    gitConflictOperationByWorktree: { [APP_ID]: 'unknown', [WEB_ID]: 'unknown' },
    remoteStatusesByWorktree: { [APP_ID]: upstream, [WEB_ID]: upstream },
    remoteOperations: [],
    runtimeEnvironments: [],
    runtimeStatusByEnvironmentId: new Map([[ENVIRONMENT_ID, ready]]),
    sshConnectionStates: new Map(),
    sshStateByEnvironment: new Map([
      [
        ENVIRONMENT_ID,
        {
          connectionStates: new Map([[SSH_TARGET, sshState('connected')]]),
          targetLabels: new Map(),
          targetGenerations: new Map(),
          removedTargetLabels: new Map(),
          targetsHydrated: true
        }
      ]
    ]),
    rightSidebarOpen: true,
    rightSidebarEffectiveTab: 'source-control'
  })
}

beforeEach(() => {
  window.localStorage.clear()
  scanState.rootVerified = true
  useScmViewStore.setState({
    scopeKey: null,
    persistKey: null,
    repos: [],
    requestedSelection: [],
    requestedActive: null,
    anchorKey: null
  })
  setStore()
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  window.localStorage.clear()
})

function rowButtons(): { branch: HTMLElement; sync: HTMLElement } {
  const row = screen.getAllByTestId('folder-repo-row')[0]
  if (!row) {
    throw new Error('Missing repository row')
  }
  return {
    branch: row.querySelector('[data-testid="scm-repo-branch"]') ?? row,
    sync: row.querySelector('[data-testid="scm-repo-sync"]') ?? row
  }
}

describe('paired SSH reconnect banner and write gate UI', () => {
  it('keeps the banner and row writes enabled through a first manual connect, blocks them during automatic redial, and restores on connected', () => {
    setSshState(sshState('connecting'))
    render(
      <TooltipProvider>
        <ScmPanel />
      </TooltipProvider>
    )

    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()
    expect(rowButtons().branch.getAttribute('aria-disabled')).toBeNull()
    expect(rowButtons().sync.getAttribute('aria-disabled')).toBeNull()

    setSshState(sshState('connected'))
    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()
    expect(rowButtons().branch.getAttribute('aria-disabled')).toBeNull()
    expect(rowButtons().sync.getAttribute('aria-disabled')).toBeNull()

    setSshState(sshState('reconnecting'))
    expect(screen.getByTestId('folder-repos-disconnected').textContent).toBe(
      'The host is disconnected. Reconnect to manage repositories.'
    )
    expect(rowButtons().branch.getAttribute('aria-disabled')).toBe('true')
    expect(rowButtons().branch.getAttribute('title')).toBe(
      'The host is disconnected. Reconnect to manage repositories.'
    )
    expect(rowButtons().sync.getAttribute('aria-disabled')).toBe('true')

    setSshState(sshState('connecting', true))
    expect(screen.getByTestId('folder-repos-disconnected')).toBeTruthy()
    expect(rowButtons().branch.getAttribute('aria-disabled')).toBe('true')
    expect(rowButtons().sync.getAttribute('aria-disabled')).toBe('true')

    setSshState(sshState('connected'))
    expect(screen.queryByTestId('folder-repos-disconnected')).toBeNull()
    expect(rowButtons().branch.getAttribute('aria-disabled')).toBeNull()
    expect(rowButtons().sync.getAttribute('aria-disabled')).toBeNull()
  })

  it('shows cached rows but blocks row writes and selection until the folder root is confirmed', () => {
    scanState.rootVerified = false
    render(
      <TooltipProvider>
        <ScmPanel />
      </TooltipProvider>
    )
    const reason =
      "Confirming this folder's location. Repository actions are unavailable until it is confirmed."

    expect(screen.getAllByTestId('folder-repo-row')).toHaveLength(2)
    expect(rowButtons().branch.getAttribute('aria-disabled')).toBe('true')
    expect(rowButtons().branch.getAttribute('title')).toBe(reason)
    expect(rowButtons().sync.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getAllByTestId('folder-repo-row')[0]?.getAttribute('aria-disabled')).toBe('true')

    const rowsBefore = screen.getAllByTestId('folder-repo-row')
    expect(rowsBefore[0]?.getAttribute('aria-selected')).toBe('true')
    expect(rowsBefore[1]?.getAttribute('aria-selected')).toBe('false')
    fireEvent.click(rowsBefore[1]!)
    expect(screen.getAllByTestId('folder-repo-row')[1]?.getAttribute('aria-selected')).toBe('false')

    act(() => {
      scanState.rootVerified = true
    })
    expect(rowButtons().branch.getAttribute('aria-disabled')).toBeNull()
    expect(rowButtons().sync.getAttribute('aria-disabled')).toBeNull()
    expect(screen.getAllByTestId('folder-repo-row')[0]?.getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(screen.getAllByTestId('folder-repo-row')[1]!)
    expect(screen.getAllByTestId('folder-repo-row')[1]?.getAttribute('aria-selected')).toBe('true')
  })
})
