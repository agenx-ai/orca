// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import type { ScmRepo } from '../../repos/scm-repo-types'

const mocks = vi.hoisted(() => {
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
    writeClipboard: vi.fn(async (_text: string) => {}),
    toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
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
vi.mock('@/store/slices/runtime-status/views/use-runtime-status-view', () => ({
  useAppStateValueWithHostStatuses: () => false
}))

import { CommitNodeMenu } from './commit-node-menu'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'

const REPO: ScmRepo = {
  key: 'local::wt-menu',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-menu',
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

const TARGET_COMMIT: GitHistoryItem = {
  id: 'target-commit-1234567890abcdef',
  parentIds: [
    '1111111222222233333334444444555555566666',
    'aaaaaaa999999988888887777777666666655555'
  ],
  subject: 'Fix the target commit',
  message: 'Fix the target commit\n\nExplain the exact target change.',
  author: 'Ada Lovelace',
  authorEmail: 'ada@example.com',
  timestamp: Date.UTC(2026, 0, 15, 10, 20, 30)
}

function MenuHost({ item }: { item: GitHistoryItem }): React.JSX.Element {
  const actions = useGitHistoryCommitActions({
    activeWorktreeId: REPO.worktreeId,
    worktreePath: REPO.worktreePath,
    activeRepoTarget: REPO.target,
    ownerConnectionId: null,
    resolveSplitTargetGroupId: () => undefined
  })
  return (
    <TooltipProvider>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button type="button" data-testid="commit-row-trigger">
            target commit
          </button>
        </ContextMenuTrigger>
        <CommitNodeMenu item={item} repo={REPO} actions={actions} />
      </ContextMenu>
    </TooltipProvider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('api', { ui: { writeClipboardText: mocks.writeClipboard } })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('commit context menu copy details', () => {
  it('copies the clicked target commit details in git show medium format, not the current HEAD', async () => {
    render(<MenuHost item={TARGET_COMMIT} />)
    fireEvent.contextMenu(screen.getByTestId('commit-row-trigger'))
    const copyDetails = await screen.findByTestId('scm-commit-menu-copy-details')
    expect(copyDetails.textContent).toContain('Copy commit details')
    fireEvent.click(copyDetails)

    await waitFor(() =>
      expect(mocks.writeClipboard).toHaveBeenCalledWith(
        expect.stringContaining('commit target-commit-1234567890abcdef')
      )
    )
    const copied = mocks.writeClipboard.mock.calls[0]?.[0]
    expect(typeof copied).toBe('string')
    expect(copied).toContain('commit target-commit-1234567890abcdef')
    expect(copied).toContain('Merge: 1111111 aaaaaaa')
    expect(copied).toContain('Author: Ada Lovelace <ada@example.com>')
    expect(copied).toMatch(/Date:   \w{3} \w{3} \d{1,2} \d{2}:\d{2}:\d{2} \d{4} [+-]\d{4}/)
    expect(copied).toContain(
      '\n\n    Fix the target commit\n    \n    Explain the exact target change.'
    )
    expect(copied).not.toContain('current-head-commit-should-not-appear')
    expect(mocks.toast.success).toHaveBeenCalledWith('Commit details copied')

    fireEvent.contextMenu(screen.getByTestId('commit-row-trigger'))
    fireEvent.click(await screen.findByRole('menuitem', { name: /Copy commit hash/ }))
    await waitFor(() =>
      expect(mocks.writeClipboard).toHaveBeenLastCalledWith('target-commit-1234567890abcdef')
    )
    expect(mocks.writeClipboard).toHaveBeenCalledTimes(2)
  })
})
