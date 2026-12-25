// @vitest-environment happy-dom

import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  GitBranchChangeEntry,
  GitCommitCompareResult
} from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitHistoryItem } from '../../../../../../shared/git/history/git-history-types'
import { useAppStore } from '@/store/index'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'

const mocks = vi.hoisted(() => ({
  getRuntimeGitCommitCompare: vi.fn(),
  toastError: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-diff-client', () => ({
  getRuntimeGitCommitCompare: mocks.getRuntimeGitCommitCompare
}))
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }))
vi.mock('@/runtime/source-control/git/runtime-git-working-tree-client', () => ({
  getRuntimeGitRemoteCommitUrl: vi.fn()
}))
vi.mock('@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab', () => ({
  launchAgentInNewTabWithOutcome: vi.fn()
}))
vi.mock('@/lib/agent-session/launch/shortcuts/agent-tab-shortcuts', () => ({
  resolveDefaultAgentForWorktreeNewTab: vi.fn()
}))
vi.mock('@/lib/agent-session/launch/inventory/agent-detection-target-inventory', () => ({
  getDetectionTargetIdentityForWorktree: vi.fn()
}))
vi.mock('@/lib/browser/workspace/workspace-browser-tab-open', () => ({
  openWorkspaceBrowserTab: vi.fn()
}))

import { useGitHistoryCommitActions } from './use-git-history-commit-actions'

const WORKTREE_ID = 'repo-a::/work/shared'
const COMMIT: GitHistoryItem = {
  id: 'c1',
  parentIds: ['p1'],
  subject: 'Change file',
  message: 'Change file'
}
const ENTRY: GitBranchChangeEntry = { path: 'file.txt', status: 'modified' }

function compare(): GitCommitCompareResult {
  return {
    summary: {
      commitOid: COMMIT.id,
      parentOid: 'p1',
      compareRef: COMMIT.id,
      baseRef: 'p1',
      changedFiles: 1,
      status: 'ready'
    },
    entries: [ENTRY]
  }
}

let latest: ReturnType<typeof useGitHistoryCommitActions> | null = null

function Probe({
  target,
  hostId,
  runtimeEnvironmentId,
  worktreePath = '/work/shared'
}: {
  target: RuntimeClientTarget | null
  hostId?: ExecutionHostId
  runtimeEnvironmentId?: string | null
  worktreePath?: string | null
}): null {
  latest = useGitHistoryCommitActions({
    activeWorktreeId: WORKTREE_ID,
    worktreePath,
    activeRepoTarget: target,
    resolveSplitTargetGroupId: () => undefined,
    runtimeEnvironmentId,
    executionHostId: hostId
  })
  return null
}

function openCommitDiffPages(
  _target: RuntimeClientTarget,
  hostId: ExecutionHostId,
  runtimeEnvironmentId: string | null
): void {
  const store = useAppStore.getState()
  const compareResult = compare()
  store.openCommitAllDiffs(
    WORKTREE_ID,
    '/work/shared',
    compareResult.summary,
    compareResult.entries,
    COMMIT.subject,
    COMMIT.message,
    { runtimeEnvironmentId, executionHostId: hostId }
  )
  store.openCommitDiff(
    WORKTREE_ID,
    '/work/shared',
    ENTRY,
    {
      commitOid: compareResult.summary.commitOid,
      parentOid: compareResult.summary.parentOid,
      compareRef: compareResult.summary.compareRef,
      baseRef: compareResult.summary.baseRef,
      subject: COMMIT.subject,
      message: COMMIT.message
    },
    'plaintext',
    { preview: false, runtimeEnvironmentId, executionHostId: hostId }
  )
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  mocks.getRuntimeGitCommitCompare.mockReset().mockResolvedValue(compare())
  mocks.toastError.mockReset()
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
})

describe('Git Graph diff page host addressing', () => {
  it('addresses single-file and whole-commit diff pages separately for the same worktree id on two hosts', async () => {
    openCommitDiffPages({ kind: 'local' }, 'local', null)
    openCommitDiffPages({ kind: 'environment', environmentId: 'env-1' }, 'runtime:env-1', 'env-1')

    const files = useAppStore.getState().openFiles
    const ids = files.map((file) => file.id)
    expect(ids).toContain(`${WORKTREE_ID}::diff::commit::p1:c1::file.txt`)
    expect(ids).toContain(`${WORKTREE_ID}::diff::commit::p1:c1::file.txt::owner::env-1`)
    expect(ids).toContain(`${WORKTREE_ID}::all-diffs::commit::c1`)
    expect(ids).toContain(`${WORKTREE_ID}::all-diffs::commit::c1::owner::env-1`)
    expect(new Set(ids).size).toBe(ids.length)

    const localDiff = files.find(
      (file) => file.id === `${WORKTREE_ID}::diff::commit::p1:c1::file.txt`
    )
    const pairedDiff = files.find(
      (file) => file.id === `${WORKTREE_ID}::diff::commit::p1:c1::file.txt::owner::env-1`
    )
    const localAll = files.find((file) => file.id === `${WORKTREE_ID}::all-diffs::commit::c1`)
    const pairedAll = files.find(
      (file) => file.id === `${WORKTREE_ID}::all-diffs::commit::c1::owner::env-1`
    )
    expect(localDiff?.runtimeEnvironmentId).toBeNull()
    expect(localAll?.runtimeEnvironmentId).toBeNull()
    expect(pairedDiff).toMatchObject({ runtimeEnvironmentId: 'env-1', worktreeId: WORKTREE_ID })
    expect(pairedAll).toMatchObject({ runtimeEnvironmentId: 'env-1', worktreeId: WORKTREE_ID })
    expect(pairedDiff?.externalSshTargetId).toBeUndefined()
    expect(pairedAll?.externalSshTargetId).toBeUndefined()
  })

  it('routes the paired SSH commit compare through its environment without an external SSH target marker', async () => {
    const view = render(
      <Probe
        target={{ kind: 'environment', environmentId: 'env-1' }}
        hostId="runtime:env-1"
        runtimeEnvironmentId="env-1"
      />
    )
    await latest!.loadCommitFiles(COMMIT)
    await latest!.openHistoryCommitDiff(COMMIT)
    latest!.openCommitFile(COMMIT, ENTRY)

    expect(mocks.getRuntimeGitCommitCompare).toHaveBeenCalledWith(
      {
        target: { kind: 'environment', environmentId: 'env-1' },
        worktreeId: WORKTREE_ID,
        worktreePath: '/work/shared',
        connectionId: undefined
      },
      COMMIT.id
    )
    const paired = useAppStore.getState().openFiles
    expect(paired).toHaveLength(2)
    for (const file of paired) {
      expect(file.runtimeEnvironmentId).toBe('env-1')
      expect(file.externalSshTargetId).toBeUndefined()
    }
    view.unmount()
  })

  it('opens no diff for a graph whose owning host is unknown', async () => {
    // GitGraphTab passes no path or target once its scope is null.
    render(<Probe target={null} worktreePath={null} />)
    expect(await latest!.loadCommitFiles(COMMIT)).toEqual([])
    await latest!.openHistoryCommitDiff(COMMIT)
    latest!.openCommitFile(COMMIT, ENTRY)

    expect(mocks.getRuntimeGitCommitCompare).not.toHaveBeenCalled()
    expect(useAppStore.getState().openFiles).toEqual([])
  })
})
