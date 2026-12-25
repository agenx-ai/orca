// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import type { SourceControlScope } from '@/components/right-sidebar/source-control/panel/worktree-scope'
import { selectScmScopeKey, useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makePersistedUI } from '@/store/slices/ui/ui-slice-test-harness'
import { useAppStore } from '@/store/index'
import type { PersistedUIState } from '../../../../shared/orca-profiles/persisted-ui-state-types'
import {
  DEFAULT_STATUS_BAR_ITEMS,
  applyDefaultOnStatusBarItems
} from '../../../../shared/status-bar/status-bar-defaults'
import { createEmptyRateLimitState } from '../../../../shared/agent-usage/rate-limits/rate-limit-state-factory'
import type { RateLimitState } from '../../../../shared/agent-usage/rate-limits/rate-limit-types'
import { StatusBarSurface } from './StatusBarSurface'

const mocks = vi.hoisted((): { rateLimits: RateLimitState | null } => ({ rateLimits: null }))

vi.mock('@/store/workspaces/floating/floating-workspace-unread-selector', () => ({
  selectFloatingWorkspaceHasUnread: () => false
}))
vi.mock('@/lib/keyboard/with-shortcut-hint', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useFloatingWorkspaceShortcutLabel: () => null
}))
vi.mock('@/lib/keyboard/useShortcutLabel', () => ({
  useShortcutKeyComboDetails: () => []
}))
vi.mock('./usage/use-usage-host-options', () => ({
  useUsageMachine: () => ({ pickedHostId: null })
}))
vi.mock('./usage/use-owner-usage-rate-limits', () => ({
  getUsageOwnerHostScope: () => null,
  useOwnerUsageRateLimits: () => ({
    owner: null,
    rateLimits: mocks.rateLimits,
    accounts: null,
    remoteOwner: null,
    refreshRemote: null
  })
}))
vi.mock('./usage/UsageRefreshButton', () => ({
  useProviderUsageRefresh: () => ({
    handleRefreshProvider: () => Promise.resolve(),
    isProviderRefreshing: () => false
  })
}))
vi.mock('./usage/ProviderDetailsMenu', () => ({
  useStatusBarMenuFocusHandoff: () => ({
    reset: () => {},
    onPointerDownOutside: () => {},
    onCloseAutoFocus: () => {}
  })
}))
vi.mock('./plugins/PluginStatusBarItems', () => ({ PluginStatusBarItems: () => null }))
vi.mock('./StatusBarUsageArea', () => ({ StatusBarUsageArea: () => null }))
vi.mock('./CaffeinateStatusSegment', () => ({ CaffeinateStatusSegment: () => null }))
vi.mock('../workspace-cleanup/removal/run/WorkspaceCleanupStatusChip', () => ({
  WorkspaceCleanupStatusChip: () => null
}))
vi.mock('./attention/StatusBarAttentionPill', () => ({ StatusBarAttentionPill: () => null }))
vi.mock('./GitBlameStatusSegment', () => ({ GitBlameStatusSegment: () => null }))
vi.mock('./editor-status/EditorStatusSegment', () => ({ EditorStatusSegment: () => null }))
vi.mock('./PetStatusSegment', () => ({ PetStatusSegment: () => null }))
vi.mock('./resources/ResourceUsageStatusSegment', () => ({
  ResourceUsageStatusSegment: () => null
}))
vi.mock('./host-connections/PortsStatusSegment', () => ({ PortsStatusSegment: () => null }))
vi.mock('./host-connections/SshStatusSegment', () => ({ SshStatusSegment: () => null }))

const WORKTREE_ID = 'repo:/a'

const SCOPE: SourceControlScope = {
  worktreeId: WORKTREE_ID,
  repoId: 'repo',
  executionHostId: 'local',
  attachedAt: 0,
  placementWorkspaceId: WORKTREE_ID,
  repo: { id: 'repo', path: '/a', displayName: 'a', badgeColor: '', addedAt: 0 },
  worktree: makeWorktree({ id: WORKTREE_ID, repoId: 'repo', path: '/a', head: 'head1' }),
  gitCopy: {
    worktreeId: WORKTREE_ID,
    hostId: 'local',
    connectionId: undefined,
    transport: { kind: 'local' }
  }
}

const REPO: ScmRepo = {
  key: 'local::a',
  origin: 'workspace',
  kind: 'repository',
  scope: SCOPE,
  worktreeId: WORKTREE_ID,
  worktreePath: '/a',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'a',
  pathLabel: 'a',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: true,
  nested: null,
  initialBranch: 'main'
}

function setWorkspaceState(): void {
  useAppStore.setState({
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: 'local',
    repos: [SCOPE.repo],
    worktreesByRepo: { repo: [SCOPE.worktree] },
    gitStatusByWorktree: { [WORKTREE_ID]: [] },
    gitStatusHeadByWorktree: { [WORKTREE_ID]: 'head1' },
    gitStatusBranchByWorktree: { [WORKTREE_ID]: 'refs/heads/main' },
    gitConflictOperationByWorktree: { [WORKTREE_ID]: 'unknown' },
    remoteStatusesByWorktree: {
      [WORKTREE_ID]: { hasUpstream: true, upstreamName: 'origin/main', ahead: 1, behind: 0 }
    },
    remoteOperations: [],
    runtimeStatusByEnvironmentId: new Map(),
    runtimeEnvironments: [],
    rightSidebarOpen: true,
    rightSidebarEffectiveTab: 'source-control',
    ensureDetectedAgents: async () => []
  })
  const scopeKey = selectScmScopeKey(useAppStore.getState())
  useScmViewStore.setState({
    scopeKey,
    persistKey: null,
    repos: [REPO],
    requestedSelection: [REPO.key],
    requestedActive: REPO.key,
    anchorKey: null
  })
}

