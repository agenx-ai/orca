// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type {
  GitHistoryItem,
  GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import type { GitStashEntry } from '../../../../../../../../shared/git/stash/git-stash'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { formatUiRelativeTime } from '@/i18n/relative-time-format'
import { ScmCommitList } from './scm-commit-list'
import { StashNode } from '../stashes/stash-node'
import { ScmViewRowSelection } from '../scm-view-row-selection'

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
vi.mock('@/components/comment-markdown/CommentMarkdown', () => ({
  default: () => null
}))
vi.mock('../scm-inline-action-context', () => ({
  useScmInlineActionContext: () => ({
    current: 'main',
    head: 'head',
    upstream: null,
    remotes: [],
    remotesPending: false,
    hosted: false,
    compareWorkingBlocked: null,
    branchCompareBlocked: null,
    pushToBlocked: null,
    compareHead: vi.fn(),
    compareWorktree: vi.fn()
  })
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => false
}))
vi.mock('../../../folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))
vi.mock('./commit-inline-actions', () => ({
  CommitInlineActions: () => null
}))
vi.mock('./commit-node-menu', () => ({
  CommitNodeMenu: () => null
}))
vi.mock('../stashes/stash-node-menu', () => ({
  StashNodeMenu: () => null
}))

const DAY = 86_400_000
const LOADED_AT = Date.UTC(2026, 5, 15, 12, 0, 0)

const REPO: ScmRepo = {
  key: 'local::wt-details',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-details',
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

function commit(id: string, author: string, authorEmail: string, daysAgo: number): GitHistoryItem {
  return {
    id,
    parentIds: [],
    subject: `Subject ${id}`,
    message: `Message ${id}`,
    author,
    authorEmail,
    timestamp: LOADED_AT - daysAgo * DAY
  }
}

const COMMIT_ACTIONS = {
  loadCommitFiles: vi.fn(async () => []),
  openHistoryCommitDiff: vi.fn(async () => {}),
  openCommitFile: vi.fn(),
  handleCommitAction: vi.fn()
}

function filesState(expandedIds: readonly string[]) {
  return {
    expanded: new Set(expandedIds),
    filesByCommit: Object.fromEntries(
      expandedIds.map((id) => [id, { status: 'ready' as const, entries: [] }])
    ),
    loadCommitFiles: vi.fn(),
    handleToggleExpand: vi.fn()
  }
}

afterEach(() => {
  cleanup()
})

describe('commit row author, time and date markers', () => {
  it('shows the full author and relative time, You for the current user, unpushed icon and three date markers at boundaries', () => {
    const items = [
      commit('commit-0', 'Ada Lovelace', 'ada@example.com', 2 / 24),
      commit('commit-1', 'Grace Hopper', 'grace@example.com', 3),
      commit('commit-2', 'Linus Torvalds', 'linus@example.com', 9),
      commit('commit-3', 'Margaret Hamilton', 'margaret@example.com', 23),
      commit('commit-4', 'Alan Turing', 'alan@example.com', 27),
      commit('commit-5', 'Barbara Liskov', 'barbara@example.com', 75),
      commit('commit-6', 'Ken Thompson', 'ken@example.com', 79)
    ]
    const result: GitHistoryResult = {
      items,
      currentUser: { name: 'Ada Lovelace', email: 'ada@example.com' },
      currentRef: { id: 'refs/heads/main', name: 'main', revision: 'head', category: 'branches' },
      limit: 50,
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      hasMore: false
    }
    const files = filesState(['commit-0', 'commit-1'])
    const { container } = render(
      <TooltipProvider>
        <ScmViewRowSelection>
          <ScmCommitList
            result={result}
            files={files}
            listId="main"
            depth={0}
            repo={REPO}
            actions={COMMIT_ACTIONS}
            loadedAt={LOADED_AT}
            unpushed={new Set(['commit-0'])}
            inHeadHistory
          />
        </ScmViewRowSelection>
      </TooltipProvider>
    )

    expect(screen.getAllByText('You, 2 hours ago')).toHaveLength(1)
    expect(screen.getAllByText('Grace Hopper, 3 days ago')).toHaveLength(1)
    expect(screen.getAllByText('Linus Torvalds, 9 days ago')).toHaveLength(1)
    expect(screen.getAllByText('Alan Turing, 27 days ago')).toHaveLength(1)
    expect(screen.getAllByText('Ken Thompson, 3 months ago')).toHaveLength(1)
    expect(screen.getAllByText('No file changes in this commit')).toHaveLength(2)

    const firstRow = screen.getAllByTestId('scm-commit-row')[0]
    expect(firstRow.getAttribute('data-commit')).toBe('commit-0')
    expect(firstRow.getAttribute('data-unpushed')).toBe('true')
    expect(screen.getAllByTestId('scm-commit-unpushed')).toHaveLength(1)
    expect(screen.getByLabelText('Not yet pushed')).toBeTruthy()

    const markers = [
      ...container.querySelectorAll<HTMLElement>('[data-testid="scm-commit-date-marker"]')
    ]
    expect(markers.map((marker) => marker.textContent)).toEqual([
      'Over a week ago',
      'Over a month ago',
      'Over 3 months ago'
    ])
    const sequence = [
      ...container.querySelectorAll<HTMLElement>(
        '[data-testid="scm-commit-row"], [data-testid="scm-commit-date-marker"]'
      )
    ].map((element) =>
      element.getAttribute('data-testid') === 'scm-commit-date-marker'
        ? `marker:${element.textContent}`
        : `row:${element.getAttribute('data-commit')}`
    )
    expect(sequence).toEqual([
      'row:commit-0',
      'row:commit-1',
      'marker:Over a week ago',
      'row:commit-2',
      'row:commit-3',
      'marker:Over a month ago',
      'row:commit-4',
      'row:commit-5',
      'marker:Over 3 months ago',
      'row:commit-6'
    ])

    // The expanded commit files show only files, not a second copy of the commit's author/time.
    expect(screen.queryByText('Ada Lovelace, 2 hours ago')).toBeNull()
    expect(screen.getAllByText('Grace Hopper, 3 days ago')).toHaveLength(1)
  })

  it('does not repeat the stash age inside its expanded files', () => {
    const entry: GitStashEntry = {
      index: 0,
      selector: 'stash@{0}',
      commit: 'stash-commit',
      message: 'Saved work',
      branch: 'feature',
      date: new Date(LOADED_AT - 2 * 3_600_000).toISOString()
    }
    const item: GitHistoryItem = {
      id: entry.commit,
      parentIds: [],
      subject: 'Saved work',
      message: 'Saved work',
      timestamp: LOADED_AT - 2 * 3_600_000
    }
    const actions = {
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
    const { container } = render(
      <TooltipProvider>
        <ScmViewRowSelection>
          <StashNode
            repo={REPO}
            entry={entry}
            item={item}
            depth={0}
            expanded
            files={{ status: 'ready', entries: [] }}
            loadedAt={LOADED_AT}
            actions={actions}
            commitActions={COMMIT_ACTIONS}
            onToggle={() => {}}
            onOpenFile={() => {}}
            revisionOf={() => ({ oid: entry.commit, label: entry.selector })}
          />
        </ScmViewRowSelection>
      </TooltipProvider>
    )
    expect(screen.getByText('on feature • 2 hours ago')).toBeTruthy()
    expect(screen.getAllByText(/2 hours ago/)).toHaveLength(1)
    expect(container.querySelectorAll('[data-testid="scm-stash-row"]')).toHaveLength(1)
    expect(screen.getByText('No file changes in this commit')).toBeTruthy()
    expect(container.textContent?.match(/2 hours ago/g)).toHaveLength(1)
  })

  it('rounds relative times at the minute, hour, day, month and year critical points', () => {
    const HOUR = 3_600_000
    const MIN = 60_000
    expect(formatUiRelativeTime(-(59 * MIN), 'en-US')).toBe('59 minutes ago')
    expect(formatUiRelativeTime(-(60 * MIN), 'en-US')).toBe('1 hour ago')
    expect(formatUiRelativeTime(-(23 * HOUR), 'en-US')).toBe('23 hours ago')
    expect(formatUiRelativeTime(-(24 * HOUR), 'en-US')).toBe('yesterday')
    expect(formatUiRelativeTime(-(29 * DAY), 'en-US')).toBe('29 days ago')
    expect(formatUiRelativeTime(-(30 * DAY), 'en-US')).toBe('last month')
    expect(formatUiRelativeTime(-(330 * DAY), 'en-US')).toBe('11 months ago')
    expect(formatUiRelativeTime(-(360 * DAY), 'en-US')).toBe('last year')
    expect(formatUiRelativeTime(-(2 * HOUR), 'en-US')).toBe('2 hours ago')
    expect(formatUiRelativeTime(2 * HOUR, 'en-US')).toBe('in 2 hours')
  })
})
