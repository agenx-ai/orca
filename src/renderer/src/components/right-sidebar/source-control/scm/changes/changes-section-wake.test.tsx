// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { GitHistoryResult } from '../../../../../../../shared/git/history/git-history-types'
import { isScmChangesRepoSectionActive } from './scm-changes-repo-active'

const mocks = vi.hoisted(() => ({
  getRuntimeGitHistory: vi.fn()
}))

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? ''))
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, values?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values?.[name] ?? '')),
  useIntlLocale: () => 'en-US'
}))
vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitHistory: mocks.getRuntimeGitHistory
}))
vi.mock('@/lib/workspace/ownership/connection-context', () => ({
  getConnectionId: () => undefined
}))
vi.mock('@/store', () => ({
  useAppStore: Object.assign(() => undefined, { getState: () => ({}) })
}))
vi.mock('@/store/index', () => ({
  useAppStore: Object.assign(() => undefined, { getState: () => ({}) })
}))

import { useSourceControlGitHistory } from '../../sync/use-git-history'
import { ScmChangesScopeMenuContent, type ScmChangesScopeMenuData } from './scm-changes-scope-menu'
import { ALL_CHANGES_SCOPE } from '../../panel/change-scope'

function page(subject: string, headOid: string): GitHistoryResult {
  return {
    items: [
      {
        id: `id-${subject}`,
        displayId: 'abc1234',
        parentIds: [],
        subject,
        message: subject,
        author: 'Dev',
        timestamp: 1_763_000_000_000
      }
    ],
    currentRef: { id: 'refs/heads/main', name: 'main', revision: headOid },
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50
  }
}

function SectionHarness({
  expanded,
  onScreen,
  menuOpen,
  headOid
}: {
  expanded: boolean
  onScreen: boolean
  menuOpen: boolean
  headOid: string
}): React.JSX.Element {
  const active = isScmChangesRepoSectionActive(expanded, onScreen, menuOpen)
  const { gitHistoryState } = useSourceControlGitHistory({
    activeRepoTarget: { kind: 'local' },
    activeWorktreeId: 'wt',
    worktreePath: '/repo',
    branchName: 'main',
    compareBaseRef: null,
    compareBaseOid: null,
    headOid,
    isFolder: false,
    isBranchVisible: active,
    isGitHistoryNeeded: menuOpen,
    isGitHistoryVisible: true,
    worktreeMap: new Map([['wt', {}]])
  })
  const data: ScmChangesScopeMenuData = {
    scope: ALL_CHANGES_SCOPE,
    onScopeChange: () => {},
    menuOpen,
    onOpenChange: () => {},
    baseRef: null,
    onChangeBaseRef: () => {},
    allDetail: '1 file',
    uncommittedDetail: '1 file',
    historyContextKey: 'history-context',
    historyState: gitHistoryState,
    graphSupported: true,
    onOpenGitGraph: () => {},
    onRetry: () => {}
  }
  return (
    <>
      <span data-testid="section-active">{String(active)}</span>
      <DropdownMenu open>
        <DropdownMenuTrigger asChild>
          <button type="button">menu</button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <ScmChangesScopeMenuContent data={data} />
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  )
}

beforeEach(() => {
  mocks.getRuntimeGitHistory.mockReset()
})

afterEach(cleanup)

describe('Changes section history wake while collapsed or off screen', () => {
  it.each([
    ['collapsed', { expanded: false, onScreen: true }],
    ['off screen', { expanded: true, onScreen: false }]
  ])(
    'waits while %s, then the Scope menu wakes a real request and shows a new terminal commit',
    async (_state, initial) => {
      const view = render(<SectionHarness {...initial} menuOpen={false} headOid="head-1" />)
      await act(() => Promise.resolve())
      expect(mocks.getRuntimeGitHistory).not.toHaveBeenCalled()
      expect(screen.getByTestId('section-active').textContent).toBe('false')

      // A commit made in a terminal moves HEAD while the section is not readable.
      mocks.getRuntimeGitHistory.mockResolvedValueOnce(page('Terminal new commit', 'head-2'))
      view.rerender(<SectionHarness {...initial} menuOpen={false} headOid="head-2" />)
      await act(() => Promise.resolve())
      expect(mocks.getRuntimeGitHistory).not.toHaveBeenCalled()

      // Opening Scope activates the section and its history read in the same render.
      view.rerender(<SectionHarness {...initial} menuOpen headOid="head-2" />)
      await act(() => Promise.resolve())
      await waitFor(() => expect(mocks.getRuntimeGitHistory).toHaveBeenCalledOnce())
      expect(mocks.getRuntimeGitHistory).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ wakeWslDistro: true })
      )
      expect(screen.getByTestId('section-active').textContent).toBe('true')
      expect(await screen.findByRole('menuitemradio', { name: /Terminal new commit/ })).toBeTruthy()

      // Closing Scope stops the section again without dropping the shown commit.
      view.rerender(<SectionHarness {...initial} menuOpen={false} headOid="head-2" />)
      await act(() => Promise.resolve())
      expect(screen.getByTestId('section-active').textContent).toBe('false')
      expect(screen.getByRole('menuitemradio', { name: /Terminal new commit/ })).toBeTruthy()
    }
  )
})
