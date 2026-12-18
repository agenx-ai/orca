// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitHistoryResult } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'

type Mocks = {
  translate: (key: string, fallback: string, params?: Record<string, string | number>) => string
  loadMore: ReturnType<typeof vi.fn>
  loadCommitFiles: ReturnType<typeof vi.fn>
  openHistoryCommitDiff: ReturnType<typeof vi.fn>
  openCommitFile: ReturnType<typeof vi.fn>
  handleCommitAction: ReturnType<typeof vi.fn>
  state: {
    result: GitHistoryResult | null
    error: string | null
    loading: boolean
    loadingMore: boolean
    loadedAt: number
  }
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
    loadMore: vi.fn(),
    loadCommitFiles: vi.fn(async () => []),
    openHistoryCommitDiff: vi.fn(async () => {}),
    openCommitFile: vi.fn(),
    handleCommitAction: vi.fn(),
    state: {
      result: null,
      error: null,
      loading: false,
      loadingMore: false,
      loadedAt: Date.UTC(2026, 5, 15, 12, 0, 0)
    }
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
vi.mock('./use-commits-history', () => ({
  useCommitsHistory: () => ({
    result: mocks.state.result,
    error: mocks.state.error,
    loading: mocks.state.loading,
    loadingMore: mocks.state.loadingMore,
    loadedAt: mocks.state.loadedAt,
    loadMore: mocks.loadMore
  })
}))
vi.mock('./commits-compare-node', async () => {
  const ReactModule = await import('react')
  return {
    CommitsCompareNode: () => ReactModule.createElement('div', { 'data-testid': 'mock-compare' })
  }
})
vi.mock('./commits-incoming-node', async () => {
  const ReactModule = await import('react')
  return {
    CommitsIncomingNode: () => ReactModule.createElement('div', { 'data-testid': 'mock-incoming' })
  }
})
vi.mock('./scm-commit-list', async () => {
  const ReactModule = await import('react')
  return {
    ScmCommitList: () => ReactModule.createElement('div', { 'data-testid': 'mock-commit-list' })
  }
})
vi.mock('@/components/right-sidebar/source-control/sync/use-git-history-commit-actions', () => ({
  useGitHistoryCommitActions: () => ({
    loadCommitFiles: mocks.loadCommitFiles,
    openHistoryCommitDiff: mocks.openHistoryCommitDiff,
    openCommitFile: mocks.openCommitFile,
    handleCommitAction: mocks.handleCommitAction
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
vi.mock('./use-scm-unpushed-commits', () => ({
  useScmUnpushedCommits: () => new Set<string>()
}))
vi.mock('../use-scm-view-row-opening', () => ({
  useScmViewRowOpening: () => ({ resolveSplitTargetGroupId: () => undefined })
}))

import { CommitsView } from './commits-view'
import { ScmViewDescriptionProvider } from '../scm-view-description'

const REPO: ScmRepo = {
  key: 'local::wt-commits',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-commits',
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

const HISTORY: GitHistoryResult = {
  items: [
    {
      id: 'head-commit-oid',
      parentIds: [],
      subject: 'Head commit',
      message: 'Head commit',
      author: 'Ada Lovelace',
      authorEmail: 'ada@example.com',
      timestamp: Date.UTC(2026, 5, 15, 10, 0, 0)
    }
  ],
  currentRef: {
    id: 'refs/heads/main',
    name: 'main',
    revision: 'head-commit-oid',
    category: 'branches'
  },
  remoteRef: {
    id: 'refs/remotes/origin/main',
    name: 'origin/main',
    revision: 'remote-commit-oid',
    category: 'remote branches'
  },
  limit: 50,
  hasIncomingChanges: false,
  hasOutgoingChanges: false,
  hasMore: true
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.state.result = HISTORY
  mocks.state.error = null
  mocks.state.loading = false
  mocks.state.loadingMore = false
  mocks.state.loadedAt = Date.UTC(2026, 5, 15, 12, 0, 0)
})

afterEach(() => {
  cleanup()
  mocks.state.result = null
})

describe('Commits view title and top-level rows', () => {
  it('publishes the branch, upstream and age in the pane title and lays out Compare, Incoming, commits and Load more in order', () => {
    const descriptions: (string | null)[] = []
    render(
      <ScmViewDescriptionProvider value={(description) => descriptions.push(description)}>
        <CommitsView repo={REPO} refreshRevision={0} depth={0} />
      </ScmViewDescriptionProvider>
    )
    expect(descriptions.at(-1)).toBe('main ⇄ origin/main • 2 hours ago')

    const view = screen.getByTestId('scm-commits-view')
    expect([...view.children].map((child) => child.getAttribute('data-testid'))).toEqual([
      'mock-compare',
      'mock-incoming',
      'mock-commit-list',
      'scm-commits-load-more'
    ])
    const loadMore = screen.getByTestId('scm-commits-load-more')
    expect(loadMore.textContent).toContain('Load more')
    fireEvent.click(within(loadMore).getByRole('button'))
    expect(mocks.loadMore).toHaveBeenCalledOnce()
  })
})
