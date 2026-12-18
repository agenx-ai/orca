// @vitest-environment happy-dom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { ScmRepo } from '../repos/scm-repo-types'
import type { RepositoryRepoRow } from './repository-rows'
import type { SubmoduleTasks } from './submodule-actions-menu'
import { RepositoryRow } from './repository-row'

const mocks = vi.hoisted(() => ({
  listRuntimeGitRemotes: vi.fn(),
  pushRuntimeGit: vi.fn()
}))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))
vi.mock('@/components/dismiss/confirmation/confirmation-dialog-context', () => ({
  useConfirmationDialog: () => async () => true
}))
vi.mock('@/runtime/source-control/git/runtime-git-remote-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listRuntimeGitRemotes: mocks.listRuntimeGitRemotes
}))
vi.mock('@/runtime/source-control/git/runtime-git-sync-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  pushRuntimeGit: mocks.pushRuntimeGit,
  getRuntimeGitUpstreamStatus: vi.fn(async () => ({ hasUpstream: true, ahead: 1, behind: 0 })),
  fetchRuntimeGit: vi.fn(async () => {})
}))

const WORKTREE_ID = 'nested:root:app'

const REPO: ScmRepo = {
  key: `local::${WORKTREE_ID}`,
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: WORKTREE_ID,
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
  nested: { relativePath: 'app', displayName: 'app', depth: 1, branch: 'main' },
  initialBranch: 'main'
}

const ROW: RepositoryRepoRow = {
  kind: 'repo',
  key: REPO.key,
  repo: REPO,
  depth: 0,
  expandable: false,
  expanded: true,
  description: null
}

const SUBMODULE_TASKS: SubmoduleTasks = {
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
}

function setStore(): void {
  useAppStore.setState({
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: 'local',
    gitStatusByWorktree: { [WORKTREE_ID]: [] },
    gitStatusHeadByWorktree: { [WORKTREE_ID]: 'head1' },
    gitStatusBranchByWorktree: { [WORKTREE_ID]: 'refs/heads/main' },
    gitConflictOperationByWorktree: { [WORKTREE_ID]: 'unknown' },
    remoteStatusesByWorktree: {
      [WORKTREE_ID]: { hasUpstream: false, ahead: 0, behind: 0 }
    },
    remoteOperations: [],
    rightSidebarOpen: true,
    rightSidebarEffectiveTab: 'source-control'
  })
}

function renderRow(): void {
  render(
    <TooltipProvider delayDuration={0}>
      <RepositoryRow
        row={ROW}
        index={0}
        selected
        active
        tabbable
        showSelectedIcon={false}
        folder={null}
        refreshRepo={async () => {}}
        onRescan={() => {}}
        submoduleTasks={SUBMODULE_TASKS}
        onSelect={() => {}}
        onToggleExpanded={() => {}}
        onFocusIndex={() => {}}
      />
    </TooltipProvider>
  )
}

async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function tooltipText(button: HTMLElement): Promise<string> {
  fireEvent.blur(button)
  fireEvent.keyDown(document, { key: 'Tab' })
  fireEvent.focus(button)
  const tooltip = await screen.findByRole('tooltip')
  return tooltip.textContent ?? ''
}

beforeEach(() => {
  setStore()
  mocks.listRuntimeGitRemotes.mockReset()
  mocks.pushRuntimeGit.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('repository row publish remote presence', () => {
  it('keeps the Publish button while the remote list is pending or fails, and publishes after an unknown result', async () => {
    const pending = Promise.withResolvers<{ name: string }[]>()
    mocks.listRuntimeGitRemotes.mockReturnValueOnce(pending.promise)
    renderRow()
    await flush()

    expect(mocks.listRuntimeGitRemotes).toHaveBeenCalledTimes(1)
    const pendingButton = screen.getByTestId('scm-repo-publish')
    expect(pendingButton.getAttribute('aria-disabled')).toBeNull()

    await act(async () => pending.reject(new Error('remote list unavailable')))
    await flush()
    const failedButton = screen.getByTestId('scm-repo-publish')
    expect(failedButton.getAttribute('aria-disabled')).toBeNull()
    expect(await tooltipText(failedButton)).toBe('Publish Branch')

    fireEvent.click(failedButton)
    await waitFor(() => expect(mocks.pushRuntimeGit).toHaveBeenCalledTimes(1))
    await flush()
    expect(mocks.pushRuntimeGit).toHaveBeenCalledTimes(1)
    expect(mocks.pushRuntimeGit).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { kind: 'local' },
        worktreeId: WORKTREE_ID,
        worktreePath: '/workspace/app'
      }),
      expect.objectContaining({ publish: true, pushTarget: undefined })
    )
  })

  it('disables Publish with the no-remote explanation once absent, then recovers after a remote is added and a status refresh', async () => {
    mocks.listRuntimeGitRemotes
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ name: 'origin' }])
    renderRow()
    await flush()

    const blocked = screen.getByTestId('scm-repo-publish')
    expect(blocked.getAttribute('aria-disabled')).toBe('true')
    expect(await tooltipText(blocked)).toBe('No remote is configured for this repository.')
    fireEvent.click(blocked)
    await flush()
    expect(mocks.pushRuntimeGit).not.toHaveBeenCalled()

    await act(async () => {
      useAppStore.setState({ gitStatusByWorktree: { [WORKTREE_ID]: [] } })
    })
    await flush()
    expect(mocks.listRuntimeGitRemotes).toHaveBeenCalledTimes(2)

    const recovered = screen.getByTestId('scm-repo-publish')
    expect(recovered.getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(recovered)
    await waitFor(() => expect(mocks.pushRuntimeGit).toHaveBeenCalledTimes(1))
    await flush()
    expect(mocks.pushRuntimeGit).toHaveBeenCalledTimes(1)
    expect(mocks.pushRuntimeGit).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: WORKTREE_ID }),
      expect.objectContaining({ publish: true })
    )
  })
})
