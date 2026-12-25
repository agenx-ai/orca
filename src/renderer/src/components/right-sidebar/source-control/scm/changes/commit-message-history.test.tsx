// @vitest-environment happy-dom

import { useCallback, useRef, useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from 'zustand'
import { TooltipProvider } from '@/components/ui/tooltip'
import { retireRemovedWorktreeCommitDrafts } from '@/lib/source-control/drafts/source-control-commit-draft-session'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { ExecutionHostId } from '../../../../../../../shared/execution-host/execution-host'
import type { GitCommitOutcome } from '../../../../../../../shared/host-copy/host-copy'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { CommitArea } from '../../commit/commit-area'
import { CommitMessageComposer } from '../../commit/commit-message-composer'
import { useSourceControlCommitAction } from '../../commit/use-commit-action'
import { TaskFolderMemberReviewContext } from '../../panel/task-folder-member-review-context'
import {
  getWorktreeOperationStore,
  writeWorktreeCommitDraft
} from '../../panel/worktree-operation-store'

import type * as CommitMessageHistoryModule from './commit-message-history'

const commitRuntimeGitMock = vi.fn<(...args: unknown[]) => Promise<GitCommitOutcome>>()
const recordCommitMessageSpy = vi.fn<(repoKey: string, message: string) => void>()

vi.mock('@/runtime/source-control/git/runtime-git-sync-client', () => ({
  commitRuntimeGit: (...args: unknown[]) => commitRuntimeGitMock(...args),
  completeRuntimeGitMerge: vi.fn()
}))

vi.mock('./commit-message-history', async () => {
  const actual = await vi.importActual<typeof CommitMessageHistoryModule>(
    './commit-message-history'
  )
  return {
    ...actual,
    recordCommitMessage: (repoKey: string, message: string) => {
      recordCommitMessageSpy(repoKey, message)
      actual.recordCommitMessage(repoKey, message)
    }
  }
})

import {
  commitHistoryKey,
  readCommitMessageHistory,
  recordCommitMessage
} from './commit-message-history'

const NOOP = (): void => {}
const NOOP_ASYNC = async (): Promise<void> => {}
const trackedWorktrees: { worktreeId: string; hostId: ExecutionHostId }[] = []

let rafCallbacks: FrameRequestCallback[] = []

function flushAnimationFrames(): void {
  const pending = rafCallbacks
  rafCallbacks = []
  for (const callback of pending) {
    callback(0)
  }
}

function CommitFlowHarness({
  worktreeId,
  hostId,
  worktreePath,
  target,
  testId,
  amend = false
}: {
  worktreeId: string
  hostId: ExecutionHostId
  worktreePath: string
  target: RuntimeClientTarget
  testId: string
  amend?: boolean
}): React.JSX.Element {
  const worktree = makeWorktree({
    id: worktreeId,
    repoId: `repo-${worktreeId}`,
    path: worktreePath,
    hostId
  })
  const operationStore = getWorktreeOperationStore(worktreeId, hostId, undefined)
  const draft = useStore(operationStore, (state) => state.draft)
  const isCommitting = useStore(operationStore, (state) => state.isCommitting)
  const commitError = useStore(operationStore, (state) => state.commitError)
  const refreshBranchCompareRef = useRef(NOOP_ASYNC)
  const refreshGitHistoryRef = useRef(NOOP_ASYNC)
  const updateCommitDraft = useCallback(
    (update: string | ((current: string) => string)) => {
      writeWorktreeCommitDraft(operationStore, update)
    },
    [operationStore]
  )
  const { handleCommit } = useSourceControlCommitAction({
    activeRepoTarget: target,
    activeWorktree: worktree,
    activeWorktreeId: worktreeId,
    beginGitBranchCompareRequest: NOOP,
    compareBaseRef: null,
    operationStore,
    refreshActiveGitStatusAfterMutation: NOOP_ASYNC,
    refreshBranchCompareRef,
    refreshGitHistoryRef,
    stagedCount: 1,
    unresolvedConflictCount: 0,
    updateCommitDraft,
    worktreePath
  })

  return (
    <div data-testid={testId}>
      <CommitArea
        worktreeId={worktreeId}
        groupId={worktreeId}
        commitMessage={draft}
        commitHistoryKey={commitHistoryKey(worktree.hostId, worktreeId)}
        commitError={commitError}
        commitFailureRecoveryPrompt={null}
        pushRecovery={null}
        remoteActionError={null}
        isCommitting={isCommitting}
        isFixingCommitFailureWithAI={false}
        isFixingPushFailureWithAI={false}
        sourceControlAiActionsVisible={false}
        aiAgentConfigured={false}
        isGenerating={false}
        generateError={null}
        stagedCount={1}
        hasPartiallyStagedChanges={false}
        hasUnresolvedConflicts={false}
        isRemoteOperationActive={false}
        inFlightRemoteOpKind={null}
        primaryAction={{
          kind: 'commit',
          label: 'Commit',
          disabled: !draft.trim() || isCommitting,
          title: 'Commit'
        }}
        dropdownItems={[]}
        onCommitMessageChange={(value) => updateCommitDraft(value)}
        onGenerate={NOOP}
        onCancelGenerate={NOOP}
        onFixCommitFailureWithAI={() => false}
        onFixPushFailureWithAI={() => false}
        onPrimaryAction={() => {
          void handleCommit(undefined, amend ? { amend: true } : undefined)
        }}
        onDropdownAction={NOOP}
      />
    </div>
  )
}

function ControlledComposer({
  historyKey,
  initialDraft = '',
  testId
}: {
  historyKey: string
  initialDraft?: string
  testId: string
}): React.JSX.Element {
  const [message, setMessage] = useState(initialDraft)
  return (
    <div data-testid={testId}>
      <CommitMessageComposer
        commitMessage={message}
        disabled={false}
        onCommitMessageChange={setMessage}
        describedBy=""
        showGenerate={false}
        isGenerating={false}
        onCancelGenerate={NOOP}
        isGenerateDisabled={false}
        onGenerate={NOOP}
        historyKey={historyKey}
      />
    </div>
  )
}

function getTextarea(containerTestId: string): HTMLTextAreaElement {
  const node = screen.getByTestId(containerTestId).querySelector('textarea')
  if (!(node instanceof HTMLTextAreaElement)) {
    throw new Error(`Expected textarea inside ${containerTestId}`)
  }
  return node
}

function pressHistoryKey(
  textarea: HTMLTextAreaElement,
  key: 'ArrowUp' | 'ArrowDown',
  options: { caret?: number; altKey?: boolean } = {}
): void {
  if (options.caret !== undefined) {
    textarea.setSelectionRange(options.caret, options.caret)
  }
  fireEvent.keyDown(textarea, { key, altKey: options.altKey ?? false })
}

async function submitCommit(containerTestId: string, message: string): Promise<void> {
  const container = screen.getByTestId(containerTestId)
  const textarea = getTextarea(containerTestId)
  fireEvent.change(textarea, { target: { value: message } })
  fireEvent.click(within(container).getByRole('button', { name: 'Commit' }))
  await waitFor(() => {
    expect(textarea.value).toBe('')
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  window.localStorage.clear()
  commitRuntimeGitMock.mockResolvedValue({ success: true })
  rafCallbacks = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    rafCallbacks.push(callback)
    return rafCallbacks.length
  })
})

