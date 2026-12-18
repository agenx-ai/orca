// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../../../shared/execution-host/execution-host'
import { createLinkedWorktreeGitSelector } from '../../../../../../../../shared/git/worktrees/git-linked-worktree-selector'
import type { GitStatusEntry } from '../../../../../../../../shared/git/status/git-status-types'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useWorktreeChanges, type WorktreeRowLink } from './use-worktree-changes'
import { WorktreeUncommittedNode } from './worktree-uncommitted-node'
import { ScmViewRowSelection } from '../scm-view-row-selection'

const mocks = vi.hoisted(() => ({
  getRuntimeGitStatus: vi.fn(),
  readScmRepoStatus: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitStatus: mocks.getRuntimeGitStatus
}))

vi.mock('../../repos/scm-repo-status-read', () => ({
  readScmRepoStatus: mocks.readScmRepoStatus
}))

vi.mock('../scm-inline-action-context', () => ({
  useScmInlineActionContext: () => ({ compareWorkingBlocked: null })
}))

vi.mock('../use-scm-view-row-opening', () => ({
  useScmViewRowOpening: () => ({ resolveSplitTargetGroupId: () => undefined })
}))

vi.mock('@/i18n/use-translate', () => ({
  useIntlLocale: () => 'en-US',
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  }
}))

