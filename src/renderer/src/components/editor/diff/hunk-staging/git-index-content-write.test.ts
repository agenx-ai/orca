// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type { GitDiffResult } from '../../../../../../shared/git/diff/git-diff-compare-types'
import { ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT } from './git-index-change-event'
import {
  doesGitDiffMatchIndexBaseline,
  verifyGitIndexBaseline,
  writeGitIndexContent
} from './git-index-content-write'

const mocks = vi.hoisted(() => ({
  getDiff: vi.fn(),
  stageContent: vi.fn(),
  unstagePath: vi.fn(),
  readStatus: vi.fn(),
  toastInfo: vi.fn(),
  toastError: vi.fn(),
  showFailureToast: vi.fn()
}))

vi.mock('sonner', () => ({
  toast: { info: mocks.toastInfo, error: mocks.toastError }
}))
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
vi.mock('@/runtime/source-control/git/runtime-git-diff-client', () => ({
  getRuntimeGitDiff: mocks.getDiff
}))
vi.mock('@/runtime/source-control/git/runtime-git-working-tree-client', () => ({
  stageRuntimeGitContent: mocks.stageContent,
  unstageRuntimeGitPath: mocks.unstagePath
}))
vi.mock('@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read', () => ({
  readScmRepoStatus: mocks.readStatus
}))
vi.mock(
  '@/components/right-sidebar/source-control/commit/source-control-entry-failure-toast',
  () => ({
    showSourceControlEntryFailureToast: mocks.showFailureToast
  })
)

const git: RuntimeGitContext = {
  target: { kind: 'local' },
  worktreeId: 'wt-1',
  worktreePath: '/repo'
}

const statusTarget = {
  worktreeId: 'wt-1',
  worktreePath: '/repo',
  connectionId: null,
  executionHostId: 'local' as const,
  gitCopy: null
}

function textDiff(
  originalContent: string,
  modifiedContent: string,
  extra: Partial<Extract<GitDiffResult, { kind: 'text' }>> = {}
): GitDiffResult {
  return {
    kind: 'text',
    originalContent,
    modifiedContent,
    originalIsBinary: false,
    modifiedIsBinary: false,
    ...extra
  }
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset()
  }
  mocks.stageContent.mockResolvedValue(undefined)
  mocks.unstagePath.mockResolvedValue(undefined)
  mocks.readStatus.mockResolvedValue(undefined)
})

