// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RuntimeGitStatusClient from '@/runtime/source-control/git/runtime-git-status-client'
import type * as RuntimeGitDiffClient from '@/runtime/source-control/git/runtime-git-diff-client'
import type * as LayoutApplySendModule from '@/runtime/workspace-layout/commands/layout-apply-send'
import type {
  GitHistoryItem,
  GitHistoryOptions,
  GitHistoryResult
} from '../../../../../shared/git/history/git-history-types'
import type {
  GitCommitCompareResult,
  GitDiffResult
} from '../../../../../shared/git/diff/git-diff-compare-types'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { Tab, TabGroup } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { useAppStore } from '@/store/index'
import { EditorDiffRevisionControls } from './EditorRevisionNavigation'
import { findNewerRevision, findNewerRevisionOnAncestryPath } from './file-revision-navigation'
import { useEditorPanelContentState } from '../loading/useEditorPanelContentState'

const mocks = vi.hoisted(() => ({
  getRuntimeGitHistory: vi.fn(),
  getRuntimeGitCommitCompare: vi.fn(),
  getRuntimeGitDiff: vi.fn(),
  getRuntimeGitCommitDiff: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-status-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitStatusClient>()
  return { ...actual, getRuntimeGitHistory: mocks.getRuntimeGitHistory }
})
vi.mock('@/runtime/source-control/git/runtime-git-diff-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitDiffClient>()
  return {
    ...actual,
    getRuntimeGitCommitCompare: mocks.getRuntimeGitCommitCompare,
    getRuntimeGitDiff: mocks.getRuntimeGitDiff,
    getRuntimeGitCommitDiff: mocks.getRuntimeGitCommitDiff
  }
})
vi.mock('@/runtime/workspace-layout/commands/layout-apply-send', async (importOriginal) => {
  const actual = await importOriginal<typeof LayoutApplySendModule>()
  return {
    ...actual,
    sendLayoutApply: (
      _state: unknown,
      _worktreeId: string,
      _command: unknown,
      handlers: { asToday: () => void }
    ): boolean => {
      handlers.asToday()
      return true
    }
  }
})

const REPO_ID = 'repo-1'
const WORKTREE_ID = 'repo-1::/repo'
const WORKTREE_PATH = '/repo'
const GROUP_LEFT = 'group-left'
const initialAppState = useAppStore.getInitialState()

function historyItem(id: string, subject = id): GitHistoryItem {
  return { id, parentIds: [], subject, message: subject }
}

function historyResult(
  options: GitHistoryOptions & { wakeWslDistro?: boolean },
  items: GitHistoryItem[],
  extra: Partial<GitHistoryResult> = {}
): GitHistoryResult {
  return {
    items,
    hasIncomingChanges: false,
    hasOutgoingChanges: false,
    hasMore: false,
    limit: options.limit ?? 1,
    skip: options.skip ?? 0,
    currentRef: { id: 'main', name: 'main', revision: extra.currentRef?.revision ?? 'head-oid' },
    ...extra
  }
}

function commitDiffFile(args: {
  id: string
  path: string
  commitOid: string
  parentOid?: string | null
  oldPath?: string
}): OpenFile {
  return {
    id: args.id,
    filePath: `${WORKTREE_PATH}/${args.path}`,
    relativePath: args.path,
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    mode: 'diff',
    diffSource: 'commit',
    commitCompare: {
      commitOid: args.commitOid,
      parentOid: args.parentOid ?? null,
      compareRef: args.commitOid,
      baseRef: args.parentOid ?? 'empty tree',
      compareVersion: args.commitOid
    },
    branchOldPath: args.oldPath,
    isDirty: false
  }
}

