import { describe, expect, it } from 'vitest'
import type { WorktreeFileChangeEventDetail } from '@/runtime/files/watching/worktree-file-change-event'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { createLinkedWorktreeGitSelector } from '../../../../../shared/git/worktrees/git-linked-worktree-selector'
import { getEditorHeaderOpenFileState } from './header/editor-header'
import { shouldRecheckDiffWorktreeFileExists } from './use-diff-worktree-file-exists'

function detail(
  events: WorktreeFileChangeEventDetail['payload']['events'],
  options: {
    worktreePath?: string
    runtimeEnvironmentId?: string | null
    resync?: true
  } = {}
): WorktreeFileChangeEventDetail {
  return {
    runtimeEnvironmentId: options.runtimeEnvironmentId ?? null,
    payload: {
      worktreePath: options.worktreePath ?? '/repo',
      events,
      ...(options.resync ? { resync: true } : {})
    }
  }
}

describe('shouldRecheckDiffWorktreeFileExists', () => {
  const file = { filePath: '/repo/src/app.ts', runtimeEnvironmentId: null }

  it('matches delete, create, rename (new or old path), and ancestor directory mutations', () => {
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([{ kind: 'delete', absolutePath: '/repo/src/app.ts' }])
      )
    ).toBe(true)
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([{ kind: 'create', absolutePath: '/repo/src/app.ts' }])
      )
    ).toBe(true)
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([
          {
            kind: 'rename',
            oldAbsolutePath: '/repo/src/app.ts',
            absolutePath: '/repo/src/other.ts'
          }
        ])
      )
    ).toBe(true)
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([{ kind: 'delete', absolutePath: '/repo/src' }])
      )
    ).toBe(true)
  })

  it('rechecks on update events matching the target path (e.g. coalesced delete+recreate)', () => {
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([{ kind: 'update', absolutePath: '/repo/src/app.ts' }])
      )
    ).toBe(true)
    expect(
      shouldRecheckDiffWorktreeFileExists(
        { filePath: 'C:\\Repo\\Src\\App.ts', runtimeEnvironmentId: null },
        detail([{ kind: 'update', absolutePath: 'c:/repo/src/app.ts' }], {
          worktreePath: 'C:\\Repo'
        })
      )
    ).toBe(true)
  })

  it('ignores updates on other or ancestor paths, unrelated mutations, and events from other runtime hosts', () => {
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([{ kind: 'update', absolutePath: '/repo/src/other.ts' }])
      )
    ).toBe(false)
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([{ kind: 'update', absolutePath: '/repo/src' }])
      )
    ).toBe(false)
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([{ kind: 'delete', absolutePath: '/repo/src/app.ts.bak' }])
      )
    ).toBe(false)
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([{ kind: 'delete', absolutePath: '/repo/src/app.ts' }], {
          runtimeEnvironmentId: 'env-remote'
        })
      )
    ).toBe(false)
  })

  it('rechecks on resync and overflow only for batches covering the file root', () => {
    expect(
      shouldRecheckDiffWorktreeFileExists(file, detail([], { worktreePath: '/repo', resync: true }))
    ).toBe(true)
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([], { worktreePath: '/other-repo', resync: true })
      )
    ).toBe(false)
    expect(
      shouldRecheckDiffWorktreeFileExists(
        file,
        detail([{ kind: 'overflow', absolutePath: '/repo' }], { worktreePath: '/repo' })
      )
    ).toBe(true)
  })

  it('normalizes Windows paths case-insensitively', () => {
    expect(
      shouldRecheckDiffWorktreeFileExists(
        { filePath: 'C:\\Repo\\Src\\App.ts', runtimeEnvironmentId: null },
        detail([{ kind: 'delete', absolutePath: 'c:/repo/src/app.ts' }], {
          worktreePath: 'C:\\Repo'
        })
      )
    ).toBe(true)
  })
})

describe('getEditorHeaderOpenFileState for external linked worktree diffs', () => {
  it('disables Open File for diffs addressed via linked-worktree selectors', () => {
    const file: OpenFile = {
      id: 'diff-1',
      filePath: '/outside/wt/a.ts',
      relativePath: 'a.ts',
      worktreeId: createLinkedWorktreeGitSelector('nested:folder%3A1:main', '/outside/wt'),
      language: 'typescript',
      isDirty: false,
      mode: 'diff',
      diffSource: 'ref-worktree'
    }
    expect(getEditorHeaderOpenFileState(file, null, null, true)).toEqual({
      canOpen: false,
      externalWorktreeReadOnly: true
    })
  })
})