describe('doesGitDiffMatchIndexBaseline', () => {
  it('verifies unstaged index content and rejects binary, limited, or failed checkout filter diffs', () => {
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('index\n', 'work\n'), {
        mode: 'unstaged',
        expectedIndexContent: 'index\n'
      })
    ).toBe(true)
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('other\n', 'work\n'), {
        mode: 'unstaged',
        expectedIndexContent: 'index\n'
      })
    ).toBe(false)
    expect(
      doesGitDiffMatchIndexBaseline(
        {
          kind: 'binary',
          originalContent: '',
          modifiedContent: '',
          originalIsBinary: true,
          modifiedIsBinary: false
        },
        { mode: 'unstaged', expectedIndexContent: '' }
      )
    ).toBe(false)
    expect(
      doesGitDiffMatchIndexBaseline(
        textDiff('', '', {
          largeDiffRenderLimit: {
            limited: true,
            reason: 'character-count',
            lineCounts: null,
            characterCount: 7_000_000,
            limits: { maxLinesPerSide: 120_000, maxCombinedCharacters: 6_000_000 }
          }
        }),
        { mode: 'unstaged', expectedIndexContent: '' }
      )
    ).toBe(false)
    expect(
      doesGitDiffMatchIndexBaseline(
        textDiff('raw\n', 'work\n', { originalConversionFailed: true }),
        { mode: 'unstaged', expectedIndexContent: 'raw\n', requireRevertable: true }
      )
    ).toBe(false)
  })

  it('verifies both index and HEAD text on staged diffs', () => {
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('head\n', 'index\n'), {
        mode: 'staged',
        expectedIndexContent: 'index\n',
        expectedHeadContent: 'head\n'
      })
    ).toBe(true)
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('head\n', 'index-2\n'), {
        mode: 'staged',
        expectedIndexContent: 'index\n',
        expectedHeadContent: 'head\n'
      })
    ).toBe(false)
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('head-2\n', 'index\n'), {
        mode: 'staged',
        expectedIndexContent: 'index\n',
        expectedHeadContent: 'head\n'
      })
    ).toBe(false)
  })

  it('distinguishes an empty blob from a missing index or HEAD entry via originalMissing', () => {
    // Tracked empty blob in index vs removed/untracked index entry.
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('', 'work\n', { originalMissing: true }), {
        mode: 'unstaged',
        expectedIndexContent: '',
        expectedOriginalMissing: false
      })
    ).toBe(false)
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('', 'work\n'), {
        mode: 'unstaged',
        expectedIndexContent: '',
        expectedOriginalMissing: true
      })
    ).toBe(false)
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('', 'work\n', { originalMissing: true }), {
        mode: 'unstaged',
        expectedIndexContent: '',
        expectedOriginalMissing: true
      })
    ).toBe(true)

    // Newly staged file (absent in HEAD) vs HEAD moving to a commit containing an empty blob.
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('', 'staged\n'), {
        mode: 'staged',
        expectedIndexContent: 'staged\n',
        expectedHeadContent: '',
        expectedOriginalMissing: true
      })
    ).toBe(false)
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('', 'staged\n', { originalMissing: true }), {
        mode: 'staged',
        expectedIndexContent: 'staged\n',
        expectedHeadContent: '',
        expectedOriginalMissing: false
      })
    ).toBe(false)
    expect(
      doesGitDiffMatchIndexBaseline(textDiff('', 'staged\n', { originalMissing: true }), {
        mode: 'staged',
        expectedIndexContent: 'staged\n',
        expectedHeadContent: '',
        expectedOriginalMissing: true
      })
    ).toBe(true)
  })
})