const repoA: ScmRepo = {
  key: 'env-a::shared',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-shared',
  worktreePath: '/host-a/wt',
  executionHostId: 'runtime:host-a',
  connectionId: null,
  target: { kind: 'environment', environmentId: 'host-a' },
  name: 'shared',
  pathLabel: 'shared',
  hostLabel: 'Host A',
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

const localRepo: ScmRepo = {
  ...repoA,
  key: 'local::shared',
  worktreeId: 'wt-local',
  worktreePath: '/workspace/wt-local',
  executionHostId: LOCAL_EXECUTION_HOST_ID,
  target: { kind: 'local' },
  name: 'local',
  pathLabel: 'local',
  hostLabel: null
}

const initialWorktreeState = {
  activeWorktreeId: useAppStore.getState().activeWorktreeId,
  activeWorkspaceExecutionHostId: useAppStore.getState().activeWorkspaceExecutionHostId,
  gitStatusByWorktree: useAppStore.getState().gitStatusByWorktree,
  gitStatusHeadByWorktree: useAppStore.getState().gitStatusHeadByWorktree,
  gitStatusReadErrorByWorktree: useAppStore.getState().gitStatusReadErrorByWorktree
}

function status(
  entries: GitStatusEntry[],
  head: string
): {
  entries: GitStatusEntry[]
  conflictOperation: 'unknown'
  head: string
} {
  return { entries, conflictOperation: 'unknown', head }
}

beforeEach(() => {
  mocks.getRuntimeGitStatus.mockReset()
  mocks.readScmRepoStatus.mockReset()
  mocks.readScmRepoStatus.mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useAppStore.setState(initialWorktreeState)
})

describe('useWorktreeChanges host ownership and Retry', () => {
  it('reads the repo host context instead of the twin same-id status slots on another host', async () => {
    const twinEntry: GitStatusEntry = { path: 'twin.txt', status: 'modified', area: 'unstaged' }
    useAppStore.setState({
      activeWorktreeId: 'wt-shared',
      activeWorkspaceExecutionHostId: 'runtime:host-b',
      gitStatusByWorktree: { 'wt-shared': [twinEntry] },
      gitStatusHeadByWorktree: { 'wt-shared': 'f'.repeat(40) },
      gitStatusReadErrorByWorktree: {}
    })
    const ownEntry: GitStatusEntry = { path: 'host-a.txt', status: 'modified', area: 'unstaged' }
    mocks.getRuntimeGitStatus.mockResolvedValue(status([ownEntry], 'a'.repeat(40)))
    const link: WorktreeRowLink = {
      open: null,
      statusRepo: repoA,
      inStore: true,
      readWhenCollapsed: true
    }

    const { result } = renderHook(() => useWorktreeChanges(link, false, localRepo, 0))

    await waitFor(() =>
      expect(result.current.changes).toEqual({
        status: 'ready',
        files: [ownEntry],
        headOid: 'a'.repeat(40)
      })
    )
    expect(mocks.getRuntimeGitStatus).toHaveBeenCalledTimes(1)
    expect(mocks.getRuntimeGitStatus).toHaveBeenCalledWith({
      target: { kind: 'environment', environmentId: 'host-a' },
      worktreeId: 'wt-shared',
      worktreePath: '/host-a/wt',
      connectionId: undefined
    })
    expect(result.current.dirty).toBe(true)
  })

  it('recovers after a failed read when Retry is pressed on the error row', async () => {
    const recovery: GitStatusEntry = {
      path: 'recovered.txt',
      status: 'modified',
      area: 'unstaged'
    }
    mocks.getRuntimeGitStatus
      .mockRejectedValueOnce(new Error('host offline'))
      .mockResolvedValueOnce(status([recovery], 'b'.repeat(40)))
    const link: WorktreeRowLink = {
      open: null,
      statusRepo: localRepo,
      inStore: false,
      readWhenCollapsed: true
    }

    function Harness(): React.JSX.Element {
      const { changes, retry } = useWorktreeChanges(link, true, localRepo, 0)
      return (
        <TooltipProvider>
          <ScmViewRowSelection>
            <WorktreeUncommittedNode
              repo={localRepo}
              worktree={localRepo}
              changes={changes ?? { status: 'error', error: 'loading' }}
              depth={0}
              onRetry={retry}
            />
          </ScmViewRowSelection>
        </TooltipProvider>
      )
    }

    render(<Harness />)
    const errorRow = await screen.findByTestId('scm-worktree-changes-error')
    expect(errorRow.querySelector(':scope > button')?.getAttribute('title')).toBe('host offline')
    fireEvent.pointerEnter(errorRow)
    fireEvent.pointerOver(errorRow)
    fireEvent.focus(errorRow)
    const retryButton = await within(errorRow).findByRole('button', { name: 'Retry' })
    fireEvent.click(retryButton)

    await waitFor(() =>
      expect(screen.getByTestId('scm-worktree-changes').textContent).toContain(
        'Uncommitted changes'
      )
    )
    expect(screen.getByTestId('scm-worktree-changes').textContent).toContain('1')
    expect(screen.queryByTestId('scm-worktree-changes-error')).toBeNull()
    expect(mocks.getRuntimeGitStatus).toHaveBeenCalledTimes(2)
  })
})

describe('WorktreeUncommittedNode read-only routing outside the folder root', () => {
  it('routes an external linked worktree staged rename on its own host without HEAD to read-only diff', () => {
    const externalRepo: ScmRepo = {
      ...repoA,
      key: `${repoA.key}\0/outside/wt`,
      worktreeId: createLinkedWorktreeGitSelector(repoA.worktreeId, '/outside/wt'),
      worktreePath: '/outside/wt',
      name: 'wt'
    }
    const openDiff = vi.fn()
    const openFile = vi.fn()
    const openConflictFile = vi.fn()
    const trackConflictPath = vi.fn()
    const openRefWorkingTreeFileDiff = vi.fn()
    vi.spyOn(useAppStore, 'getState').mockReturnValue({
      ...useAppStore.getState(),
      openDiff,
      openFile,
      openConflictFile,
      trackConflictPath,
      openRefWorkingTreeFileDiff
    })
    const entries: GitStatusEntry[] = [
      {
        path: 'outside/renamed.ts',
        oldPath: 'outside/original.ts',
        status: 'renamed',
        area: 'staged'
      }
    ]

    render(
      <WorktreeUncommittedNode
        repo={repoA}
        worktree={externalRepo}
        changes={{ status: 'ready', files: entries, headOid: null }}
        depth={1}
        onRetry={() => undefined}
      />
    )

    fireEvent.click(within(screen.getByTestId('scm-worktree-changes')).getByRole('button'))
    fireEvent.click(screen.getByTestId('git-history-commit-file'))

    expect(openFile).not.toHaveBeenCalled()
    expect(openConflictFile).not.toHaveBeenCalled()
    expect(openRefWorkingTreeFileDiff).not.toHaveBeenCalled()
    expect(openDiff).toHaveBeenCalledTimes(1)
    expect(openDiff.mock.calls[0]?.[0]).toBe(externalRepo.worktreeId)
    expect(openDiff.mock.calls[0]?.[1]).toBe('/outside/wt/outside/renamed.ts')
    expect(openDiff.mock.calls[0]?.[2]).toBe('outside/renamed.ts')
    expect(openDiff.mock.calls[0]?.[4]).toBe(true)
    expect(openDiff.mock.calls[0]?.[5]).toMatchObject({
      oldPath: 'outside/original.ts',
      placementWorkspaceId: repoA.worktreeId,
      executionHostId: 'runtime:host-a',
      runtimeEnvironmentId: 'host-a'
    })
  })

  it('routes an external worktree file with HEAD to the ref-worktree diff on the listing host', () => {
    const externalRepo: ScmRepo = {
      ...repoA,
      key: `${repoA.key}\0/outside/wt`,
      worktreeId: createLinkedWorktreeGitSelector(repoA.worktreeId, '/outside/wt'),
      worktreePath: '/outside/wt',
      name: 'wt'
    }
    const openRefWorkingTreeFileDiff = vi.fn()
    vi.spyOn(useAppStore, 'getState').mockReturnValue({
      ...useAppStore.getState(),
      openRefWorkingTreeFileDiff
    })
    const entries: GitStatusEntry[] = [
      { path: 'outside/changed.ts', status: 'modified', area: 'unstaged' }
    ]

    render(
      <WorktreeUncommittedNode
        repo={repoA}
        worktree={externalRepo}
        changes={{ status: 'ready', files: entries, headOid: 'c'.repeat(40) }}
        depth={1}
        onRetry={() => undefined}
      />
    )

    fireEvent.click(within(screen.getByTestId('scm-worktree-changes')).getByRole('button'))
    fireEvent.click(screen.getByTestId('git-history-commit-file'))

    expect(openRefWorkingTreeFileDiff).toHaveBeenCalledTimes(1)
    expect(openRefWorkingTreeFileDiff.mock.calls[0]?.[0]).toBe(externalRepo.worktreeId)
    expect(openRefWorkingTreeFileDiff.mock.calls[0]?.[1]).toBe('/outside/wt')
    expect(openRefWorkingTreeFileDiff.mock.calls[0]?.[2]).toEqual({
      path: 'outside/changed.ts',
      oldPath: undefined
    })
    expect(openRefWorkingTreeFileDiff.mock.calls[0]?.[3]).toEqual({
      ref: 'HEAD',
      label: 'HEAD',
      commitOid: 'c'.repeat(40)
    })
    expect(openRefWorkingTreeFileDiff.mock.calls[0]?.[5]).toMatchObject({
      placementWorkspaceId: repoA.worktreeId,
      executionHostId: 'runtime:host-a',
      runtimeEnvironmentId: 'host-a',
      preview: true
    })
  })
})
