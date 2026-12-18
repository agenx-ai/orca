// @vitest-environment happy-dom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { GitHistoryResult } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { CommitNodeActions } from './commit-node-menu'

const FIXED_NOW = Date.UTC(2026, 5, 15, 12, 0, 0)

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
  upstreamSettled: boolean
  remotes: { name: string; fetchUrl: string; pushUrl: string | null }[]
  remotesPending: boolean
  hosted: boolean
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
  capabilities: Record<string, boolean | null>
  getRuntimeGitHistory: ReturnType<typeof vi.fn>
  filesState: {
    expanded: Set<string>
    filesByCommit: Record<string, never>
    loadCommitFiles: ReturnType<typeof vi.fn>
    handleToggleExpand: ReturnType<typeof vi.fn>
  }
  unpushed: Set<string>
  historyRange: GitHistoryResult | null
  loadCommitFiles: ReturnType<typeof vi.fn<CommitNodeActions['loadCommitFiles']>>
  openHistoryCommitDiff: ReturnType<typeof vi.fn<CommitNodeActions['openHistoryCommitDiff']>>
  openCommitFile: ReturnType<typeof vi.fn<CommitNodeActions['openCommitFile']>>
  handleCommitAction: ReturnType<typeof vi.fn<CommitNodeActions['handleCommitAction']>>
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
      current: 'main',
      head: 'head-oid',
      upstream: {
        name: 'origin/main',
        remote: 'origin',
        remoteRef: 'refs/heads/main',
        ahead: 0,
        behind: 2
      },
      upstreamSettled: true,
      remotes: [{ name: 'origin', fetchUrl: 'https://example.com/repo.git', pushUrl: null }],
      remotesPending: false,
      hosted: false,
      branchCompareBlocked: null,
      fastForwardBlocked: null,
      pushToBlocked: null,
      compareWorkingBlocked: null,
      compareHead: vi.fn(async () => {}),
      compareWorktree: vi.fn(async () => {})
    },
    capabilities: {},
    getRuntimeGitHistory: vi.fn(async () => mocks.historyRange),
    filesState: {
      expanded: new Set<string>(),
      filesByCommit: {},
      loadCommitFiles: vi.fn(),
      handleToggleExpand: vi.fn()
    },
    unpushed: new Set<string>(),
    historyRange: null,
    loadCommitFiles: vi.fn<CommitNodeActions['loadCommitFiles']>(async () => []),
    openHistoryCommitDiff: vi.fn<CommitNodeActions['openHistoryCommitDiff']>(async () => {}),
    openCommitFile: vi.fn<CommitNodeActions['openCommitFile']>(),
    handleCommitAction: vi.fn<CommitNodeActions['handleCommitAction']>()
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
vi.mock('@/lib/window-activity/use-now', () => ({
  useNow: () => FIXED_NOW
}))
vi.mock('@/store/index', () => {
  const state = {
    runtimeEnvironments: [{ id: 'env-old', name: 'Old Host' }],
    gitStatusHeadByWorktree: {},
    gitStatusBranchByWorktree: {},
    remoteStatusesByWorktree: {},
    folderRepoRefsRevisionByWorktree: {}
  }
  const useAppStore = Object.assign(
    (selector: (value: typeof state) => unknown) => selector(state),
    { getState: () => state, subscribe: () => () => {} }
  )
  return { useAppStore }
})
vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: (_target: unknown, capability: string) =>
    mocks.capabilities[capability] ?? true
}))
vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitHistory: mocks.getRuntimeGitHistory
}))
vi.mock('../scm-inline-action-context', () => ({
  useScmInlineActionContext: () => mocks.inline
}))
vi.mock('@/components/right-sidebar/source-control/sync/use-git-history-commit-files', () => ({
  useGitHistoryCommitFiles: () => mocks.filesState
}))
vi.mock('./use-scm-unpushed-commits', () => ({
  useScmUnpushedCommits: () => mocks.unpushed
}))
vi.mock('../use-scm-view-row-opening', () => ({
  useScmViewRowOpening: () => ({ resolveSplitTargetGroupId: () => undefined })
}))
vi.mock('./commit-node-menu', () => ({
  CommitNodeMenu: () => null
}))
vi.mock('./commit-inline-actions', () => ({
  CommitInlineActions: () => null
}))
vi.mock('@/components/comment-markdown/CommentMarkdown', () => ({
  default: () => null
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => false
}))

import { CommitsIncomingNode } from './commits-incoming-node'

const REPO: ScmRepo = {
  key: 'local::wt-incoming',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-incoming',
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
  initialBranch: 'main'
}

const OLD_HOST_REPO: ScmRepo = {
  ...REPO,
  key: 'env::env-old::wt-old-incoming',
  worktreeId: 'wt-old-incoming',
  worktreePath: '/old/repo',
  executionHostId: 'runtime:env-old',
  target: { kind: 'environment', environmentId: 'env-old' },
  hostLabel: 'Old Host'
}

