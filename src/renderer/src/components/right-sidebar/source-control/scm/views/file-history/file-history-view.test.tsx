// @vitest-environment happy-dom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { retireRemovedWorktreeCommitDrafts } from '@/lib/source-control/drafts/source-control-commit-draft-session'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { ExecutionHostId } from '../../../../../../../../shared/execution-host/execution-host'
import type {
  GitHistoryItem,
  GitHistoryOptions,
  GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import {
  getWorktreeOperationStore,
  writeWorktreeCommitDraft
} from '../../../panel/worktree-operation-store'
import type { ScmRepo } from '../../repos/scm-repo-types'

const getRuntimeGitHistoryMock =
  vi.fn<(context: unknown, options?: GitHistoryOptions) => Promise<GitHistoryResult>>()
const getRuntimeGitRefsMock = vi.fn()
const listRuntimeGitBranchesMock = vi.fn()
const assertRuntimeGitCapabilityMock = vi.fn()
const getRuntimeGitUpstreamStatusMock = vi.fn()
const undoRuntimeGitCommitMock = vi.fn()
const readScmRepoStatusMock = vi.fn()

vi.mock('@/runtime/source-control/git/runtime-git-status-client', () => ({
  getRuntimeGitHistory: (context: unknown, options?: GitHistoryOptions) =>
    getRuntimeGitHistoryMock(context, options),
  getRuntimeGitRefs: (...args: unknown[]) => getRuntimeGitRefsMock(...args)
}))

vi.mock('@/runtime/source-control/git/runtime-git-branch-client', () => ({
  listRuntimeGitBranches: (...args: unknown[]) => listRuntimeGitBranchesMock(...args)
}))

vi.mock('@/runtime/source-control/git/runtime-git-commit-actions-client', () => ({
  assertRuntimeGitCapability: (...args: unknown[]) => assertRuntimeGitCapabilityMock(...args),
  cherryPickRuntimeGit: vi.fn(),
  createRuntimeGitBranch: vi.fn(),
  revertRuntimeGit: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-sync-client', () => ({
  getRuntimeGitUpstreamStatus: (...args: unknown[]) => getRuntimeGitUpstreamStatusMock(...args)
}))

vi.mock('@/runtime/source-control/git/runtime-git-ref-actions-client', () => ({
  resetRuntimeGit: vi.fn(),
  undoRuntimeGitCommit: (...args: unknown[]) => undoRuntimeGitCommitMock(...args)
}))

vi.mock('../../repos/scm-repo-status-read', () => ({
  readScmRepoStatus: (...args: unknown[]) => readScmRepoStatusMock(...args)
}))

vi.mock('../scm-inline-action-context', () => ({
  ScmInlineActionReads: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useScmInlineActionContext: () => ({
    current: 'main',
    head: null,
    upstream: null,
    remotes: [{ name: 'origin' }],
    remotesPending: false,
    hosted: false,
    compareWorkingBlocked: null,
    branchCompareBlocked: null,
    pushToBlocked: null,
    compareHead: async () => {},
    compareWorktree: async () => {}
  })
}))

vi.mock('@/components/comment-markdown/CommentMarkdown', () => ({
  default: ({ content }: { content: string }) => <div>{content}</div>
}))

vi.mock('@/components/editor/git-graph/git-graph-tab-controllers', () => ({
  openGitGraphCommit: vi.fn()
}))

vi.mock('../../../sync/git-graph-open-button', () => ({
  useGitGraphSupport: () => ({ support: true })
}))

vi.mock('../use-scm-view-write-support', () => ({
  useScmViewWriteSupport: () => ({
    writeGateReason: null,
    headMoveBlocker: null,
    undo: true,
    reset: true,
    cherryPick: true,
    revert: true,
    createBranch: true,
    createTag: true,
    hostLabel: 'local'
  })
}))

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn()
  }
}))

import { FileHistoryView } from './file-history-view'

