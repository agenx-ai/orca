// @vitest-environment happy-dom
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { GitDiffResult } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import type { DiffSection } from '../../diff/sections/diff-section-types'
import { stageFileContent } from '../../../../../../main/git/source-control/mutations/stage-content'
import {
  gitIndexEntry,
  notifyEditorGitIndexChange,
  ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT
} from '../../diff/hunk-staging/git-index-change-event'
import { getCombinedDiffFileTreeSectionKey } from '../resolve-changes/combined-diff-section-identity'
import { useCombinedDiffEntrySet } from '../resolve-changes/use-combined-diff-entry-set'
import { readCombinedDiffViewSeed } from '../remember-view/combined-diff-view-seed'
import { useCombinedDiffSectionLoadRegistry } from './combined-diff-section-load-registry'
import { useCombinedDiffSectionLoader } from './use-combined-diff-section-loader'
import { useCombinedDiffSectionRetry } from './use-combined-diff-section-retry'
import { useCombinedDiffSectionRevalidation } from './use-combined-diff-section-revalidation'

vi.mock('./combined-diff-section-connection', () => ({
  acquireCombinedDiffSectionOperation: () => ({
    context: { target: { kind: 'local' }, worktreePath: '/repo' },
    assertCurrent: () => {}
  })
}))

const WORKTREE_ID = 'repo-1::/repo'
const initialAppState = useAppStore.getInitialState()
const before = 'base\n'
const saved = 'base\nfirst\n'
const updated = 'base\nfirst\nsecond\n'

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, stdio: 'pipe', encoding: 'utf-8' }).trim()
}

function gitShow(dir: string, spec: string): string {
  try {
    return execFileSync('git', ['show', spec], { cwd: dir, stdio: 'pipe', encoding: 'utf-8' })
  } catch {
    return ''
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

function indexOid(repo: string): string {
  return git(repo, ['rev-parse', ':review.txt'])
}

function publishStatus(entries: GitStatusEntry[]): void {
  act(() =>
    useAppStore.getState().setGitStatus(WORKTREE_ID, { entries, conflictOperation: 'unknown' })
  )
}

function seedRoute(repo: string): void {
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    repos: [
      {
        id: 'repo-1',
        path: repo,
        displayName: 'Repo',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: 'local'
      }
    ],
    worktreesByRepo: {
      'repo-1': [
        makeWorktree({
          id: WORKTREE_ID,
          repoId: 'repo-1',
          path: repo,
          hostId: 'local'
        })
      ]
    },
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: 'local'
  })
}

function initialSection(entry: GitStatusEntry): DiffSection {
  return {
    path: entry.path,
    status: entry.status,
    area: entry.area,
    key: getCombinedDiffFileTreeSectionKey('uncommitted', entry),
    collapsed: false,
    loading: true,
    dirty: false,
    diffResult: null,
    originalContent: '',
    modifiedContent: '',
    largeDiffRenderLimit: null
  }
}

async function openReview(args: {
  repo: string
  file: ReturnType<typeof makeOpenFile>
  status: GitStatusEntry[]
  read: (args: { filePath: string; staged: boolean }) => Promise<GitDiffResult>
}) {
  vi.stubGlobal('api', { git: { diff: args.read } })
  publishStatus(args.status)
  const { result } = renderHook(() => {
    const [sections, setSections] = useState<DiffSection[]>(() =>
      args.status.map((entry) => initialSection(entry))
    )
    const [, setSectionHeights] = useState<Record<number, number>>({})
    const gitStatusEntries = useAppStore((state) => state.gitStatusByWorktree[args.file.worktreeId])
    const [viewSeed] = useState(() => readCombinedDiffViewSeed(args.file.id, args.file.worktreeId))
    const registry = useCombinedDiffSectionLoadRegistry(sections)
    registry.renderedIndicesRef.current.add(0)
    const entrySet = useCombinedDiffEntrySet({
      file: args.file,
      gitStatusEntries,
      liveBranchEntries: [],
      sectionsRef: registry.sectionsRef,
      viewSeed,
      viewSeedConsumed: viewSeed.unsavedEntries.length === 0
    })
    useCombinedDiffSectionLoader({
      entrySet,
      file: args.file,
      isVisible: true,
      generation: 0,
      registry,
      sectionCount: sections.length,
      setSectionHeights,
      setSections
    })
    const { requestSectionReload } = useCombinedDiffSectionRetry({
      invalidateViewStateCache: () => {},
      registry,
      setSectionHeights,
      setSections
    })
    useCombinedDiffSectionRevalidation({
      file: args.file,
      gitStatusEntries,
      hasUncommittedEntriesSnapshot: entrySet.hasUncommittedEntriesSnapshot,
      registry,
      requestSectionReload,
      sectionIndexByKeyRef: {
        current: new Map(
          entrySet.entries.map((entry, index) => [
            getCombinedDiffFileTreeSectionKey('uncommitted', entry),
            index
          ])
        )
      },
      sectionEntries: entrySet.entries,
      shouldAutoReloadFromGitStatus: entrySet.shouldAutoReloadFromGitStatus,
      treeMode: entrySet.treeMode
    })
    return {
      section: sections[0],
      setDraft(text: string) {
        setSections(([section, ...rest]) => [
          {
            ...section,
            modifiedContent: text,
            dirty: true
          },
          ...rest
        ])
      }
    }
  })
  await act(async () => {})
  return result
}