afterEach(() => {
  cleanup()
  for (const { worktreeId, hostId } of trackedWorktrees) {
    const store = getWorktreeOperationStore(worktreeId, hostId, undefined)
    writeWorktreeCommitDraft(store, '')
    store.setState({ commitError: null, isCommitting: false })
    retireRemovedWorktreeCommitDrafts(worktreeId, hostId)
  }
  trackedWorktrees.length = 0
  rafCallbacks = []
  vi.unstubAllGlobals()
  window.localStorage.clear()
  vi.clearAllMocks()
})

function memberReviewFor(memberRootPath: string, commit: () => Promise<{ success: true }>) {
  return { memberRootPath, commit, push: vi.fn(), refreshAndPush: vi.fn() }
}

describe('Commit message history per repository', () => {
  it('records successful commits through CommitArea and useSourceControlCommitAction per host/worktree and restores caret via rAF', async () => {
    trackedWorktrees.push(
      { worktreeId: 'wt-alpha', hostId: 'local' },
      { worktreeId: 'wt-beta', hostId: 'runtime:env-104' }
    )

    render(
      <TooltipProvider>
        <CommitFlowHarness
          worktreeId="wt-alpha"
          hostId="local"
          worktreePath="/workspace/alpha"
          target={{ kind: 'local' }}
          testId="repo-a"
        />
        <CommitFlowHarness
          worktreeId="wt-beta"
          hostId="runtime:env-104"
          worktreePath="/remote/beta"
          target={{ kind: 'environment', environmentId: 'env-104' }}
          testId="repo-b"
        />
      </TooltipProvider>
    )

    await submitCommit('repo-a', 'feat: alpha first')
    await submitCommit('repo-a', 'fix: alpha second')
    await submitCommit('repo-b', 'feat: beta remote')

    const repoAKey = commitHistoryKey('local', 'wt-alpha')
    const repoBKey = commitHistoryKey('runtime:env-104', 'wt-beta')
    expect(commitRuntimeGitMock).toHaveBeenCalledTimes(3)
    expect(recordCommitMessageSpy).toHaveBeenNthCalledWith(1, repoAKey, 'feat: alpha first')
    expect(recordCommitMessageSpy).toHaveBeenNthCalledWith(2, repoAKey, 'fix: alpha second')
    expect(recordCommitMessageSpy).toHaveBeenNthCalledWith(3, repoBKey, 'feat: beta remote')
    expect(readCommitMessageHistory(repoAKey)).toEqual(['fix: alpha second', 'feat: alpha first'])
    expect(readCommitMessageHistory(repoBKey)).toEqual(['feat: beta remote'])

    // A failed commit RPC must not record history and must keep the draft in the composer.
    commitRuntimeGitMock.mockResolvedValueOnce({ success: false, error: 'pre-commit hook failed' })
    const textareaA = getTextarea('repo-a')
    fireEvent.change(textareaA, { target: { value: 'wip: alpha draft' } })
    fireEvent.click(within(screen.getByTestId('repo-a')).getByRole('button', { name: 'Commit' }))
    await waitFor(() => {
      expect(commitRuntimeGitMock).toHaveBeenCalledTimes(4)
    })
    expect(recordCommitMessageSpy).toHaveBeenCalledTimes(3)
    expect(textareaA.value).toBe('wip: alpha draft')
    flushAnimationFrames()

    // Navigate Repo A history with ArrowUp/ArrowDown and verify rAF caret placement enables chained steps.
    pressHistoryKey(textareaA, 'ArrowUp', { caret: 0 })
    expect(textareaA.value).toBe('fix: alpha second')
    expect(rafCallbacks.length).toBeGreaterThan(0)
    flushAnimationFrames()
    expect(textareaA.selectionStart).toBe(0)
    expect(textareaA.selectionEnd).toBe(0)

    // No manual setSelectionRange: rAF already placed caret at 0 so the next ArrowUp works directly.
    pressHistoryKey(textareaA, 'ArrowUp')
    expect(textareaA.value).toBe('feat: alpha first')
    flushAnimationFrames()
    expect(textareaA.selectionStart).toBe(0)
    expect(textareaA.selectionEnd).toBe(0)

    // Stepping forward with Alt+ArrowDown schedules rAF to place caret at the end of the text.
    pressHistoryKey(textareaA, 'ArrowDown', { altKey: true })
    expect(textareaA.value).toBe('fix: alpha second')
    textareaA.setSelectionRange(0, 0)
    expect(rafCallbacks.length).toBeGreaterThan(0)
    flushAnimationFrames()
    expect(textareaA.selectionStart).toBe('fix: alpha second'.length)
    expect(textareaA.selectionEnd).toBe('fix: alpha second'.length)

    // No manual setSelectionRange: rAF placed caret at the end so plain ArrowDown restores draft.
    pressHistoryKey(textareaA, 'ArrowDown')
    expect(textareaA.value).toBe('wip: alpha draft')
    textareaA.setSelectionRange(0, 0)
    flushAnimationFrames()
    expect(textareaA.selectionStart).toBe('wip: alpha draft'.length)
    expect(textareaA.selectionEnd).toBe('wip: alpha draft'.length)

    // Repo B stays completely isolated from Repo A's history and restores its own draft.
    const textareaB = getTextarea('repo-b')
    fireEvent.change(textareaB, { target: { value: 'wip: beta draft' } })
    pressHistoryKey(textareaB, 'ArrowUp', { caret: 0 })
    expect(textareaB.value).toBe('feat: beta remote')
    flushAnimationFrames()
    expect(textareaB.selectionStart).toBe(0)
    expect(textareaB.selectionEnd).toBe(0)

    pressHistoryKey(textareaB, 'ArrowUp')
    expect(textareaB.value).toBe('feat: beta remote')

    pressHistoryKey(textareaB, 'ArrowDown', { altKey: true })
    expect(textareaB.value).toBe('wip: beta draft')
    textareaB.setSelectionRange(0, 0)
    flushAnimationFrames()
    expect(textareaB.selectionStart).toBe('wip: beta draft'.length)
    expect(textareaB.selectionEnd).toBe('wip: beta draft'.length)
  })

  it('sends a task folder member amend through its reviewed commit, never the plain commit', async () => {
    trackedWorktrees.push({ worktreeId: 'wt-member', hostId: 'local' })
    const reviewedCommit = vi.fn(async () => ({ success: true as const }))
    const memberReview = memberReviewFor('/workspace/member', reviewedCommit)
    render(
      <TooltipProvider>
        <TaskFolderMemberReviewContext.Provider value={memberReview}>
          <CommitFlowHarness
            worktreeId="wt-member"
            hostId="local"
            worktreePath="/workspace/member"
            target={{ kind: 'local' }}
            testId="member"
            amend
          />
        </TaskFolderMemberReviewContext.Provider>
      </TooltipProvider>
    )

    await submitCommit('member', 'reworded')

    expect(reviewedCommit).toHaveBeenCalledExactlyOnceWith('reworded', { amend: true })
    expect(commitRuntimeGitMock).not.toHaveBeenCalled()
  })

  it('isolates histories with the same worktree id on different hosts when switching historyKey', () => {
    const localKey = commitHistoryKey(undefined, 'wt-shared')
    const remoteKey = commitHistoryKey('runtime:env-104', 'wt-shared')
    recordCommitMessage(localKey, 'local commit 1')
    recordCommitMessage(localKey, 'local commit 2')
    recordCommitMessage(remoteKey, 'remote commit 1')

    expect(readCommitMessageHistory(localKey)).toEqual(['local commit 2', 'local commit 1'])
    expect(readCommitMessageHistory(remoteKey)).toEqual(['remote commit 1'])

    const { rerender } = render(
      <TooltipProvider>
        <ControlledComposer historyKey={localKey} initialDraft="draft-local" testId="composer" />
      </TooltipProvider>
    )

    const textarea = getTextarea('composer')
    pressHistoryKey(textarea, 'ArrowUp', { caret: 0 })
    expect(textarea.value).toBe('local commit 2')
    flushAnimationFrames()
    expect(textarea.selectionStart).toBe(0)
    expect(textarea.selectionEnd).toBe(0)

    rerender(
      <TooltipProvider>
        <ControlledComposer historyKey={remoteKey} initialDraft="draft-remote" testId="composer" />
      </TooltipProvider>
    )

    fireEvent.change(textarea, { target: { value: 'draft-remote' } })
    pressHistoryKey(textarea, 'ArrowUp', { caret: 0 })
    expect(textarea.value).toBe('remote commit 1')
    flushAnimationFrames()
    expect(textarea.selectionStart).toBe(0)
    expect(textarea.selectionEnd).toBe(0)

    pressHistoryKey(textarea, 'ArrowUp')
    expect(textarea.value).toBe('remote commit 1')

    pressHistoryKey(textarea, 'ArrowDown', { caret: textarea.value.length })
    expect(textarea.value).toBe('draft-remote')
    textarea.setSelectionRange(0, 0)
    flushAnimationFrames()
    expect(textarea.selectionStart).toBe('draft-remote'.length)
    expect(textarea.selectionEnd).toBe('draft-remote'.length)
  })

  it('deduplicates entries, ignores blank commits, resets after typing, and supports Alt mid-line with rAF caret positioning', () => {
    const repoKey = commitHistoryKey('local', 'wt-edit')
    recordCommitMessage(repoKey, '   ')
    recordCommitMessage(repoKey, 'first')
    recordCommitMessage(repoKey, 'second')
    recordCommitMessage(repoKey, '  first  ')

    expect(readCommitMessageHistory(repoKey)).toEqual(['first', 'second'])

    render(
      <TooltipProvider>
        <ControlledComposer historyKey={repoKey} initialDraft="initial draft" testId="composer" />
      </TooltipProvider>
    )

    const textarea = getTextarea('composer')
    pressHistoryKey(textarea, 'ArrowUp', { caret: 4, altKey: false })
    expect(textarea.value).toBe('initial draft')
    expect(rafCallbacks).toHaveLength(0)

    pressHistoryKey(textarea, 'ArrowUp', { caret: 4, altKey: true })
    expect(textarea.value).toBe('first')
    flushAnimationFrames()
    expect(textarea.selectionStart).toBe(0)
    expect(textarea.selectionEnd).toBe(0)

    fireEvent.change(textarea, { target: { value: 'edited draft' } })
    pressHistoryKey(textarea, 'ArrowUp', { caret: 0 })
    expect(textarea.value).toBe('first')
    flushAnimationFrames()
    expect(textarea.selectionStart).toBe(0)
    expect(textarea.selectionEnd).toBe(0)

    pressHistoryKey(textarea, 'ArrowDown', { caret: textarea.value.length })
    expect(textarea.value).toBe('edited draft')
    textarea.setSelectionRange(0, 0)
    flushAnimationFrames()
    expect(textarea.selectionStart).toBe('edited draft'.length)
    expect(textarea.selectionEnd).toBe('edited draft'.length)
  })
})