describe('writeGitIndexContent baseline verification', () => {
  it('writes when the current index still matches the expected baseline', async () => {
    mocks.getDiff.mockResolvedValue(textDiff('a\nb\n', 'a\nB\n'))
    const ok = await writeGitIndexContent({
      git,
      statusTarget,
      relativePath: 'f.ts',
      content: 'a\nB\n',
      operation: 'stage',
      baseline: { mode: 'unstaged', expectedIndexContent: 'a\nb\n' }
    })
    expect(ok).toBe(true)
    expect(mocks.getDiff).toHaveBeenCalledWith(git, { filePath: 'f.ts', staged: false })
    expect(mocks.stageContent).toHaveBeenCalledWith(git, 'f.ts', 'a\nB\n')
  })

  it('refuses to overwrite a moved index, notifies refresh, and does not call stageContent', async () => {
    mocks.getDiff.mockResolvedValue(textDiff('a\nB\nc\n', 'a\nB\nC\n'))
    const events: Event[] = []
    const onIndexChange = (event: Event): void => {
      events.push(event)
    }
    window.addEventListener(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, onIndexChange)
    try {
      const ok = await writeGitIndexContent({
        git,
        statusTarget,
        relativePath: 'f.ts',
        content: 'a\nb\nC\n',
        operation: 'stage',
        baseline: { mode: 'unstaged', expectedIndexContent: 'a\nb\nc\n' }
      })
      expect(ok).toBe(false)
      expect(mocks.stageContent).not.toHaveBeenCalled()
      expect(mocks.unstagePath).not.toHaveBeenCalled()
      expect(mocks.toastInfo).toHaveBeenCalledWith('Index has changed, refreshed.')
      expect(events).toHaveLength(1)
      expect(mocks.readStatus).toHaveBeenCalledWith(statusTarget, { admissionTier: 'interactive' })
    } finally {
      window.removeEventListener(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, onIndexChange)
    }
  })

  it('passes oldPath when verifying a staged rename and aborts if verification fails', async () => {
    mocks.getDiff.mockRejectedValue(new Error('host offline'))
    const ok = await writeGitIndexContent({
      git,
      statusTarget,
      relativePath: 'new.ts',
      content: 'head\n',
      operation: 'unstage',
      baseline: {
        mode: 'staged',
        expectedIndexContent: 'staged\n',
        expectedHeadContent: 'head\n',
        oldPath: 'old.ts'
      }
    })
    expect(ok).toBe(false)
    expect(mocks.getDiff).toHaveBeenCalledWith(git, {
      filePath: 'new.ts',
      staged: true,
      oldPath: 'old.ts'
    })
    expect(mocks.stageContent).not.toHaveBeenCalled()
    expect(mocks.showFailureToast).toHaveBeenCalledOnce()
  })

  it('rejects revert baseline verification when index changed or checkout conversion failed', async () => {
    mocks.getDiff.mockResolvedValue(textDiff('raw\n', 'work\n', { originalConversionFailed: true }))
    const ok = await verifyGitIndexBaseline({
      git,
      statusTarget,
      relativePath: 'asset.lfs',
      operation: 'revert',
      baseline: { mode: 'unstaged', expectedIndexContent: 'raw\n', requireRevertable: true }
    })
    expect(ok).toBe(false)
    expect(mocks.toastInfo).toHaveBeenCalledWith('Index has changed, refreshed.')
  })

  it('refuses a concurrent write to the same path but lets another host or repository write it', async () => {
    let finishFirst: () => void = () => {}
    const firstPending = new Promise<void>((resolve) => {
      finishFirst = resolve
    })
    let firstStarted: () => void = () => {}
    const started = new Promise<void>((resolve) => {
      firstStarted = resolve
    })
    mocks.stageContent.mockImplementationOnce((context: RuntimeGitContext, path: string) => {
      if (context === git && path === 'f.ts') {
        firstStarted()
        return firstPending
      }
      return Promise.resolve()
    })
    const first = writeGitIndexContent({
      git,
      statusTarget,
      relativePath: 'f.ts',
      content: 'same-host\n',
      operation: 'stage'
    })
    await started
    // Same host, repo root, and path through the other mutation entry is refused while in flight.
    const blockedUnstage = await writeGitIndexContent({
      git,
      statusTarget,
      relativePath: 'f.ts',
      content: 'same-host-unstage\n',
      operation: 'unstage',
      unstagePath: true
    })
    expect(blockedUnstage).toBe(false)
    expect(mocks.stageContent).toHaveBeenCalledTimes(1)
    expect(mocks.unstagePath).not.toHaveBeenCalled()

    // Same relative path in another repository on the same host and on another host can write.
    const otherRepoGit: RuntimeGitContext = { ...git, worktreeId: 'wt-2', worktreePath: '/repo-2' }
    const otherHostGit: RuntimeGitContext = {
      ...git,
      target: { kind: 'environment', environmentId: 'env-2' }
    }
    const [otherRepo, otherHost] = await Promise.all([
      writeGitIndexContent({
        git: otherRepoGit,
        statusTarget: null,
        relativePath: 'f.ts',
        content: 'other-repo\n',
        operation: 'stage'
      }),
      writeGitIndexContent({
        git: otherHostGit,
        statusTarget: null,
        relativePath: 'f.ts',
        content: 'other-host\n',
        operation: 'stage'
      })
    ])
    expect(otherRepo).toBe(true)
    expect(otherHost).toBe(true)
    expect(mocks.stageContent).toHaveBeenCalledWith(git, 'f.ts', 'same-host\n')
    expect(mocks.stageContent).toHaveBeenCalledWith(otherRepoGit, 'f.ts', 'other-repo\n')
    expect(mocks.stageContent).toHaveBeenCalledWith(otherHostGit, 'f.ts', 'other-host\n')

    finishFirst()
    expect(await first).toBe(true)
    // Once the first write settles, the same entry can be written again.
    const after = await writeGitIndexContent({
      git,
      statusTarget: null,
      relativePath: 'f.ts',
      content: 'after\n',
      operation: 'stage'
    })
    expect(after).toBe(true)
  })
})
