// @vitest-environment happy-dom
import React from 'react'

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type {
  GitHistoryItem,
  GitHistoryItemRef,
  GitHistoryResult
} from '../../../../../../../shared/git/history/git-history-types'
import type { GitStashEntry } from '../../../../../../../shared/git/stash/git-stash'
import type { GitTagEntry } from '../../../../../../../shared/git/tags/git-tag'
import type { CommitNodeActions } from './commits/commit-node-menu'
import type { ScmRepo } from '../repos/scm-repo-types'
import type { StashActions } from './stashes/use-stash-actions'
import type { TagActions } from './tags/use-tag-actions'

const FIXED_NOW = Date.UTC(2026, 11, 16, 12, 0, 0)
const OLD_TIMESTAMP = FIXED_NOW - 29.6 * 86_400_000

const historyMocks = vi.hoisted(() => {
  const state: { historyResult: GitHistoryResult | null; loadedAt: number } = {
    historyResult: null,
    loadedAt: 0
  }
  return state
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
vi.mock('@/lib/window-activity/use-now', () => ({
  useNow: () => FIXED_NOW
}))
vi.mock('./commits/use-commits-history', () => ({
  useCommitsHistory: () => ({
    result: historyMocks.historyResult,
    error: null,
    loading: false,
    loadingMore: false,
    loadedAt: historyMocks.loadedAt,
    loadMore: vi.fn()
  })
}))
vi.mock('./commits/commits-compare-node', () => ({
  CommitsCompareNode: () => null
}))
vi.mock('./commits/commits-incoming-node', () => ({
  CommitsIncomingNode: () => null
}))
vi.mock('./commits/scm-commit-list', () => ({
  ScmCommitList: () => <div data-testid="mock-commit-list" />
}))
vi.mock('@/components/right-sidebar/source-control/sync/use-git-history-commit-actions', () => ({
  useGitHistoryCommitActions: () => ({
    loadCommitFiles: vi.fn(async () => []),
    openHistoryCommitDiff: vi.fn(),
    openCommitFile: vi.fn(),
    handleCommitAction: vi.fn()
  })
}))
vi.mock('@/components/right-sidebar/source-control/sync/use-git-history-commit-files', () => ({
  useGitHistoryCommitFiles: () => ({
    loadCommitFiles: vi.fn(),
    expanded: new Set<string>(),
    filesByCommit: {},
    handleToggleExpand: vi.fn()
  })
}))
vi.mock('./commits/use-scm-unpushed-commits', () => ({
  useScmUnpushedCommits: () => new Set<string>()
}))
vi.mock('./use-scm-view-row-opening', () => ({
  useScmViewRowOpening: () => ({ resolveSplitTargetGroupId: () => undefined })
}))
const REMOTE_BRANCH: GitHistoryItemRef = {
  id: 'refs/remotes/origin/main',
  name: 'origin/main',
  category: 'remote branches'
}

vi.mock('./use-scm-view-branches', () => ({
  useScmViewBranches: () => ({
    context: null,
    state: {
      status: 'ready',
      data: { local: [], remote: [REMOTE_BRANCH], currentId: null, upstreamName: null }
    },
    data: { local: [], remote: [REMOTE_BRANCH], currentId: null, upstreamName: null },
    expanded: new Set<string>(),
    commits: {},
    loadCommits: vi.fn(),
    loadMore: vi.fn(),
    refresh: vi.fn(),
    checkout: vi.fn(),
    checkoutBranchId: null,
    compare: vi.fn(),
    compareRefs: vi.fn(),
    comparingBranchId: null,
    comparingRefs: false,
    toggleBranch: vi.fn(),
    toggleExpanded: vi.fn()
  })
}))
vi.mock('./remotes/use-remote-branch-times', () => ({
  useRemoteBranchTimes: () => new Map([['refs/remotes/origin/main', OLD_TIMESTAMP]])
}))
vi.mock('./scm-inline-action-context', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useScmInlineRemotes: () => ({
    data: [{ name: 'origin', fetchUrl: 'https://example.com/repo.git', pushUrl: null }],
    error: null,
    loading: false,
    loadedAt: 1
  }),
  useScmInlineActionContext: () => ({
    current: 'main',
    head: 'head-oid',
    upstream: null,
    remotes: [],
    remotesPending: false,
    hosted: false,
    compareWorkingBlocked: null,
    branchCompareBlocked: null,
    pushToBlocked: null,
    compareHead: async () => {},
    compareWorktree: async () => {}
  })
}))
vi.mock('./remotes/remote-node-menu', () => ({
  RemoteNodeMenu: () => null,
  RemoteBranchNodeMenu: () => null
}))
vi.mock('./branches/branch-inline-actions', () => ({
  BranchInlineActions: () => null
}))
vi.mock('./stashes/stash-node-menu', () => ({
  StashNodeMenu: () => null
}))
vi.mock('./tags/tag-node-menu', () => ({
  TagNodeMenu: () => null
}))
vi.mock('./commits/commit-node-menu', () => ({
  CommitNodeMenu: () => null
}))
vi.mock('./commits/commit-inline-actions', () => ({
  CommitInlineActions: () => null
}))
vi.mock('@/components/comment-markdown/CommentMarkdown', () => ({
  default: () => null
}))
vi.mock('./use-scm-view-write', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useScmViewWrite: () => ({
    busy: false,
    blocked: null,
    run: vi.fn(),
    blockedReason: null
  })
}))
vi.mock('./scm-view-confirm-dialog', () => ({
  useScmViewConfirm: () => ({
    dialog: () => null,
    confirm: async () => true,
    choose: async () => null
  })
}))
vi.mock('@/components/right-sidebar/source-control/folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('../../../folder/folder-remote-create-form', () => ({
  FolderRemoteCreateForm: () => null
}))
vi.mock('../../../folder/folder-remote-remove-dialog', () => ({
  FolderRemoteRemoveDialog: () => null
}))

