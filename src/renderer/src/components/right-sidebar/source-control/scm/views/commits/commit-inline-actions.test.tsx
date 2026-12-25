// @vitest-environment happy-dom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { GIT_REF_ACTIONS_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import {
  getWorktreeOperationStore,
  writeWorktreeCommitDraft
} from '../../../panel/worktree-operation-store'

type InlineMock = {
  current: string | null
  head: string | null
  upstream: {
    name: string
    remote?: string
    remoteRef?: string
    ahead: number
    behind: number
    gone?: boolean
  } | null
  remotes: { name: string; fetchUrl: string; pushUrl: string | null }[]
  remotesPending: boolean
  hosted: boolean
  upstreamSettled: boolean
  branchCompareBlocked: string | null
  fastForwardBlocked: string | null
  pushToBlocked: string | null
  compareWorkingBlocked: string | null
  compareHead: ReturnType<typeof vi.fn>
  compareWorktree: ReturnType<typeof vi.fn>
}

type Mocks = {
  translate: (key: string, fallback: string, params?: Record<string, string | number>) => string
  inline: InlineMock
  confirm: ReturnType<typeof vi.fn>
  pushBranch: ReturnType<typeof vi.fn>
  fetchBranch: ReturnType<typeof vi.fn>
  pullBranch: ReturnType<typeof vi.fn>
  writeClipboard: ReturnType<typeof vi.fn>
  toast: {
    success: ReturnType<typeof vi.fn>
    warning: ReturnType<typeof vi.fn>
    error: ReturnType<typeof vi.fn>
    info: ReturnType<typeof vi.fn>
  }
  undoCommit: ReturnType<typeof vi.fn>
  requireHeadMovable: ReturnType<typeof vi.fn>
  capabilities: Record<string, boolean | null>
  getRuntimeGitUpstreamStatus: ReturnType<typeof vi.fn>
}

const mocks = vi.hoisted((): Mocks => {
  const translate = (
    _key: string,
    fallback: string,
    params?: Record<string, string | number>
  ): string => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  }
  return {
    translate,
    inline: {
      current: 'feature',
      head: 'head-oid',
      upstream: null,
      remotes: [{ name: 'origin', fetchUrl: 'https://example.com/repo.git', pushUrl: null }],
      remotesPending: false,
      hosted: false,
      upstreamSettled: true,
      branchCompareBlocked: null,
      fastForwardBlocked: null,
      pushToBlocked: null,
      compareWorkingBlocked: null,
      compareHead: vi.fn(async () => {}),
      compareWorktree: vi.fn(async () => {})
    },
    confirm: vi.fn(async () => true),
    pushBranch: vi.fn(async () => {}),
    fetchBranch: vi.fn(async () => {}),
    pullBranch: vi.fn(async () => {}),
    writeClipboard: vi.fn(async () => {}),
    toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
    undoCommit: vi.fn(async () => {}),
    requireHeadMovable: vi.fn(async () => {}),
    capabilities: {},
    getRuntimeGitUpstreamStatus: vi.fn(async () => ({
      hasUpstream: false,
      ahead: 0,
      behind: 0
    }))
  }
})

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => mocks.translate,
  useIntlLocale: () => 'en-US'
}))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: mocks.translate,
  getIntlLocale: () => 'en-US'
}))
vi.mock('sonner', () => ({ toast: mocks.toast }))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => mocks.confirm
}))
vi.mock('@/store/index', () => {
  const state = {
    remoteOperations: [],
    activeWorktreeId: null,
    gitStatusHeadByWorktree: { 'wt-inline': 'head-oid' },
    gitStatusByWorktree: {},
    gitStatusReadErrorByWorktree: {},
    gitConflictOperationByWorktree: {},
    runtimeEnvironments: [{ id: 'env-old', name: 'Old Host' }],
    worktreesByRepo: {},
    agentStatusByPaneKey: {
      projection: {
        summary: () => ({ hasLiveWorking: false })
      }
    },
    pushBranch: mocks.pushBranch,
    fetchBranch: mocks.fetchBranch,
    pullBranch: mocks.pullBranch
  }
  const useAppStore = Object.assign(
    (selector: (value: typeof state) => unknown) => selector(state),
    { getState: () => state, subscribe: () => () => {} }
  )
  return { useAppStore }
})
vi.mock('../../../folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: (_target: unknown, capability: string) =>
    mocks.capabilities[capability] ?? true
}))
vi.mock('../../repos/scm-repo-head-move-blocker', () => ({
  useScmRepoHeadMoveBlocker: () => null,
  requireScmRepoHeadMovable: mocks.requireHeadMovable
}))
vi.mock('../../repos/scm-repo-status-read', () => ({
  readScmRepoStatus: vi.fn(async () => {})
}))
vi.mock('../../../folder/folder-repo-refs-invalidation', () => ({
  invalidateFolderRepoRefs: () => true
}))
vi.mock('../scm-inline-action-context', () => ({
  useScmInlineActionContext: () => mocks.inline
}))
vi.mock('@/runtime/source-control/git/runtime-git-ref-actions-client', () => ({
  undoRuntimeGitCommit: mocks.undoCommit,
  resetRuntimeGit: vi.fn(async () => {})
}))
vi.mock('@/runtime/source-control/git/runtime-git-sync-client', () => ({
  getRuntimeGitUpstreamStatus: mocks.getRuntimeGitUpstreamStatus
}))
vi.mock('@/runtime/source-control/git/runtime-git-commit-actions-client', () => ({
  cherryPickRuntimeGit: vi.fn(async () => ({ outcome: 'landed' })),
  revertRuntimeGit: vi.fn(async () => ({ outcome: 'landed' })),
  createRuntimeGitBranch: vi.fn(async () => {})
}))
vi.mock('@/runtime/source-control/git/runtime-git-branch-client', () => ({
  listRuntimeGitBranches: vi.fn(async () => ({
    current: 'feature',
    branches: ['feature'],
    upstreams: {}
  }))
}))
vi.mock('@/runtime/source-control/git/runtime-git-remote-client', () => ({
  listRuntimeGitRemotes: vi.fn(async () => []),
  pushRuntimeGitCommit: vi.fn(async () => {})
}))
vi.mock('@/runtime/source-control/git/runtime-git-tag-client', () => ({
  createRuntimeGitTag: vi.fn(async () => {})
}))