function seedStore(args: { file: OpenFile; head: string; statuses?: GitStatusEntry[] }): void {
  const tab: Tab = {
    id: 'view-1',
    entityId: args.file.id,
    groupId: GROUP_LEFT,
    worktreeId: WORKTREE_ID,
    contentType: 'editor',
    label: args.file.relativePath,
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1
  }
  const group: TabGroup = {
    id: GROUP_LEFT,
    worktreeId: WORKTREE_ID,
    activeTabId: tab.id,
    tabOrder: [tab.id]
  }
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    repos: [
      {
        id: REPO_ID,
        path: WORKTREE_PATH,
        displayName: 'Repo',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: 'local'
      }
    ],
    worktreesByRepo: {
      [REPO_ID]: [
        makeWorktree({
          id: WORKTREE_ID,
          repoId: REPO_ID,
          path: WORKTREE_PATH,
          hostId: 'local'
        })
      ]
    },
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: 'local',
    activeGroupIdByWorktree: { [WORKTREE_ID]: GROUP_LEFT },
    groupsByWorktree: { [WORKTREE_ID]: [group] },
    unifiedTabsByWorktree: { [WORKTREE_ID]: [tab] },
    openFiles: [args.file],
    activeFileId: args.file.id,
    activeFileIdByWorktree: { [WORKTREE_ID]: args.file.id },
    gitStatusByWorktree: { [WORKTREE_ID]: args.statuses ?? [] },
    gitStatusHeadByWorktree: { [WORKTREE_ID]: args.head }
  })
}

function compareResult(args: {
  commitOid: string
  parentOid: string | null
  entry: GitCommitCompareResult['entries'][number]
}): GitCommitCompareResult {
  return {
    summary: {
      commitOid: args.commitOid,
      parentOid: args.parentOid,
      compareRef: args.commitOid,
      baseRef: args.parentOid ?? 'empty tree',
      changedFiles: 1,
      status: 'ready'
    },
    entries: [args.entry]
  }
}

function textDiff(originalContent: string, modifiedContent: string): GitDiffResult {
  return {
    kind: 'text',
    originalContent,
    modifiedContent,
    originalIsBinary: false,
    modifiedIsBinary: false
  }
}

function RevisionNavigationHarness() {
  const activeFileId = useAppStore((state) => state.activeFileId)
  const activeFile = useAppStore(
    (state) => state.openFiles.find((file) => file.id === state.activeFileId) ?? null
  )
  const openFiles = useAppStore((state) => state.openFiles)
  const editorViewMode = useAppStore((state) => state.editorViewMode)
  const gitStatusEntries = useAppStore((state) => state.gitStatusByWorktree[WORKTREE_ID])
  const activeFileIdByWorktree = useAppStore(
    (state) => state.activeFileIdByWorktree[WORKTREE_ID] ?? null
  )
  const activeTab = useAppStore((state) => {
    const tabs = state.unifiedTabsByWorktree?.[WORKTREE_ID] ?? []
    const groupId = state.activeGroupIdByWorktree?.[WORKTREE_ID]
    const group = state.groupsByWorktree?.[WORKTREE_ID]?.find((entry) => entry.id === groupId)
    return (
      tabs.find((tab) => tab.id === group?.activeTabId) ??
      tabs.find((tab) => tab.entityId === state.activeFileId) ??
      null
    )
  })
  const { diffContents } = useEditorPanelContentState({
    activeFile,
    isChangesMode: false,
    openFiles,
    gitStatusEntries,
    editorViewMode
  })
  const diff = activeFile ? diffContents[activeFile.id] : undefined
  return (
    <>
      {activeFile && activeTab ? (
        <EditorDiffRevisionControls file={activeFile} viewStateId={activeTab.id} />
      ) : null}
      <output data-testid="active-state">
        {JSON.stringify({
          activeFileId,
          activeFileIdByWorktree,
          activeTabId: activeTab?.id ?? null,
          activeTabEntityId: activeTab?.entityId ?? null,
          file: activeFile
            ? {
                id: activeFile.id,
                filePath: activeFile.filePath,
                relativePath: activeFile.relativePath,
                worktreeId: activeFile.worktreeId,
                mode: activeFile.mode,
                diffSource: activeFile.diffSource ?? null,
                branchOldPath: activeFile.branchOldPath ?? null,
                commitCompare: activeFile.commitCompare ?? null
              }
            : null
        })}
      </output>
      <output data-testid="active-diff">
        {JSON.stringify(
          diff
            ? {
                kind: diff.kind,
                originalContent: diff.kind === 'text' ? diff.originalContent : null,
                modifiedContent: diff.kind === 'text' ? diff.modifiedContent : null,
                isStale: diff.isStale ?? false
              }
            : null
        )}
      </output>
    </>
  )
}

