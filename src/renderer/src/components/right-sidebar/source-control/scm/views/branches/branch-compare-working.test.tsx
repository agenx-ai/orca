// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { GitRefWorkingTreeChanges } from '../../../../../../../../shared/git/diff/git-diff-compare-types'
import type { Repo } from '../../../../../../../../shared/repository/repo-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { BranchInlineActions } from './branch-inline-actions'
import type { BranchNodeActions } from './branch-node-menu'
import { ScmInlineActionProvider } from '../scm-inline-action-context'
import { openGitRemoteCommitPage } from '@/lib/source-control/git-remote-commit-open'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'

const mocks = vi.hoisted(() => ({
  getRuntimeGitRefWorkingTreeChanges: vi.fn(),
  getRuntimeGitCommitCompare: vi.fn(),
  getRuntimeGitRemoteCommitUrl: vi.fn(),
  toastError: vi.fn()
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
  },
  useIntlLocale: () => 'en-US'
}))
vi.mock('sonner', () => ({
  toast: { error: mocks.toastError, success: vi.fn(), warning: vi.fn(), info: vi.fn() }
}))
vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('@/runtime/source-control/git/runtime-git-diff-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRuntimeGitRefWorkingTreeChanges: mocks.getRuntimeGitRefWorkingTreeChanges,
  getRuntimeGitCommitCompare: mocks.getRuntimeGitCommitCompare
}))
vi.mock('@/runtime/source-control/git/runtime-git-working-tree-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRuntimeGitRemoteCommitUrl: mocks.getRuntimeGitRemoteCommitUrl
}))
vi.mock('@/runtime/source-control/git/runtime-git-remote-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listRuntimeGitRemotes: vi.fn(async () => [])
}))
vi.mock('@/runtime/workspace-layout/commands/layout-apply-send', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  sendLayoutApply: (
    _state: unknown,
    _worktreeId: string,
    _command: unknown,
    handlers: { asToday: () => void }
  ): boolean => {
    handlers.asToday()
    return true
  }
}))
vi.mock('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab', () => ({
  launchAgentInNewTabWithOutcome: vi.fn()
}))
vi.mock('@/lib/agent-session/launch/shortcuts/agent-tab-shortcuts', () => ({
  resolveDefaultAgentForWorktreeNewTab: vi.fn()
}))
vi.mock('@/lib/agent-session/launch/inventory/agent-detection-target-inventory', () => ({
  getDetectionTargetIdentityForWorktree: vi.fn()
}))
vi.mock('@/lib/browser/workspace/workspace-browser-tab-open', () => ({
  openWorkspaceBrowserTab: vi.fn()
}))

const WORKTREE_ID = 'repo-a::/work/shared'
const REMOTE_URL = 'https://github.com/example/repo/commit/abc'

const REPO: ScmRepo = {
  key: 'local::wt-branch',
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-branch',
  worktreePath: '/work',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'shared',
  pathLabel: 'shared',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

const BRANCH: GitHistoryItemRef = {
  id: 'refs/heads/main',
  name: 'main',
  category: 'branches'
}

function makeBranchActions(): BranchNodeActions {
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
    compareBlockedReason: null
  }
}

const RUNTIME_REPO: Repo = {
  id: 'runtime-repo',
  path: '/remote/work',
  displayName: 'remote',
  badgeColor: '#000',
  addedAt: 1,
  executionHostId: 'runtime:env-1'
}

function setRuntimeStore(): void {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    repos: [RUNTIME_REPO],
    worktreesByRepo: {
      [RUNTIME_REPO.id]: [
        makeWorktree({
          id: WORKTREE_ID,
          repoId: RUNTIME_REPO.id,
          path: '/remote/work',
          hostId: 'runtime:env-1'
        })
      ]
    },
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: 'runtime:env-1',
    runtimeEnvironments: [],
    runtimeEnvironmentCatalogHydrated: true,
    removedRuntimeEnvironmentIds: new Set(),
    detectedWorktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: [],
    sshConnectionStates: new Map(),
    sshStateByEnvironment: new Map()
  })
}

let commitActions: ReturnType<typeof useGitHistoryCommitActions> | null = null