import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import { CommitWriteActionsProvider } from './commit-write-actions'
import { CommitInlineActions } from './commit-inline-actions'

const HEAD_ITEM: GitHistoryItem = {
  id: 'head-oid',
  displayId: 'head-oi',
  subject: 'Head subject',
  message: 'Detailed message\n\nBody line',
  parentIds: [],
  timestamp: Date.UTC(2026, 0, 10, 12, 0, 0)
}

const REPO: ScmRepo = {
  key: 'local::wt-inline',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-inline',
  worktreePath: '/repo',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'repo',
  pathLabel: '/repo',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'feature'
}

const OLD_HOST_REPO: ScmRepo = {
  ...REPO,
  key: 'env::env-old::wt-old',
  worktreeId: 'wt-old',
  worktreePath: '/old/repo',
  executionHostId: 'runtime:env-old',
  target: { kind: 'environment', environmentId: 'env-old' },
  hostLabel: 'Old Host'
}

function Harness({ repo = REPO }: { repo?: ScmRepo }): React.JSX.Element {
  const actions = useGitHistoryCommitActions({
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    activeRepoTarget: repo.target,
    ownerConnectionId: null,
    resolveSplitTargetGroupId: () => undefined
  })
  return (
    <TooltipProvider>
      <CommitWriteActionsProvider repo={repo}>
        <CommitInlineActions
          item={HEAD_ITEM}
          repo={repo}
          actions={actions}
          unpushed={false}
          inHeadHistory
        />
      </CommitWriteActionsProvider>
    </TooltipProvider>
  )
}

