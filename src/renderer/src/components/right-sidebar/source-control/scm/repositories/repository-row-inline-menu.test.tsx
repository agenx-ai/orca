// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ScmRepo, ScmRepoSummary } from '../repos/scm-repo-types'
import type { ScmRepoStatusBarModel } from '@/components/status-bar/use-scm-repo-status-bar'
import type { RepositoryRepoRow } from './repository-rows'

const mocks = vi.hoisted(() => {
  const status: ScmRepoStatusBarModel = {
    view: {
      branch: 'feature',
      markers: '',
      detached: false,
      operation: 'unknown',
      rebasing: false,
      sync: {
        action: 'sync',
        ahead: 1,
        behind: 2,
        upstreamName: 'origin/feature',
        counts: '2↓ 1↑',
        blockedReason: null
      }
    },
    reachable: true,
    repoId: 'repo-a',
    canWrite: true,
    busyKind: null,
    runSync: () => {},
    onBranchLanded: () => {}
  }
  return {
    status,
    runSync: vi.fn(),
    select: vi.fn(),
    actions: {
      busy: false,
      writable: () => true,
      remote: vi.fn(async () => {}),
      undoCommit: vi.fn(async () => {}),
      abortOperation: vi.fn(async () => {}),
      createBranch: vi.fn(async () => {}),
      renameBranch: vi.fn(async () => {}),
      addRemote: vi.fn(async () => {}),
      stash: vi.fn(async () => {}),
      applyLatestStash: vi.fn(async () => {}),
      createTag: vi.fn(async () => {}),
      exclude: vi.fn(async () => {}),
      reveal: vi.fn(),
      copyPath: vi.fn(),
      removeFromParent: null,
      write: vi.fn(async () => {})
    }
  }
})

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
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback,
  getIntlLocale: () => 'en-US'
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }
}))
vi.mock('@/store/index', () => {
  const state = {
    agentStatusByPaneKey: {
      projection: { summary: () => ({ hasLiveWorking: false }) }
    },
    remoteOperations: []
  }
  return {
    useAppStore: (selector: (value: typeof state) => unknown) => selector(state)
  }
})
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))
vi.mock('../../folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('../repos/use-scm-repo-reachable', () => ({
  useScmRepoReachable: () => true
}))
vi.mock('../repos/use-scm-repo-summary', () => ({
  useScmRepoSummary: (): ScmRepoSummary => ({
    branch: 'feature',
    detached: false,
    head: 'head-1',
    ahead: 1,
    behind: 2,
    hasUpstream: true,
    changeCount: 0,
    stagedCount: 0,
    workingTreeCount: 0,
    conflictCount: 0,
    operation: 'unknown',
    readError: null,
    huge: false,
    statusKnown: true
  })
}))
vi.mock('@/components/status-bar/use-scm-repo-status-bar', () => ({
  useScmRepoStatusBar: () => ({ ...mocks.status, runSync: mocks.runSync })
}))
vi.mock('./use-repository-actions', () => ({
  useRepositoryActions: () => mocks.actions,
  UNBORN_HEAD: '(initial)'
}))
vi.mock('./use-latest-stash', () => ({ useLatestStash: () => null }))
vi.mock('./repository-worktrees-menu', () => ({ RepositoryWorktreesMenu: () => null }))
vi.mock('../changes/use-scm-repo-copy-status', () => ({
  useScmRepoCopyStatus: () => null
}))
vi.mock('../../branches/WorkspaceBranchPicker', async () => {
  const React = await import('react')
  function MockWorkspaceBranchPicker(props: {
    repoId: string
    worktreeId: string
    target: { kind: string }
    trigger: React.ReactElement
  }): React.JSX.Element {
    return React.createElement(
      'div',
      {
        'data-testid': 'workspace-branch-picker',
        'data-repo-id': props.repoId,
        'data-worktree-id': props.worktreeId,
        'data-target-kind': props.target.kind
      },
      props.trigger
    )
  }
  return { WorkspaceBranchPicker: MockWorkspaceBranchPicker }
})

import { RepositoryRow } from './repository-row'

const REPO: ScmRepo = {
  key: 'local::nested:app',
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-app',
  worktreePath: '/workspace/app',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'app',
  pathLabel: 'app',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: { relativePath: 'app', displayName: 'app', depth: 1, branch: 'feature' },
  initialBranch: 'feature'
}

function RenderRow({ repo = REPO }: { repo?: ScmRepo }): React.JSX.Element {
  const row: RepositoryRepoRow = {
    kind: 'repo',
    key: repo.key,
    repo,
    depth: 0,
    expandable: false,
    expanded: true,
    description: null
  }
  return (
    <TooltipProvider>
      <RepositoryRow
        row={row}
        index={0}
        selected={false}
        active={false}
        tabbable
        showSelectedIcon={false}
        folder={null}
        refreshRepo={async () => {}}
        onRescan={() => {}}
        submoduleTasks={{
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
        }}
        onSelect={mocks.select}
        onToggleExpanded={() => {}}
        onFocusIndex={() => {}}
      />
    </TooltipProvider>
  )
}