function CommitProbe(): null {
  commitActions = useGitHistoryCommitActions({
    activeWorktreeId: WORKTREE_ID,
    worktreePath: '/remote/work',
    activeRepoTarget: { kind: 'environment', environmentId: 'env-1' },
    resolveSplitTargetGroupId: () => undefined
  })
  return null
}

beforeEach(async () => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  mocks.getRuntimeGitRefWorkingTreeChanges.mockReset()
  mocks.getRuntimeGitCommitCompare.mockReset()
  mocks.getRuntimeGitRemoteCommitUrl.mockReset()
  mocks.toastError.mockReset()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('branch compare-working and remote commit open', () => {
  it('runs Compare Working Tree with Here from the branch row action and opens the combined ref-worktree diff', async () => {
    const changes: GitRefWorkingTreeChanges = {
      commitOid: 'c1',
      entries: [{ path: 'file.txt', status: 'modified' }]
    }
    mocks.getRuntimeGitRefWorkingTreeChanges.mockResolvedValue(changes)
    const actions = makeBranchActions()
    render(
      <TooltipProvider>
        <ScmInlineActionProvider
          repo={REPO}
          refreshRevision={0}
          remotes={{ data: [], error: null, loading: false, loadedAt: 1 }}
        >
          <BranchInlineActions
            branch={BRANCH}
            repo={REPO}
            source={{ kind: 'local', current: true, actions }}
          />
        </ScmInlineActionProvider>
      </TooltipProvider>
    )

    const button = screen.getByTestId('scm-branch-compare-working')
    expect(button.getAttribute('aria-label')).toBe('Compare Working Tree with Here')
    fireEvent.click(button)
    await waitFor(() => expect(mocks.getRuntimeGitRefWorkingTreeChanges).toHaveBeenCalledTimes(1))
    expect(mocks.getRuntimeGitRefWorkingTreeChanges).toHaveBeenCalledWith(
      {
        target: { kind: 'local' },
        worktreeId: REPO.worktreeId,
        worktreePath: REPO.worktreePath,
        connectionId: undefined
      },
      BRANCH.id,
      { wakeWslDistro: true }
    )
    await waitFor(() => {
      const tab = useAppStore
        .getState()
        .openFiles.find((file) => file.diffSource === 'combined-ref-worktree')
      expect(tab).toMatchObject({
        relativePath: 'main ↔ Working Tree',
        worktreeId: REPO.worktreeId,
        refWorktreeCompare: { ref: BRANCH.id, label: 'main', commitOid: 'c1' }
      })
    })
  })

  it('opens a remote commit in the system browser when the paired workspace has no built-in browser, and reports system-open failures', async () => {
    setRuntimeStore()
    const openUrl = vi.fn(async () => {})
    vi.stubGlobal('api', { shell: { openUrl } })

    await openGitRemoteCommitPage(WORKTREE_ID, REMOTE_URL)
    await waitFor(() => expect(openUrl).toHaveBeenCalledWith(REMOTE_URL))

    openUrl.mockRejectedValueOnce(new Error('no desktop browser'))
    await openGitRemoteCommitPage(WORKTREE_ID, REMOTE_URL)
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalled())
    expect(mocks.toastError.mock.calls[0]?.[0]).toMatch(/Unable to open URL\.|无法打开/)
  })

  it('shows the actual failure toast with the innermost reason when opening a remote commit fails', async () => {
    setRuntimeStore()
    mocks.getRuntimeGitRemoteCommitUrl.mockRejectedValueOnce(
      new Error('Unable to open URL.', {
        cause: new Error('Browser tab failed.', {
          cause: new Error('no active worktree route')
        })
      })
    )
    render(<CommitProbe />)
    commitActions!.handleCommitAction('open-remote', {
      id: 'c1',
      parentIds: [],
      subject: 'c1',
      message: 'c1'
    })
    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledTimes(1))
    const message = mocks.toastError.mock.calls[0]?.[0]
    expect(message).toContain('no active worktree route')
    expect(message).not.toContain('Unable to open URL.')
    expect(message).not.toContain('Browser tab failed.')
  })
})