function activeState(): {
  activeFileId: string | null
  activeFileIdByWorktree: string | null
  activeTabId: string | null
  activeTabEntityId: string | null
  file: {
    id: string
    filePath: string
    relativePath: string
    worktreeId: string
    mode: string
    diffSource: string | null
    branchOldPath: string | null
    commitCompare: Record<string, unknown> | null
  } | null
} {
  return JSON.parse(screen.getByTestId('active-state').textContent ?? 'null')
}

function activeDiff(): {
  kind: string
  originalContent: string | null
  modifiedContent: string | null
  isStale: boolean
} | null {
  return JSON.parse(screen.getByTestId('active-diff').textContent ?? 'null')
}

async function clickRevisionButton(name: string): Promise<void> {
  const button = await screen.findByRole('button', { name })
  await waitFor(() => {
    expect(button.getAttribute('aria-disabled')).toBeNull()
  })
  fireEvent.click(button)
}

async function expectActiveDiff(args: {
  diffSource: string | null
  branchOldPath: string | null
  originalContent: string
  modifiedContent: string
}): Promise<void> {
  await waitFor(() => {
    const state = activeState()
    expect(state.file).toMatchObject({
      relativePath: 'src/new.ts',
      worktreeId: WORKTREE_ID,
      mode: 'diff',
      diffSource: args.diffSource,
      branchOldPath: args.branchOldPath
    })
    expect(state.activeFileId).toBe(state.file?.id)
    expect(state.activeFileIdByWorktree).toBe(state.file?.id)
    expect(state.activeTabEntityId).toBe(state.file?.id)
    expect(activeDiff()).toMatchObject({
      kind: 'text',
      originalContent: args.originalContent,
      modifiedContent: args.modifiedContent,
      isStale: false
    })
  })
}

beforeEach(() => {
  mocks.getRuntimeGitHistory.mockReset()
  mocks.getRuntimeGitCommitCompare.mockReset()
  mocks.getRuntimeGitDiff.mockReset()
  mocks.getRuntimeGitCommitDiff.mockReset()
  useAppStore.setState(initialAppState, true)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialAppState, true)
  vi.clearAllMocks()
})