const operationStore = () =>
  getWorktreeOperationStore(REPO.worktreeId, REPO.executionHostId, undefined)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.inline.current = 'feature'
  mocks.inline.head = 'head-oid'
  mocks.inline.upstream = null
  mocks.inline.remotes = [
    { name: 'origin', fetchUrl: 'https://example.com/repo.git', pushUrl: null }
  ]
  mocks.inline.remotesPending = false
  mocks.inline.hosted = false
  mocks.inline.upstreamSettled = true
  mocks.inline.branchCompareBlocked = null
  mocks.inline.fastForwardBlocked = null
  mocks.inline.pushToBlocked = null
  mocks.inline.compareWorkingBlocked = null
  mocks.inline.compareHead.mockClear()
  mocks.inline.compareWorktree.mockClear()
  mocks.capabilities = {}
  mocks.getRuntimeGitUpstreamStatus.mockResolvedValue({
    hasUpstream: false,
    ahead: 0,
    behind: 0
  })
  vi.stubGlobal('api', { ui: { writeClipboardText: mocks.writeClipboard } })
  writeWorktreeCommitDraft(operationStore(), 'old draft')
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('commit inline actions', () => {
  it('undoes HEAD through the write provider and refills the commit draft from the undone commit message', async () => {
    render(<Harness />)
    const undo = screen.getByTestId('scm-commit-undo')
    expect(undo.getAttribute('aria-label')).toBe('Undo Commit')
    expect(undo.hasAttribute('disabled')).toBe(false)
    fireEvent.click(undo)

    await waitFor(() => expect(mocks.undoCommit).toHaveBeenCalledOnce())
    expect(mocks.undoCommit).toHaveBeenCalledWith(
      {
        target: { kind: 'local' },
        worktreeId: 'wt-inline',
        worktreePath: '/repo',
        connectionId: undefined
      },
      'head-oid'
    )
    await waitFor(() =>
      expect(operationStore().getState().draft).toBe('Detailed message\n\nBody line')
    )
    expect(mocks.toast.success).toHaveBeenCalledWith('Commit head-oi undone.')
    expect(mocks.toast.error).not.toHaveBeenCalled()
  })

  it('pushes the current branch from the inline push action through the repository store action', async () => {
    mocks.inline.upstream = {
      name: 'origin/feature',
      remote: 'origin',
      remoteRef: 'refs/heads/feature',
      ahead: 1,
      behind: 0
    }
    render(<Harness />)
    fireEvent.click(screen.getByTestId('scm-commit-push'))
    await waitFor(() =>
      expect(mocks.pushBranch).toHaveBeenCalledWith(
        'wt-inline',
        '/repo',
        false,
        undefined,
        undefined,
        { runtimeTarget: { kind: 'local' } }
      )
    )
    expect(mocks.pushBranch).toHaveBeenCalledOnce()
    expect(mocks.undoCommit).not.toHaveBeenCalled()
  })

  it('compares HEAD from the inline compare action and copies the commit hash to the clipboard', async () => {
    render(<Harness />)
    fireEvent.click(screen.getByTestId('scm-commit-compare-head'))
    expect(mocks.inline.compareHead).toHaveBeenCalledWith('head-oid', true)
    expect(mocks.inline.compareHead).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByTestId('scm-commit-copy-sha'))
    await waitFor(() => expect(mocks.writeClipboard).toHaveBeenCalledWith('head-oid'))
    expect(mocks.toast.success).toHaveBeenCalledWith('Commit hash copied')
    expect(mocks.inline.compareWorktree).not.toHaveBeenCalled()
  })

  it('disables inline actions with the upgrade and branch-compare reasons in the button label', () => {
    mocks.capabilities[GIT_REF_ACTIONS_RUNTIME_CAPABILITY] = false
    render(<Harness repo={OLD_HOST_REPO} />)
    const undo = screen.getByTestId('scm-commit-undo')
    expect(undo.hasAttribute('disabled')).toBe(true)
    expect(undo.getAttribute('aria-label')).toBe(
      'Undo Commit. Update Orca on Old Host to use this action.'
    )
    fireEvent.click(undo)
    expect(mocks.undoCommit).not.toHaveBeenCalled()

    cleanup()
    mocks.capabilities = {}
    mocks.inline.branchCompareBlocked = 'Update Orca on Old Host to compare branches.'
    render(<Harness />)
    const compare = screen.getByTestId('scm-commit-compare-head')
    expect(compare.hasAttribute('disabled')).toBe(true)
    expect(compare.getAttribute('aria-label')).toBe(
      'Compare with/from HEAD. Update Orca on Old Host to compare branches.'
    )
    fireEvent.click(compare)
    expect(mocks.inline.compareHead).not.toHaveBeenCalled()
  })
})