describe('combined diff index pin and partial stage reload', () => {
  let repo: string
  let read: ReturnType<
    typeof vi.fn<(args: { filePath: string; staged: boolean }) => Promise<GitDiffResult>>
  >
  let unstagedFile: ReturnType<typeof makeOpenFile>
  let stagedFile: ReturnType<typeof makeOpenFile>

  function realRead(args: { filePath: string; staged: boolean }): Promise<GitDiffResult> {
    if (args.staged) {
      return Promise.resolve(
        textDiff(gitShow(repo, `HEAD:${args.filePath}`), gitShow(repo, `:${args.filePath}`))
      )
    }
    return Promise.resolve(
      textDiff(gitShow(repo, `:${args.filePath}`), readFileSync(join(repo, args.filePath), 'utf-8'))
    )
  }

  function statuses(): { staged: GitStatusEntry; unstaged: GitStatusEntry; oid: string } {
    const oid = indexOid(repo)
    return {
      oid,
      staged: { path: 'review.txt', status: 'modified', area: 'staged', indexOid: oid },
      unstaged: { path: 'review.txt', status: 'modified', area: 'unstaged', indexOid: oid }
    }
  }

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'orca-combined-diff-index-'))
    git(repo, ['init', '-q'])
    git(repo, ['config', 'user.email', 'test@example.com'])
    git(repo, ['config', 'user.name', 'Test User'])
    git(repo, ['config', 'core.autocrlf', 'false'])
    writeFileSync(join(repo, 'review.txt'), before)
    git(repo, ['add', '--', 'review.txt'])
    git(repo, ['commit', '-q', '-m', 'initial'])
    seedRoute(repo)
    const oid = indexOid(repo)
    const unstaged: GitStatusEntry = {
      path: 'review.txt',
      status: 'modified',
      area: 'unstaged',
      indexOid: oid
    }
    unstagedFile = makeOpenFile({
      id: 'unstaged-review',
      filePath: repo,
      relativePath: '',
      worktreeId: WORKTREE_ID,
      mode: 'diff',
      diffSource: 'combined-uncommitted',
      combinedAreaFilter: 'unstaged',
      uncommittedEntriesSnapshot: [unstaged]
    })
    stagedFile = makeOpenFile({
      id: 'staged-review',
      filePath: repo,
      relativePath: '',
      worktreeId: WORKTREE_ID,
      mode: 'diff',
      diffSource: 'combined-uncommitted',
      combinedAreaFilter: 'staged',
      uncommittedEntriesSnapshot: [{ ...unstaged, area: 'staged' }]
    })
    read = vi.fn(realRead)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    useAppStore.setState(initialAppState, true)
    rmSync(repo, { recursive: true, force: true })
  })

  it('keeps a draft and refreshes the index side after a real partial stage, ignoring another host', async () => {
    writeFileSync(join(repo, 'review.txt'), updated)
    const initial = statuses()
    const review = await openReview({
      repo,
      file: unstagedFile,
      status: [initial.unstaged],
      read
    })
    await vi.waitFor(() => {
      expect(review.current.section.loading).toBe(false)
    })
    expect(review.current.section.originalContent).toBe(before)
    expect(review.current.section.modifiedContent).toBe(updated)

    await act(async () => review.current.setDraft('draft user edit\n'))
    await stageFileContent(repo, 'review.txt', saved)
    const partlyStaged = statuses()
    expect(partlyStaged.oid).not.toBe(initial.oid)
    publishStatus([partlyStaged.staged, partlyStaged.unstaged])

    await vi.waitFor(() => {
      expect(review.current.section.originalContent).toBe(saved)
    })
    expect(review.current.section.modifiedContent).toBe('draft user edit\n')
    expect(review.current.section.dirty).toBe(true)
    const readsAfterStatus = read.mock.calls.length

    act(() => {
      notifyEditorGitIndexChange(
        gitIndexEntry(
          { target: { kind: 'local' }, worktreeId: WORKTREE_ID, worktreePath: repo },
          'review.txt'
        )
      )
    })
    await vi.waitFor(() => {
      expect(read.mock.calls.length).toBeGreaterThan(readsAfterStatus)
    })
    expect(review.current.section.modifiedContent).toBe('draft user edit\n')
    expect(review.current.section.dirty).toBe(true)

    read.mockClear()
    act(() => {
      window.dispatchEvent(
        new CustomEvent(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, {
          detail: {
            executionHostId: 'runtime:env-1',
            worktreePath: repo,
            relativePath: 'review.txt'
          }
        })
      )
    })
    await act(async () => {})
    expect(read).not.toHaveBeenCalled()
  })

  it('discards a staged reload that resolves after a real commit removes the pinned index oid', async () => {
    writeFileSync(join(repo, 'review.txt'), saved)
    git(repo, ['add', '--', 'review.txt'])
    const baseStatus = statuses()
    const review = await openReview({
      repo,
      file: stagedFile,
      status: [baseStatus.staged],
      read
    })
    await vi.waitFor(() => {
      expect(review.current.section.loading).toBe(false)
    })
    expect(review.current.section).toMatchObject({
      originalContent: before,
      modifiedContent: saved
    })

    const refresh = Promise.withResolvers<GitDiffResult>()
    let refreshStarted = false
    read.mockImplementation((args) => {
      if (refreshStarted) {
        return refresh.promise
      }
      return realRead(args)
    })
    writeFileSync(join(repo, 'review.txt'), updated)
    git(repo, ['add', '--', 'review.txt'])
    const nextStatus = statuses()
    refreshStarted = true
    publishStatus([nextStatus.staged])
    await vi.waitFor(() => {
      expect(read.mock.calls.length).toBeGreaterThanOrEqual(2)
    })

    const stale = textDiff(before, updated)
    git(repo, ['commit', '-q', '-m', 'external commit'])
    publishStatus([])
    await act(async () => refresh.resolve(stale))
    await act(async () => {})

    expect(review.current.section.modifiedContent).toBe(saved)
    expect(review.current.section.originalContent).toBe(before)
  })

  it('discards a staged reload that resolves after a real unstage changes the pinned index oid', async () => {
    writeFileSync(join(repo, 'review.txt'), saved)
    git(repo, ['add', '--', 'review.txt'])
    const baseStatus = statuses()
    const review = await openReview({
      repo,
      file: stagedFile,
      status: [baseStatus.staged],
      read
    })
    await vi.waitFor(() => {
      expect(review.current.section.loading).toBe(false)
    })
    expect(review.current.section.modifiedContent).toBe(saved)

    const refresh = Promise.withResolvers<GitDiffResult>()
    let refreshStarted = false
    read.mockImplementation((args) => {
      if (refreshStarted) {
        return refresh.promise
      }
      return realRead(args)
    })
    writeFileSync(join(repo, 'review.txt'), updated)
    git(repo, ['add', '--', 'review.txt'])
    const nextStatus = statuses()
    refreshStarted = true
    publishStatus([nextStatus.staged])
    await vi.waitFor(() => {
      expect(read.mock.calls.length).toBeGreaterThanOrEqual(2)
    })

    const stale = textDiff(before, updated)
    git(repo, ['reset', '-q', 'HEAD', '--', 'review.txt'])
    const unstagedStatus = statuses()
    publishStatus([unstagedStatus.unstaged])
    await act(async () => refresh.resolve(stale))
    await act(async () => {})

    expect(review.current.section.modifiedContent).toBe(saved)
    expect(review.current.section.originalContent).toBe(before)
  })
})