describe('single-file diff revision chain', () => {
  it('clicks next and previous through newest commit, renamed staged diff, and unstaged diff with each opened source', async () => {
    const HEAD = 'c-file-0001'
    const PARENT = 'b-file-0001'
    const staged: GitStatusEntry = {
      path: 'src/new.ts',
      oldPath: 'src/old.ts',
      status: 'renamed',
      area: 'staged'
    }
    const unstaged: GitStatusEntry = {
      path: 'src/new.ts',
      status: 'modified',
      area: 'unstaged'
    }
    const file = commitDiffFile({
      id: 'commit-diff-0001',
      path: 'src/new.ts',
      commitOid: HEAD,
      parentOid: PARENT
    })
    seedStore({ file, head: HEAD, statuses: [staged, unstaged] })
    const commitDiffCalls: {
      git: unknown
      args: Record<string, unknown>
      options: unknown
    }[] = []
    const workingDiffCalls: {
      git: unknown
      args: Record<string, unknown>
      options: unknown
    }[] = []
    mocks.getRuntimeGitHistory.mockImplementation((_git: unknown, options: GitHistoryOptions) => {
      if (options.ancestryPath) {
        return Promise.resolve(
          historyResult(options, [], { currentRef: { id: 'main', name: 'main', revision: HEAD } })
        )
      }
      if (Array.isArray(options.refs) && options.refs[0] === PARENT && options.limit === 1) {
        return Promise.resolve(historyResult(options, [historyItem(PARENT, 'parent commit')]))
      }
      if (options.path === 'src/old.ts' && options.limit === 1) {
        return Promise.resolve(historyResult(options, [historyItem(HEAD, 'rename old to new')]))
      }
      return Promise.resolve(historyResult(options, []))
    })
    mocks.getRuntimeGitCommitCompare.mockResolvedValue(
      compareResult({
        commitOid: HEAD,
        parentOid: PARENT,
        entry: { path: 'src/new.ts', oldPath: 'src/old.ts', status: 'renamed' }
      })
    )
    mocks.getRuntimeGitCommitDiff.mockImplementation(
      async (git: unknown, args: Record<string, unknown>, options: unknown) => {
        commitDiffCalls.push({ git, args, options })
        return textDiff('commit HEAD original src/new.ts', 'commit HEAD modified src/new.ts')
      }
    )
    mocks.getRuntimeGitDiff.mockImplementation(
      async (git: unknown, args: Record<string, unknown>, options: unknown) => {
        workingDiffCalls.push({ git, args, options })
        if (args.staged === true) {
          return textDiff('staged HEAD original src/old.ts', 'staged index modified src/new.ts')
        }
        return textDiff(
          'unstaged index original src/new.ts',
          'unstaged working modified src/new.ts'
        )
      }
    )

    render(<RevisionNavigationHarness />)

    await expectActiveDiff({
      diffSource: 'commit',
      branchOldPath: null,
      originalContent: 'commit HEAD original src/new.ts',
      modifiedContent: 'commit HEAD modified src/new.ts'
    })
    expect(activeState().file?.commitCompare).toMatchObject({
      commitOid: HEAD,
      parentOid: PARENT
    })
    expect(commitDiffCalls).toHaveLength(1)
    expect(commitDiffCalls[0]?.git).toMatchObject({
      target: { kind: 'local' },
      worktreeId: WORKTREE_ID,
      worktreePath: WORKTREE_PATH
    })
    expect(commitDiffCalls[0]?.args).toMatchObject({
      commitOid: HEAD,
      parentOid: PARENT,
      filePath: 'src/new.ts'
    })
    expect(commitDiffCalls[0]?.args.oldPath).toBeUndefined()

    await clickRevisionButton('Open Changes with Next Revision')
    await expectActiveDiff({
      diffSource: 'staged',
      branchOldPath: 'src/old.ts',
      originalContent: 'staged HEAD original src/old.ts',
      modifiedContent: 'staged index modified src/new.ts'
    })
    expect(workingDiffCalls).toHaveLength(1)
    expect(workingDiffCalls[0]?.git).toMatchObject({
      target: { kind: 'local' },
      worktreeId: WORKTREE_ID,
      worktreePath: WORKTREE_PATH
    })
    expect(workingDiffCalls[0]?.args).toMatchObject({
      filePath: 'src/new.ts',
      staged: true,
      oldPath: 'src/old.ts'
    })

    await clickRevisionButton('Open Changes with Next Revision')
    await expectActiveDiff({
      diffSource: 'unstaged',
      branchOldPath: null,
      originalContent: 'unstaged index original src/new.ts',
      modifiedContent: 'unstaged working modified src/new.ts'
    })
    const unstagedCall = workingDiffCalls.at(-1)
    expect(unstagedCall?.args).toMatchObject({
      filePath: 'src/new.ts',
      staged: false,
      compareAgainstHead: false
    })
    expect(unstagedCall?.args.oldPath).toBeUndefined()

    await clickRevisionButton('Open Changes with Previous Revision')
    await expectActiveDiff({
      diffSource: 'staged',
      branchOldPath: 'src/old.ts',
      originalContent: 'staged HEAD original src/old.ts',
      modifiedContent: 'staged index modified src/new.ts'
    })

    await clickRevisionButton('Open Changes with Previous Revision')
    await expectActiveDiff({
      diffSource: 'commit',
      branchOldPath: 'src/old.ts',
      originalContent: 'commit HEAD original src/new.ts',
      modifiedContent: 'commit HEAD modified src/new.ts'
    })
    expect(activeState().file?.commitCompare).toMatchObject({
      commitOid: HEAD,
      parentOid: PARENT
    })
    const reopenedCommitCall = commitDiffCalls.at(-1)
    expect(reopenedCommitCall?.args).toMatchObject({
      commitOid: HEAD,
      parentOid: PARENT,
      filePath: 'src/new.ts',
      oldPath: 'src/old.ts'
    })
    expect(mocks.getRuntimeGitCommitCompare).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { kind: 'local' },
        worktreeId: WORKTREE_ID,
        worktreePath: WORKTREE_PATH
      }),
      HEAD
    )
  })
})

