// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { CommitHoverCard } from './commit-hover-card'

vi.mock('@/components/comment-markdown/CommentMarkdown', () => ({
  default: ({ content }: { content: string }) => <div data-testid="commit-md">{content}</div>
}))
vi.mock('@/components/editor/git-graph/git-graph-tab-controllers', () => ({
  openGitGraphCommit: vi.fn()
}))
vi.mock('../../../sync/git-graph-open-button', () => ({
  useGitGraphSupport: () => ({ support: true })
}))
vi.mock('../scm-inline-action-context', () => ({
  useScmInlineActionContext: () => ({ remotes: [], remotesPending: false })
}))
vi.mock('../git-author-avatar', () => ({
  GitAuthorAvatar: () => <span data-testid="author-avatar" />
}))

const REPO: ScmRepo = {
  key: 'local::wt-1',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-1',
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

const ITEM: GitHistoryItem = {
  id: '4d22a22df4201c412ca995743c06d284ee14a347',
  parentIds: ['1111111222222233333334444444555555566666'],
  subject: 'Show real author in hover',
  message: 'Show real author in hover\n\nBody line.',
  author: 'Ada Lovelace',
  authorEmail: 'ada@example.com',
  timestamp: Date.UTC(2026, 11, 3, 5, 56, 56),
  references: [{ id: 'refs/heads/main', name: 'main', category: 'branches' }]
}

function openHoverCard(): void {
  const trigger = screen.getByTestId('commit-trigger')
  fireEvent.keyDown(trigger, { key: 'i', code: 'KeyI', ctrlKey: true })
}

afterEach(() => {
  cleanup()
})

describe('CommitHoverCard', () => {
  it('renders author name, email, date, and message while file stats are loading', () => {
    const onLoad = vi.fn()
    render(
      <CommitHoverCard
        item={ITEM}
        author="You"
        now={Date.UTC(2026, 11, 3, 6, 0, 0)}
        entries={{ status: 'loading' }}
        repo={REPO}
        onLoad={onLoad}
      >
        <div data-testid="commit-trigger">
          <button type="button">row</button>
        </div>
      </CommitHoverCard>
    )

    openHoverCard()

    expect(onLoad).toHaveBeenCalledWith(ITEM)
    const hover = screen.getByTestId('scm-commit-hover')
    expect(hover.textContent).toContain('Ada Lovelace')
    expect(hover.textContent).toContain('<ada@example.com>')
    expect(hover.textContent).toContain('2026')
    expect(screen.getByTestId('commit-md').textContent).toContain('Show real author in hover')
    expect(screen.getByRole('status').textContent).toBe('Loading…')
    expect(screen.queryByTestId('scm-commit-hover-stats')).toBeNull()
    expect(screen.queryByTestId('scm-commit-hover-refs')).toBeNull()
  })

  it('keeps author name, email, date, and message visible when file stats fail to load', () => {
    render(
      <CommitHoverCard
        item={ITEM}
        author="You"
        now={Date.UTC(2026, 11, 3, 6, 0, 0)}
        entries={{ status: 'error', error: 'Remote host disconnected' }}
        repo={REPO}
        onLoad={vi.fn()}
      >
        <div data-testid="commit-trigger">
          <button type="button">row</button>
        </div>
      </CommitHoverCard>
    )

    openHoverCard()

    const hover = screen.getByTestId('scm-commit-hover')
    expect(hover.textContent).toContain('Ada Lovelace')
    expect(hover.textContent).toContain('<ada@example.com>')
    expect(hover.textContent).toContain('2026')
    expect(screen.getByTestId('commit-md').textContent).toContain('Body line.')
    expect(screen.getByRole('status').textContent).toBe('Remote host disconnected')
    expect(screen.queryByTestId('scm-commit-hover-stats')).toBeNull()
    expect(screen.queryByTestId('scm-commit-hover-refs')).toBeNull()
  })

  it('renders stats and refs once file entries are ready', () => {
    render(
      <CommitHoverCard
        item={ITEM}
        author="You"
        now={Date.UTC(2026, 11, 3, 6, 0, 0)}
        entries={{
          status: 'ready',
          entries: [{ path: 'src/a.ts', status: 'modified', added: 4, removed: 1 }]
        }}
        repo={REPO}
        onLoad={vi.fn()}
      >
        <div data-testid="commit-trigger">
          <button type="button">row</button>
        </div>
      </CommitHoverCard>
    )

    openHoverCard()

    expect(screen.getByTestId('scm-commit-hover-stats').textContent).toContain('4d22a22')
    expect(screen.getByTestId('scm-commit-hover-refs').textContent).toContain('main')
    expect(screen.queryByRole('status')).toBeNull()
  })
})