import { CommitsView } from './commits/commits-view'
import { CommitNode } from './commits/commit-node'
import { RemotesView } from './remotes/remotes-view'
import { StashNode } from './stashes/stash-node'
import { stashHistoryItem } from './stashes/stash-rows'
import { TagNode } from './tags/tag-node'
import { ScmViewDescriptionProvider } from './scm-view-description'
import { ScmViewRowSelection } from './scm-view-row-selection'

const REPO: ScmRepo = {
  key: 'local::wt-time',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-time',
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

const COMMIT: GitHistoryItem = {
  id: 'c1',
  parentIds: [],
  subject: 'Aged commit',
  message: 'Aged commit',
  author: 'Ada Lovelace',
  authorEmail: 'ada@example.com',
  timestamp: OLD_TIMESTAMP
}

const COMMIT_ACTIONS: CommitNodeActions = {
  loadCommitFiles: async () => [],
  openHistoryCommitDiff: async () => {},
  openCommitFile: () => {},
  handleCommitAction: () => {}
}

const STASH_ENTRY: GitStashEntry = {
  index: 0,
  selector: 'stash@{0}',
  commit: 'stash-commit',
  untrackedCommit: null,
  message: 'On main: saved work',
  branch: 'main',
  date: new Date(OLD_TIMESTAMP).toISOString()
}

const TAG: GitTagEntry = {
  name: 'v1.0.0',
  commit: '1234567890abcdef',
  target: '1234567890abcdef',
  message: 'Release 1',
  date: new Date(OLD_TIMESTAMP).toISOString()
}

function makeStashActions(): StashActions {
  return {
    busy: false,
    blocked: null,
    dialog: null,
    apply: vi.fn(),
    pendingDrop: null,
    requestDrop: vi.fn(),
    cancelDrop: vi.fn(),
    drop: vi.fn(),
    create: vi.fn(async () => true),
    createStaged: vi.fn(async () => true),
    dropAll: vi.fn()
  }
}

function makeTagActions(): TagActions {
  return {
    busy: false,
    blocked: null,
    switchBlocked: () => null,
    switchTo: vi.fn(),
    push: vi.fn(),
    pushDialog: null,
    pendingDelete: null,
    requestDelete: vi.fn(),
    cancelDelete: vi.fn(),
    remove: vi.fn(),
    removeRemote: vi.fn(),
    create: vi.fn(async () => true)
  }
}

beforeEach(() => {
  historyMocks.loadedAt = FIXED_NOW
  historyMocks.historyResult = {
    items: [COMMIT],
    currentRef: { id: 'refs/heads/main', name: 'main', category: 'branches' },
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50
  }
})

afterEach(() => {
  cleanup()
})

describe('relative times round days before months', () => {
  it('shows last month on the Commits title and row at a fixed clock', () => {
    const descriptionCalls: (string | null)[] = []
    function DescriptionHost(): React.JSX.Element {
      return (
        <ScmViewDescriptionProvider value={(description) => descriptionCalls.push(description)}>
          <CommitsView repo={REPO} refreshRevision={0} depth={0} />
        </ScmViewDescriptionProvider>
      )
    }
    render(<DescriptionHost />)
    expect(document.querySelector('[data-testid="mock-commit-list"]')).not.toBeNull()
    expect(descriptionCalls.at(-1)).toBe('main • last month')

    render(
      <TooltipProvider>
        <ScmViewRowSelection>
          <CommitNode
            item={COMMIT}
            loadCommitFiles={() => {}}
            listId="main"
            depth={0}
            firstGraphRow
            unpushed={false}
            menuUnpushed={false}
            expanded={false}
            files={undefined}
            loadedAt={FIXED_NOW}
            repo={REPO}
            actions={COMMIT_ACTIONS}
            onToggle={() => {}}
          />
        </ScmViewRowSelection>
      </TooltipProvider>
    )
    expect(screen.getByTestId('scm-commit-row').textContent).toContain('Ada Lovelace, last month')
  })

  it('shows last month on a Remotes branch row at a fixed clock', () => {
    render(
      <TooltipProvider>
        <RemotesView repo={REPO} refreshRevision={0} depth={0} />
      </TooltipProvider>
    )
    const remoteRow = screen.getByTestId('folder-remote-row')
    const mainButton = remoteRow.querySelector('button')
    if (!mainButton) {
      throw new Error('Missing remote row button')
    }
    fireEvent.click(mainButton)
    const branchRow = screen.getByTestId('scm-remote-branch-row')
    expect(branchRow.textContent).toContain('last month')
  })

  it('shows last month on Stashes and Tags rows at a fixed clock', () => {
    const item = stashHistoryItem(STASH_ENTRY)
    render(
      <TooltipProvider>
        <ScmViewRowSelection>
          <StashNode
            repo={REPO}
            entry={STASH_ENTRY}
            item={item}
            depth={0}
            expanded={false}
            files={undefined}
            loadedAt={FIXED_NOW}
            actions={makeStashActions()}
            commitActions={COMMIT_ACTIONS}
            onToggle={() => {}}
            onOpenFile={() => {}}
            revisionOf={() => ({ oid: STASH_ENTRY.commit, label: STASH_ENTRY.selector })}
          />
          <TagNode
            tag={TAG}
            repo={REPO}
            depth={0}
            expanded={false}
            loadedAt={FIXED_NOW}
            refreshRevision={0}
            actions={makeTagActions()}
            commitActions={COMMIT_ACTIONS}
            onToggle={() => {}}
          />
        </ScmViewRowSelection>
      </TooltipProvider>
    )
    expect(screen.getByTestId('scm-stash-row').textContent).toContain('on main • last month')
    expect(screen.getByTestId('scm-tag-row').textContent).toContain('1234567 • last month')
  })
})