describe('revision history source and disabled reasons', () => {
  it('starts the previous revision query from the parent commit, not HEAD', async () => {
    const HEAD = 'c-parent-0002'
    const PARENT = 'b-parent-0002'
    const file = commitDiffFile({
      id: 'commit-diff-0002',
      path: 'src/parent-check.ts',
      commitOid: HEAD,
      parentOid: PARENT
    })
    seedStore({ file, head: HEAD })
    mocks.getRuntimeGitHistory.mockImplementation((_git: unknown, options: GitHistoryOptions) => {
      if (options.ancestryPath) {
        return Promise.resolve(
          historyResult(options, [], { currentRef: { id: 'main', name: 'main', revision: HEAD } })
        )
      }
      return Promise.resolve(historyResult(options, [historyItem(PARENT)]))
    })

    render(<EditorDiffRevisionControls file={file} viewStateId="view-1" />)
    await waitFor(() => {
      expect(mocks.getRuntimeGitHistory).toHaveBeenCalled()
    })

    const previousCall = mocks.getRuntimeGitHistory.mock.calls.find(
      (call) => call[1]?.limit === 1 && Array.isArray(call[1]?.refs)
    )
    expect(previousCall?.[1]).toEqual({
      refs: [PARENT],
      path: 'src/parent-check.ts',
      follow: true,
      limit: 1
    })
    expect(
      mocks.getRuntimeGitHistory.mock.calls.some(
        (call) => call[1]?.limit === 1 && call[1]?.refs === undefined
      )
    ).toBe(false)
  })

  it('keeps reading the ancestry path from the HEAD snapshot pinned on page zero even when HEAD moves', async () => {
    const git = {
      target: { kind: 'local' as const },
      worktreeId: WORKTREE_ID,
      worktreePath: WORKTREE_PATH
    }
    const commitOid = 'c-pinned-0003'
    const newer = historyItem('d-pinned-0003')
    const seenOptions: GitHistoryOptions[] = []
    mocks.getRuntimeGitHistory.mockImplementation((_git: unknown, options: GitHistoryOptions) => {
      seenOptions.push(options)
      if ((options.skip ?? 0) === 0) {
        return Promise.resolve(
          historyResult(options, [newer], {
            hasMore: true,
            skip: 0,
            currentRef: { id: 'main', name: 'main', revision: 'head-snapshot-1' }
          })
        )
      }
      return Promise.resolve(
        historyResult(options, [historyItem(commitOid)], {
          hasMore: false,
          skip: options.skip,
          currentRef: { id: 'main', name: 'main', revision: 'head-moved-2' }
        })
      )
    })

    const result = await findNewerRevisionOnAncestryPath(
      git,
      { commitOid, path: 'src/pinned.ts' },
      true
    )

    expect(result.head).toBe('head-snapshot-1')
    expect(result.value).toEqual({
      kind: 'revision',
      revision: { item: historyItem(commitOid), path: 'src/pinned.ts' }
    })
    expect(mocks.getRuntimeGitHistory).toHaveBeenCalledTimes(2)
    const firstOptions = seenOptions[0]
    const secondOptions = seenOptions[1]
    expect(firstOptions?.refs).toBe('head')
    expect(secondOptions?.refs).toEqual(['head-snapshot-1'])
    expect(secondOptions?.skip).toBeGreaterThan(0)
  })

  it('keeps the history token pinned for the non-ancestry newer revision scan', async () => {
    const git = {
      target: { kind: 'local' as const },
      worktreeId: WORKTREE_ID,
      worktreePath: WORKTREE_PATH
    }
    const commitOid = 'c-token-0004'
    const newest = historyItem('e-token-0004')
    const seenOptions: GitHistoryOptions[] = []
    mocks.getRuntimeGitHistory.mockImplementation((_git: unknown, options: GitHistoryOptions) => {
      seenOptions.push(options)
      if ((options.skip ?? 0) === 0) {
        return Promise.resolve(
          historyResult(options, [historyItem('newer-extra-0004'), newest], {
            hasMore: true,
            skip: 0,
            historyToken: 'token-1',
            currentRef: { id: 'main', name: 'main', revision: 'head-token-1' }
          })
        )
      }
      return Promise.resolve(
        historyResult(options, [historyItem('newer-extra-0004'), newest, historyItem(commitOid)], {
          hasMore: false,
          skip: options.skip,
          historyToken: 'token-1',
          currentRef: { id: 'main', name: 'main', revision: 'head-token-1' }
        })
      )
    })

    const result = await findNewerRevision(git, { commitOid, path: 'src/token.ts' }, true)

    expect(result.value).toEqual({
      kind: 'revision',
      revision: { item: newest, path: 'src/token.ts' }
    })
    const secondOptions = seenOptions[1]
    expect(secondOptions?.historyToken).toBe('token-1')
    expect(secondOptions?.refs).toBe('head')
  })

  it('explains the history cap, off-branch commit, read failure, and ends on disabled buttons', async () => {
    const fileCap = commitDiffFile({
      id: 'commit-diff-0005-cap',
      path: 'src/cap.ts',
      commitOid: 'c-reason-cap',
      parentOid: 'b-reason-cap'
    })
    seedStore({ file: fileCap, head: 'c-reason-cap' })
    mocks.getRuntimeGitHistory.mockImplementation((_git: unknown, options: GitHistoryOptions) => {
      if (options.ancestryPath) {
        return Promise.resolve(
          historyResult(options, [], {
            historyChanged: true,
            currentRef: { id: 'main', name: 'main', revision: 'c-reason-cap' }
          })
        )
      }
      return Promise.resolve(historyResult(options, []))
    })
    render(<EditorDiffRevisionControls file={fileCap} viewStateId="view-1" />)
    await waitFor(() => {
      expect(
        screen
          .getByRole('button', { name: 'Open Changes with Next Revision' })
          .getAttribute('aria-description')
      ).toBe("Can't tell: the file's history is too long to search")
    })
    cleanup()

    const fileOffBranch = commitDiffFile({
      id: 'commit-diff-0005-off',
      path: 'src/off.ts',
      commitOid: 'c-reason-off',
      parentOid: 'b-reason-off'
    })
    seedStore({ file: fileOffBranch, head: 'c-reason-off' })
    mocks.getRuntimeGitHistory.mockImplementation((_git: unknown, options: GitHistoryOptions) => {
      if (options.ancestryPath) {
        return Promise.resolve(
          historyResult(options, [], {
            currentRef: { id: 'main', name: 'main', revision: 'head-other' }
          })
        )
      }
      return Promise.resolve(historyResult(options, []))
    })
    render(<EditorDiffRevisionControls file={fileOffBranch} viewStateId="view-1" />)
    await waitFor(() => {
      expect(
        screen
          .getByRole('button', { name: 'Open Changes with Next Revision' })
          .getAttribute('aria-description')
      ).toBe("This commit isn't in the current branch's history")
    })
    cleanup()

    const fileFailed = commitDiffFile({
      id: 'commit-diff-0005-fail',
      path: 'src/fail.ts',
      commitOid: 'c-reason-fail',
      parentOid: 'b-reason-fail'
    })
    seedStore({ file: fileFailed, head: 'c-reason-fail' })
    mocks.getRuntimeGitHistory.mockImplementation((_git: unknown, options: GitHistoryOptions) => {
      if (options.ancestryPath) {
        return Promise.reject(new Error('history unavailable'))
      }
      return Promise.resolve(historyResult(options, []))
    })
    render(<EditorDiffRevisionControls file={fileFailed} viewStateId="view-1" />)
    await waitFor(() => {
      expect(
        screen
          .getByRole('button', { name: 'Open Changes with Next Revision' })
          .getAttribute('aria-description')
      ).toBe("Couldn't read the file's history")
    })
    expect(
      screen
        .getByRole('button', { name: 'Open Changes with Previous Revision' })
        .getAttribute('aria-description')
    ).toBe('No previous revision')
    cleanup()

    const fileEnd = commitDiffFile({
      id: 'commit-diff-0005-end',
      path: 'src/end.ts',
      commitOid: 'c-reason-end',
      parentOid: null
    })
    seedStore({ file: fileEnd, head: 'c-reason-end' })
    mocks.getRuntimeGitHistory.mockImplementation((_git: unknown, options: GitHistoryOptions) =>
      Promise.resolve(
        historyResult(options, [], {
          currentRef: { id: 'main', name: 'main', revision: 'c-reason-end' }
        })
      )
    )
    render(<EditorDiffRevisionControls file={fileEnd} viewStateId="view-1" />)
    await waitFor(() => {
      expect(
        screen
          .getByRole('button', { name: 'Open Changes with Next Revision' })
          .getAttribute('aria-description')
      ).toBe('No next revision')
    })
    expect(
      screen
        .getByRole('button', { name: 'Open Changes with Previous Revision' })
        .getAttribute('aria-description')
    ).toBe('No previous revision')
  })
})