function topLevelMenuLabels(): string[] {
  const menu = document.querySelector<HTMLElement>('[role="menu"]')
  if (!menu) {
    throw new Error('Menu did not open')
  }
  return [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
    .filter((item) => item.closest('[role="menu"]') === menu)
    .map((item) => item.textContent?.trim() ?? '')
}

beforeEach(() => {
  mocks.select.mockClear()
  mocks.runSync.mockClear()
  mocks.status.canWrite = true
  mocks.status.view = {
    branch: 'feature',
    markers: '*+',
    detached: false,
    operation: 'unknown',
    rebasing: false,
    sync: {
      action: 'sync',
      ahead: 1,
      behind: 2,
      upstreamName: 'origin/feature',
      counts: '2↓ 1↑',
      blockedReason: null
    }
  }
})

afterEach(() => {
  cleanup()
})

describe('repository row inline actions and context menu', () => {
  it('shows branch markers and sync/publish/force-push actions inline for an unselected row', async () => {
    render(<RenderRow />)

    const branch = screen.getByTestId('scm-repo-branch')
    expect(branch.textContent).toBe('feature*+')
    expect(branch.getAttribute('aria-label')).toBe('Switch branch: feature')

    const sync = screen.getByTestId('scm-repo-sync')
    expect(sync.getAttribute('data-action')).toBe('sync')
    expect(sync.getAttribute('aria-label')).toBe('Synchronize Changes 2↓ 1↑')
    expect(sync.textContent).toContain('2↓ 1↑')
    fireEvent.click(sync)
    expect(mocks.runSync).toHaveBeenCalledOnce()
    expect(mocks.select).not.toHaveBeenCalled()

    fireEvent.click(branch)
    expect(await screen.findByTestId('workspace-branch-picker')).toBeTruthy()
    expect(screen.getByTestId('workspace-branch-picker').getAttribute('data-repo-id')).toBe(
      'repo-a'
    )
    expect(screen.getByTestId('workspace-branch-picker').getAttribute('data-worktree-id')).toBe(
      'wt-app'
    )
    expect(screen.getByTestId('workspace-branch-picker').getAttribute('data-target-kind')).toBe(
      'local'
    )
    expect(screen.getByTestId('folder-repo-row').getAttribute('aria-selected')).toBe('false')
    expect(mocks.select).not.toHaveBeenCalled()

    cleanup()
    mocks.status.view = {
      branch: 'feature',
      markers: '*+',
      detached: false,
      operation: 'unknown',
      rebasing: false,
      sync: {
        action: 'publish',
        ahead: 0,
        behind: 0,
        upstreamName: undefined,
        counts: '',
        blockedReason: null
      }
    }
    render(<RenderRow />)
    const publish = screen.getByTestId('scm-repo-publish')
    expect(publish.getAttribute('data-action')).toBe('publish')
    expect(publish.getAttribute('aria-label')).toBe('Publish Branch')
    expect(screen.queryByTestId('scm-repo-sync')).toBeNull()

    cleanup()
    mocks.status.view = {
      branch: 'feature',
      markers: '',
      detached: false,
      operation: 'unknown',
      rebasing: false,
      sync: {
        action: 'force_push',
        ahead: 3,
        behind: 0,
        upstreamName: 'origin/feature',
        counts: '0↓ 3↑',
        blockedReason: null
      }
    }
    render(<RenderRow />)
    const forcePush = screen.getByTestId('scm-repo-sync')
    expect(forcePush.getAttribute('data-action')).toBe('force_push')
    expect(forcePush.getAttribute('aria-label')).toBe('Force Push 0↓ 3↑')
    expect(forcePush.textContent).toContain('0↓ 3↑')
    fireEvent.click(forcePush)
    expect(mocks.runSync).toHaveBeenCalledTimes(2)
  })

  it('opens the same actions from right-click and from the More button, and Escape returns focus', async () => {
    render(<RenderRow />)
    fireEvent.contextMenu(screen.getByTestId('folder-repo-row'))
    await waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull())
    const contextLabels = topLevelMenuLabels()
    expect(contextLabels.length).toBeGreaterThan(5)
    expect(contextLabels).toEqual(
      expect.arrayContaining([
        'Pull',
        'Push',
        'Fetch',
        'Commit',
        'Branch',
        'Remote',
        'Stash',
        'Tags',
        'Worktrees',
        'Copy Path',
        'Exclude Repository'
      ])
    )

    cleanup()
    render(<RenderRow />)
    const more = screen.getByTestId('folder-repo-actions')
    fireEvent.pointerDown(more, { button: 0, pointerType: 'mouse' })
    fireEvent.click(more)
    await waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull())
    const moreLabels = topLevelMenuLabels()
    expect(moreLabels).toEqual(contextLabels)

    fireEvent.keyDown(document.querySelector<HTMLElement>('[role="menu"]') ?? document.body, {
      key: 'Escape'
    })
    await waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(more))

    fireEvent.keyDown(more, { key: 'Enter' })
    await waitFor(() => expect(document.querySelector('[role="menu"]')).not.toBeNull())
    expect(topLevelMenuLabels()).toEqual(contextLabels)
  })
})
