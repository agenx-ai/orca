// @vitest-environment happy-dom
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { publicRuntimeEnvironment } from '@/runtime/rpc/testing/paired-runtime-environment-test-fixture'
import { FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { BranchNodeMenu, type BranchNodeActions } from './branch-node-menu'
import { useCompareBlockedReason } from './use-compare-blocked-reason'

const capabilities = vi.hoisted(() => new Map<string, boolean | null>())

vi.mock('../../../folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: (_target: unknown, capability: string) =>
    capabilities.get(capability) ?? true
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  }
}))

const repo: ScmRepo = {
  key: 'local::nested:branch-menu',
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: 'nested:branch-menu',
  worktreePath: '/workspace/branch-menu',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'environment', environmentId: 'env-1' },
  name: 'branch-menu',
  pathLabel: 'branch-menu',
  hostLabel: 'Build host',
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

const branch: GitHistoryItemRef = {
  id: 'refs/heads/topic',
  name: 'topic',
  category: 'branches',
  upstream: {
    name: 'origin/topic',
    ahead: 1,
    behind: 0,
    remote: 'origin',
    remoteRef: 'refs/heads/topic'
  }
}

function makeActions(overrides: Partial<BranchNodeActions> = {}): BranchNodeActions {
  return {
    switchTo: vi.fn(),
    compareWithHead: vi.fn(),
    compareWithUpstream: vi.fn(),
    compareWith: vi.fn(),
    merge: vi.fn(),
    rebase: vi.fn(),
    push: vi.fn(),
    fetchBranch: vi.fn(),
    rename: vi.fn(),
    remove: vi.fn(),
    removeRemote: vi.fn(),
    switchBusy: false,
    writeBusy: false,
    compareBlockedReason: null,
    ...overrides
  }
}

function renderMenu(item: GitHistoryItemRef, actions: BranchNodeActions, current = false): void {
  render(
    <TooltipProvider>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button type="button" data-testid="branch-row">
            {item.name}
          </button>
        </ContextMenuTrigger>
        <BranchNodeMenu branch={item} current={current} repo={repo} actions={actions} />
      </ContextMenu>
    </TooltipProvider>
  )
  fireEvent.contextMenu(screen.getByTestId('branch-row'))
}

const initialEnvironments = useAppStore.getState().runtimeEnvironments

beforeEach(() => {
  capabilities.clear()
  useAppStore.setState({ runtimeEnvironments: [] })
})

afterEach(() => {
  cleanup()
  capabilities.clear()
  useAppStore.setState({ runtimeEnvironments: initialEnvironments })
})

describe('BranchNodeMenu right-click Switch and comparison actions', () => {
  it('offers Switch from the menu and keeps it off with the worktree reason when another checkout holds the branch', () => {
    const actions = makeActions()
    renderMenu(branch, actions)
    fireEvent.click(screen.getByTestId('scm-branch-menu-switch'))
    expect(actions.switchTo).toHaveBeenCalledTimes(1)
    expect(actions.switchTo).toHaveBeenCalledWith(branch)
    cleanup()

    const occupied = makeActions()
    const occupiedBranch: GitHistoryItemRef = {
      ...branch,
      worktreePath: '/workspace/other-worktree'
    }
    renderMenu(occupiedBranch, occupied)
    const item = screen.getByTestId('scm-branch-menu-switch')
    expect(item.getAttribute('data-disabled')).not.toBeNull()
    expect(item.getAttribute('aria-label')).toBe(
      'Switch to Branch. Checked out in another worktree'
    )
    fireEvent.click(item)
    expect(occupied.switchTo).not.toHaveBeenCalled()
  })

  it('runs Compare with HEAD, Upstream and… from the menu and disables them with the host reason', () => {
    const actions = makeActions()
    renderMenu(branch, actions)
    const trigger = screen.getByTestId('branch-row')
    fireEvent.click(screen.getByTestId('scm-branch-menu-compare-head'))
    expect(actions.compareWithHead).toHaveBeenCalledWith(branch)
    fireEvent.contextMenu(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Compare with Upstream' }))
    expect(actions.compareWithUpstream).toHaveBeenCalledWith(branch, 'origin/topic')
    fireEvent.contextMenu(trigger)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Compare with…' }))
    expect(actions.compareWith).toHaveBeenCalledWith(branch)
    cleanup()

    const reason = 'Update Orca on Build host to compare branches.'
    const blocked = makeActions({ compareBlockedReason: reason })
    renderMenu(branch, blocked)
    const head = screen.getByTestId('scm-branch-menu-compare-head')
    expect(head.getAttribute('data-disabled')).not.toBeNull()
    expect(head.getAttribute('aria-label')).toBe(`Compare with HEAD. ${reason}`)
    const upstream = screen.getByRole('menuitem', { name: `Compare with Upstream. ${reason}` })
    expect(upstream.getAttribute('data-disabled')).not.toBeNull()
    fireEvent.click(head)
    fireEvent.click(upstream)
    fireEvent.click(screen.getByRole('menuitem', { name: `Compare with… ${reason}` }))
    expect(blocked.compareWithHead).not.toHaveBeenCalled()
    expect(blocked.compareWithUpstream).not.toHaveBeenCalled()
    expect(blocked.compareWith).not.toHaveBeenCalled()
    cleanup()

    const gone = makeActions()
    renderMenu(
      {
        ...branch,
        upstream: { name: 'origin/topic', ahead: 0, behind: 0, gone: true, remote: 'origin' }
      },
      gone
    )
    expect(screen.queryByRole('menuitem', { name: 'Compare with Upstream' })).toBeNull()
  })
})

describe('useCompareBlockedReason', () => {
  it('names the host when it lacks git.folder-compare.v1 and allows a capable host', () => {
    useAppStore.setState({
      runtimeEnvironments: [publicRuntimeEnvironment({ id: 'env-1', name: 'Build host' })]
    })
    capabilities.set(FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY, false)
    const blocked = renderHook(() => useCompareBlockedReason(repo))
    expect(blocked.result.current).toBe('Update Orca on Build host to compare branches.')

    capabilities.set(FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY, true)
    const allowed = renderHook(() => useCompareBlockedReason(repo))
    expect(allowed.result.current).toBeNull()

    capabilities.set(FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY, false)
    useAppStore.setState({ runtimeEnvironments: [] })
    const unnamed = renderHook(() => useCompareBlockedReason(repo))
    expect(unnamed.result.current).toBe('Update Orca on env-1 to compare branches.')
  })
})
