// @vitest-environment happy-dom
import React from 'react'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import {
  loadScmWorkspaceLayout,
  scmLayoutScopeKey
} from '@/lib/source-control/scm-view/scm-layout-persistence'
import type { ScmRepo } from '../repos/scm-repo-types'
import { RepositoriesPane } from './repositories-pane'
import { buildRepositoryRows } from './repository-rows'
import { useRepositoriesViewState } from './use-repositories-view-state'
import type { SubmoduleTasks } from './submodule-actions-menu'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))
vi.mock('@/runtime/source-control/git/runtime-git-remote-client', () => ({
  listRuntimeGitRemotes: vi.fn(async () => [{ name: 'origin' }])
}))
vi.mock('@/runtime/source-control/git/runtime-git-sync-client', () => ({
  pushRuntimeGit: vi.fn(),
  fetchRuntimeGit: vi.fn(),
  pullRuntimeGit: vi.fn(),
  getRuntimeGitUpstreamStatus: vi.fn()
}))

const SUBMODULE_TASKS: SubmoduleTasks = {
  entries: {},
  copy: {
    action: () => '',
    failed: '',
    done: '',
    cancelled: '',
    stop: '',
    actions: ''
  },
  run: () => {},
  cancel: () => {}
}

function makeRepo(args: {
  key: string
  name: string
  relativePath: string
  discoveryIndex: number
  parentKey?: string
  uninitializedSubmodules?: string[]
}): ScmRepo {
  return {
    key: args.key,
    origin: 'nested',
    kind: args.parentKey ? 'submodule' : 'repository',
    scope: null,
    worktreeId: `nested:root:${args.name}`,
    worktreePath: `/work/root/${args.relativePath}`,
    executionHostId: 'local',
    connectionId: null,
    target: { kind: 'local' },
    name: args.name,
    pathLabel: args.relativePath,
    hostLabel: null,
    parentKey: args.parentKey ?? null,
    discoveryIndex: args.discoveryIndex,
    supportsHostedReview: false,
    nested: {
      relativePath: args.relativePath,
      displayName: args.name,
      depth: args.relativePath.split('/').length,
      branch: 'main',
      ...(args.uninitializedSubmodules
        ? { hasSubmodules: true, uninitializedSubmodules: args.uninitializedSubmodules }
        : {})
    },
    initialBranch: 'main'
  }
}

const REPOS: readonly ScmRepo[] = [
  makeRepo({
    key: 'local::nested:pending-parent',
    name: 'pending-parent',
    relativePath: 'pending-parent',
    discoveryIndex: 0,
    uninitializedSubmodules: ['pending-parent/lib']
  }),
  makeRepo({
    key: 'local::nested:parent',
    name: 'parent',
    relativePath: 'parent',
    discoveryIndex: 1
  }),
  makeRepo({
    key: 'local::nested:child',
    name: 'child',
    relativePath: 'parent/child',
    discoveryIndex: 2,
    parentKey: 'local::nested:parent'
  })
]

function PaneHarness({ persistKey }: { persistKey: string }): React.JSX.Element {
  const view = useRepositoriesViewState(persistKey)
  const rows = buildRepositoryRows(REPOS, view.sort, view.expandedOverrides)
  return (
    <TooltipProvider>
      <RepositoriesPane
        rows={rows}
        notices={{ leading: [], trailing: [] }}
        repoCount={REPOS.length}
        folder={null}
        refreshRepo={async () => {}}
        onRescan={() => {}}
        submoduleTasks={SUBMODULE_TASKS}
        onToggleExpanded={view.setExpanded}
      />
    </TooltipProvider>
  )
}

function repoRow(key: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-repo-key="${key}"]`)
  if (!element) {
    throw new Error(`Missing repository row ${key}`)
  }
  return element
}

function toggle(key: string, label: 'Expand' | 'Collapse'): void {
  const button = repoRow(key).querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)
  if (!button) {
    throw new Error(`Missing ${label} button for ${key}`)
  }
  fireEvent.click(button)
}

beforeEach(() => {
  window.localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
  const ready = { hasUpstream: true, ahead: 0, behind: 0 }
  useAppStore.setState({
    gitStatusByWorktree: Object.fromEntries(REPOS.map((repo) => [repo.worktreeId, []])),
    gitStatusHeadByWorktree: Object.fromEntries(REPOS.map((repo) => [repo.worktreeId, 'head'])),
    gitStatusBranchByWorktree: Object.fromEntries(
      REPOS.map((repo) => [repo.worktreeId, 'refs/heads/main'])
    ),
    gitConflictOperationByWorktree: Object.fromEntries(
      REPOS.map((repo) => [repo.worktreeId, 'unknown'])
    ),
    remoteStatusesByWorktree: Object.fromEntries(REPOS.map((repo) => [repo.worktreeId, ready])),
    remoteOperations: [],
    rightSidebarOpen: true,
    rightSidebarEffectiveTab: 'source-control'
  })
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('repository expansion persistence and host scope', () => {
  it('persists manual expand and collapse overrides per host and restores them after switching back or reopening', () => {
    const scopeHostA = scmLayoutScopeKey('local', 'folder:same')
    const scopeHostB = scmLayoutScopeKey('ssh:other', 'folder:same')
    const view = render(<PaneHarness persistKey={scopeHostA} />)

    // A parent holding only uninitialized submodules starts collapsed; the parent with a child starts expanded.
    expect(repoRow('local::nested:pending-parent').getAttribute('aria-expanded')).toBe('false')
    expect(repoRow('local::nested:parent').getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('[data-testid="scm-repo-uninitialized-submodule"]')).toBeNull()
    expect(document.querySelector('[data-repo-key="local::nested:child"]')).not.toBeNull()

    toggle('local::nested:pending-parent', 'Expand')
    expect(repoRow('local::nested:pending-parent').getAttribute('aria-expanded')).toBe('true')
    expect(
      document
        .querySelector('[data-testid="scm-repo-uninitialized-submodule"]')
        ?.getAttribute('data-relative-path')
    ).toBe('pending-parent/lib')
    toggle('local::nested:parent', 'Collapse')
    expect(repoRow('local::nested:parent').getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[data-repo-key="local::nested:child"]')).toBeNull()

    expect(loadScmWorkspaceLayout(scopeHostA).repositoriesExpanded).toEqual({
      'local::nested:pending-parent': true,
      'local::nested:parent': false
    })

    // The same workspace path on another host keeps its own defaults.
    view.rerender(<PaneHarness persistKey={scopeHostB} />)
    expect(repoRow('local::nested:pending-parent').getAttribute('aria-expanded')).toBe('false')
    expect(repoRow('local::nested:parent').getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('[data-repo-key="local::nested:child"]')).not.toBeNull()
    expect(loadScmWorkspaceLayout(scopeHostB).repositoriesExpanded).toBeUndefined()

    view.rerender(<PaneHarness persistKey={scopeHostA} />)
    expect(repoRow('local::nested:pending-parent').getAttribute('aria-expanded')).toBe('true')
    expect(repoRow('local::nested:parent').getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[data-repo-key="local::nested:child"]')).toBeNull()

    view.unmount()
    render(<PaneHarness persistKey={scopeHostA} />)
    expect(repoRow('local::nested:pending-parent').getAttribute('aria-expanded')).toBe('true')
    expect(repoRow('local::nested:parent').getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('[data-repo-key="local::nested:child"]')).toBeNull()
  })
})