function renderSurface() {
  return render(
    <TooltipProvider>
      <StatusBarSurface floatingTerminalOpen={false} />
    </TooltipProvider>
  )
}

function statusBarElement(container: HTMLElement): HTMLElement {
  const element = container.querySelector('[data-orca-status-bar]')
  if (!(element instanceof HTMLElement)) {
    throw new Error('status bar root missing')
  }
  return element
}

async function openStatusBarMenu(container: HTMLElement): Promise<void> {
  // Let a previous close finish restoring focus before reopening; a focus event after open dismisses it.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  await act(async () => {
    fireEvent.contextMenu(statusBarElement(container), {
      button: 2,
      clientX: 24,
      clientY: 12
    })
  })
  await screen.findByRole('menu', {}, { timeout: 10_000 })
}

function sourceControlToggle(): HTMLElement {
  return screen.getByRole('menuitemcheckbox', { name: 'Source Control' })
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  mocks.rateLimits = createEmptyRateLimitState()
  setWorkspaceState()
})

afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'api')
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
})

describe('Source Control status bar visibility toggle', () => {
  it('defaults Source Control on, hides and restores the repo branch segment from the status bar menu', async () => {
    expect(DEFAULT_STATUS_BAR_ITEMS).toContain('source-control')
    const defaultApplied = applyDefaultOnStatusBarItems({})
    expect(defaultApplied.items).toContain('source-control')
    expect(defaultApplied.flags._sourceControlStatusBarDefaultAdded).toBe(true)

    const persisted: Partial<PersistedUIState> = {}
    const uiSet = vi.fn((patch: Partial<PersistedUIState>) => {
      Object.assign(persisted, patch)
      return Promise.resolve()
    })
    Object.assign(window, { api: { ui: { set: uiSet } } })

    useAppStore
      .getState()
      .hydratePersistedUI(makePersistedUI({ statusBarItems: ['claude'] }), 'startup')
    expect(useAppStore.getState().statusBarItems).toContain('source-control')
    expect(persisted._sourceControlStatusBarDefaultAdded).toBe(true)

    const { container } = renderSurface()
    expect(screen.getByRole('button', { name: 'Switch branch: main' })).toBeTruthy()

    await openStatusBarMenu(container)
    const initialToggle = sourceControlToggle()
    expect(initialToggle.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(initialToggle)
    await act(async () => {
      await Promise.resolve()
    })
    expect(useAppStore.getState().statusBarItems).not.toContain('source-control')
    expect(screen.queryByRole('button', { name: 'Switch branch: main' })).toBeNull()
    expect(persisted.statusBarItems).not.toContain('source-control')
    expect(uiSet).toHaveBeenCalledWith(
      expect.objectContaining({ statusBarItems: useAppStore.getState().statusBarItems })
    )

    await openStatusBarMenu(container)
    const hiddenToggle = sourceControlToggle()
    expect(hiddenToggle.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(hiddenToggle)
    await act(async () => {
      await Promise.resolve()
    })
    expect(useAppStore.getState().statusBarItems).toContain('source-control')
    expect(screen.getByRole('button', { name: 'Switch branch: main' })).toBeTruthy()
    expect(persisted.statusBarItems).toContain('source-control')

    await openStatusBarMenu(container)
    fireEvent.click(sourceControlToggle())
    await act(async () => {
      await Promise.resolve()
    })
    expect(useAppStore.getState().statusBarItems).not.toContain('source-control')
  })

  it('keeps Source Control hidden across a simulated reload when it was turned off', async () => {
    const persisted: Partial<PersistedUIState> = {}
    const uiSet = vi.fn((patch: Partial<PersistedUIState>) => {
      Object.assign(persisted, patch)
      return Promise.resolve()
    })
    Object.assign(window, { api: { ui: { set: uiSet } } })
    useAppStore
      .getState()
      .hydratePersistedUI(makePersistedUI({ statusBarItems: ['claude'] }), 'startup')

    const first = renderSurface()
    await openStatusBarMenu(first.container)
    fireEvent.click(sourceControlToggle())
    await act(async () => {
      await Promise.resolve()
    })
    expect(useAppStore.getState().statusBarItems).not.toContain('source-control')
    expect(persisted.statusBarItems).not.toContain('source-control')
    first.unmount()

    cleanup()
    useAppStore.setState(useAppStore.getInitialState(), true)
    useScmViewStore.setState(useScmViewStore.getInitialState(), true)
    useAppStore.getState().hydratePersistedUI(makePersistedUI(persisted), 'startup')
    expect(useAppStore.getState().statusBarItems).not.toContain('source-control')

    setWorkspaceState()
    const reloaded = renderSurface()
    expect(screen.queryByRole('button', { name: 'Switch branch: main' })).toBeNull()

    await openStatusBarMenu(reloaded.container)
    expect(sourceControlToggle().getAttribute('aria-checked')).toBe('false')
  })
})