const RANGE: GitHistoryResult = {
  items: [
    {
      id: 'incoming-1',
      parentIds: [],
      subject: 'Incoming one',
      message: 'Incoming one',
      author: 'Ada Lovelace',
      authorEmail: 'ada@example.com',
      timestamp: FIXED_NOW - 3_600_000
    },
    {
      id: 'incoming-2',
      parentIds: [],
      subject: 'Incoming two',
      message: 'Incoming two',
      author: 'Grace Hopper',
      authorEmail: 'grace@example.com',
      timestamp: FIXED_NOW - 7_200_000
    }
  ],
  limit: 50,
  hasIncomingChanges: true,
  hasOutgoingChanges: false,
  hasMore: false
}

const HISTORY: GitHistoryResult = {
  items: [
    {
      id: 'head-oid',
      parentIds: [],
      subject: 'Head commit',
      message: 'Head commit',
      author: 'Ada Lovelace',
      authorEmail: 'ada@example.com',
      timestamp: FIXED_NOW
    }
  ],
  currentRef: { id: 'refs/heads/main', name: 'main', revision: 'head-oid', category: 'branches' },
  remoteRef: {
    id: 'refs/remotes/origin/main',
    name: 'origin/main',
    revision: 'upstream-oid',
    category: 'remote branches'
  },
  limit: 50,
  hasIncomingChanges: true,
  hasOutgoingChanges: false,
  hasMore: false
}

const HISTORY_BEFORE_ADVANCE: GitHistoryResult = {
  ...HISTORY,
  remoteRef: {
    id: 'refs/remotes/origin/main',
    name: 'origin/main',
    revision: 'head-oid',
    category: 'remote branches'
  }
}

function Harness({
  repo = REPO,
  result = HISTORY
}: {
  repo?: ScmRepo
  result?: GitHistoryResult
}): React.JSX.Element {
  return (
    <TooltipProvider>
      <CommitsIncomingNode
        repo={repo}
        result={result}
        historySettled
        depth={0}
        refreshRevision={0}
        actions={{
          loadCommitFiles: mocks.loadCommitFiles,
          openHistoryCommitDiff: mocks.openHistoryCommitDiff,
          openCommitFile: mocks.openCommitFile,
          handleCommitAction: mocks.handleCommitAction
        }}
      />
    </TooltipProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.capabilities = {}
  mocks.inline.current = 'main'
  mocks.inline.head = 'head-oid'
  mocks.inline.upstream = {
    name: 'origin/main',
    remote: 'origin',
    remoteRef: 'refs/heads/main',
    ahead: 0,
    behind: 2
  }
  mocks.inline.upstreamSettled = true
  mocks.historyRange = RANGE
  mocks.getRuntimeGitHistory.mockImplementation(async () => mocks.historyRange)
})

afterEach(() => {
  cleanup()
})

describe('Commits incoming node', () => {
  it('shows the incoming count after the remote advances and expands by reading the pinned HEAD..upstream range', async () => {
    mocks.inline.upstream = {
      name: 'origin/main',
      remote: 'origin',
      remoteRef: 'refs/heads/main',
      ahead: 0,
      behind: 0
    }
    const { rerender } = render(<Harness result={HISTORY_BEFORE_ADVANCE} />)
    expect(screen.queryByTestId('scm-commits-incoming')).toBeNull()

    mocks.inline.upstream = {
      name: 'origin/main',
      remote: 'origin',
      remoteRef: 'refs/heads/main',
      ahead: 0,
      behind: 2
    }
    rerender(<Harness result={HISTORY} />)
    const row = screen.getByTestId('scm-commits-incoming')
    expect(row.textContent).toContain('Incoming')
    expect(row.textContent).toContain('2 commits to pull from origin')
    expect(screen.queryByTestId('scm-commit-row')).toBeNull()
    expect(mocks.getRuntimeGitHistory).not.toHaveBeenCalled()

    fireEvent.click(within(row).getByRole('button'))
    await waitFor(() => expect(mocks.getRuntimeGitHistory).toHaveBeenCalledOnce())
    expect(mocks.getRuntimeGitHistory).toHaveBeenCalledWith(
      {
        target: { kind: 'local' },
        worktreeId: 'wt-incoming',
        worktreePath: '/repo',
        connectionId: undefined
      },
      expect.objectContaining({
        refs: ['upstream-oid'],
        baseRef: 'head-oid',
        branchOnly: true,
        limit: 50,
        skip: 0
      })
    )
    await waitFor(() => expect(screen.getAllByTestId('scm-commit-row')).toHaveLength(2))
    expect(screen.getByTestId('folder-branch-commits')).toBeTruthy()
    expect(screen.getByText('Incoming one')).toBeTruthy()
    expect(screen.getByText('Incoming two')).toBeTruthy()
  })

  it('shows the count with the host upgrade notice and does not read a range on an old host', () => {
    mocks.capabilities[GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY] = false
    render(<Harness repo={OLD_HOST_REPO} />)
    const row = screen.getByTestId('scm-commits-incoming')
    expect(row.textContent).toContain('2 commits to pull from origin')
    expect(row.textContent).toContain('Update Orca on Old Host to list them')
    const button = within(row).getByRole('button')
    expect(button.getAttribute('aria-expanded')).toBeNull()
    fireEvent.click(button)
    expect(mocks.getRuntimeGitHistory).not.toHaveBeenCalled()
    expect(screen.queryByTestId('folder-branch-commits')).toBeNull()
    expect(screen.queryByTestId('scm-commit-row')).toBeNull()
  })
})