const createdWorktrees: { worktreeId: string; hostId: ExecutionHostId }[] = []

function makeRepo(id: string): ScmRepo {
  createdWorktrees.push({ worktreeId: id, hostId: 'local' })
  return {
    key: `local::${id}`,
    origin: 'workspace',
    kind: 'repository',
    scope: null,
    worktreeId: id,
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
}

function makeCommit(id: string, parentId: string, subject: string): GitHistoryItem {
  return {
    id,
    parentIds: [parentId],
    subject,
    message: subject,
    author: 'Ada Lovelace',
    authorEmail: 'ada@example.com',
    timestamp: Date.UTC(2026, 11, 16, 10, 0, 0),
    references: []
  }
}

const OPEN_FILE: OpenFile = {
  id: 'file-1',
  filePath: '/repo/src/app.ts',
  relativePath: 'src/app.ts',
  worktreeId: 'wt-file-history',
  language: 'typescript',
  isDirty: false,
  mode: 'edit'
}

function makeHistoryResult(
  items: GitHistoryItem[],
  extra: Partial<GitHistoryResult> = {}
): GitHistoryResult {
  return {
    items,
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: 50,
    ...extra
  }
}

const DECLINE_CONFIRMATION = async (): Promise<boolean> => false

beforeEach(() => {
  vi.clearAllMocks()
  assertRuntimeGitCapabilityMock.mockResolvedValue(undefined)
  getRuntimeGitRefsMock.mockResolvedValue([])
  listRuntimeGitBranchesMock.mockResolvedValue({
    current: 'main',
    branches: ['main'],
    upstreams: {}
  })
  undoRuntimeGitCommitMock.mockResolvedValue(undefined)
  readScmRepoStatusMock.mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  for (const { worktreeId, hostId } of createdWorktrees) {
    const store = getWorktreeOperationStore(worktreeId, hostId, undefined)
    writeWorktreeCommitDraft(store, '')
    retireRemovedWorktreeCommitDrafts(worktreeId, hostId)
  }
  createdWorktrees.length = 0
  useAppStore.setState(useAppStore.getInitialState(), true)
  window.localStorage.clear()
  vi.clearAllMocks()
})

describe('FileHistoryView commit context-menu Undo', () => {
  it('undoes an unpushed HEAD commit directly without confirmation even when incoming metadata is absent', async () => {
    const repo = makeRepo('wt-fh-unpushed')
    const headOid = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    const remoteOid = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
    const headCommit = makeCommit(headOid, remoteOid, 'Local unpushed edit')
    const pushedCommit = makeCommit(remoteOid, 'cccccccccccccccccccccccccccccccccccccccc', 'Base')

    useAppStore.setState({
      openFiles: [{ ...OPEN_FILE, worktreeId: repo.worktreeId }],
      activeFileId: OPEN_FILE.id,
      gitStatusByWorktree: { [repo.worktreeId]: [] },
      gitStatusHeadByWorktree: { [repo.worktreeId]: headOid },
      gitConflictOperationByWorktree: { [repo.worktreeId]: 'unknown' }
    })

    // Even if upstream status would report ahead=0, unpushed HEAD from File History must not prompt.
    getRuntimeGitUpstreamStatusMock.mockResolvedValue({
      hasUpstream: true,
      ahead: 0,
      behind: 0
    })

    getRuntimeGitHistoryMock.mockImplementation(async (_context, options) => {
      if (options?.branchOnly && options.baseRef === remoteOid) {
        return makeHistoryResult([headCommit])
      }
      // File history result intentionally omits `incoming` markers.
      return makeHistoryResult([headCommit, pushedCommit], {
        currentRef: {
          id: 'refs/heads/main',
          name: 'main',
          category: 'branches',
          revision: headOid
        },
        remoteRef: {
          id: 'refs/remotes/origin/main',
          name: 'origin/main',
          category: 'remote branches',
          revision: remoteOid
        }
      })
    })

    render(
      <TooltipProvider>
        <ConfirmationDialogContext.Provider value={DECLINE_CONFIRMATION}>
          <FileHistoryView repos={[repo]} refreshRevision={0} />
        </ConfirmationDialogContext.Provider>
      </TooltipProvider>
    )

    const headRow = await waitFor(() => {
      const row = screen
        .getAllByTestId('scm-commit-row')
        .find((node) => node.getAttribute('data-commit') === headOid)
      expect(row?.getAttribute('data-unpushed')).toBe('true')
      return row!
    })

    fireEvent.contextMenu(headRow)
    const undoMenuItem = await screen.findByTestId('scm-commit-menu-undo')
    fireEvent.click(undoMenuItem)

    await waitFor(() => {
      expect(undoRuntimeGitCommitMock).toHaveBeenCalledTimes(1)
    })
    expect(undoRuntimeGitCommitMock.mock.calls[0]?.[1]).toBe(headOid)
    expect(screen.queryByTestId('scm-view-confirm')).toBeNull()
    expect(getRuntimeGitUpstreamStatusMock).not.toHaveBeenCalled()
    expect(
      getWorktreeOperationStore(repo.worktreeId, repo.executionHostId, undefined).getState().draft
    ).toBe('Local unpushed edit')
  })

  it('shows a confirmation dialog before undoing a pushed HEAD commit', async () => {
    const repo = makeRepo('wt-fh-pushed')
    const headOid = 'dddddddddddddddddddddddddddddddddddddddd'
    const parentOid = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
    const headCommit = makeCommit(headOid, parentOid, 'Already pushed commit')

    useAppStore.setState({
      openFiles: [{ ...OPEN_FILE, worktreeId: repo.worktreeId }],
      activeFileId: OPEN_FILE.id,
      gitStatusByWorktree: { [repo.worktreeId]: [] },
      gitStatusHeadByWorktree: { [repo.worktreeId]: headOid },
      gitConflictOperationByWorktree: { [repo.worktreeId]: 'unknown' }
    })

    getRuntimeGitUpstreamStatusMock.mockResolvedValue({
      hasUpstream: true,
      ahead: 0,
      behind: 0
    })

    getRuntimeGitHistoryMock.mockResolvedValue(
      makeHistoryResult([headCommit], {
        currentRef: {
          id: 'refs/heads/main',
          name: 'main',
          category: 'branches',
          revision: headOid
        },
        remoteRef: {
          id: 'refs/remotes/origin/main',
          name: 'origin/main',
          category: 'remote branches',
          revision: headOid
        }
      })
    )

    render(
      <TooltipProvider>
        <ConfirmationDialogContext.Provider value={DECLINE_CONFIRMATION}>
          <FileHistoryView repos={[repo]} refreshRevision={0} />
        </ConfirmationDialogContext.Provider>
      </TooltipProvider>
    )

    const headRow = await waitFor(() => {
      const row = screen
        .getAllByTestId('scm-commit-row')
        .find((node) => node.getAttribute('data-commit') === headOid)
      expect(row).toBeDefined()
      expect(row?.getAttribute('data-unpushed')).toBeNull()
      return row!
    })

    fireEvent.contextMenu(headRow)
    const undoMenuItem = await screen.findByTestId('scm-commit-menu-undo')
    fireEvent.click(undoMenuItem)

    const dialog = await screen.findByTestId('scm-view-confirm')
    expect(dialog.textContent).toContain('Undo a pushed commit?')
    expect(dialog.textContent).toContain('Already pushed commit')
    expect(undoRuntimeGitCommitMock).not.toHaveBeenCalled()

    const confirmButton = screen.getByRole('button', { name: 'Undo Commit' })
    fireEvent.click(confirmButton)

    await waitFor(() => {
      expect(undoRuntimeGitCommitMock).toHaveBeenCalledTimes(1)
    })
    expect(undoRuntimeGitCommitMock.mock.calls[0]?.[1]).toBe(headOid)
  })
})
