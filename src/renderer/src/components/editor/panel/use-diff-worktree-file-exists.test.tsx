// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as RuntimeFileMetadataClient from '@/runtime/files/metadata/runtime-file-metadata-client'
import { ORCA_WORKTREE_FILE_CHANGE_EVENT } from '@/runtime/files/watching/worktree-file-change-event'
import { useAppStore } from '@/store/index'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { getEditorHeaderOpenFileState } from './header/editor-header'
import { useDiffWorktreeFileExists } from './use-diff-worktree-file-exists'

const statRuntimePath = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/files/metadata/runtime-file-metadata-client', async (importOriginal) => ({
  ...(await importOriginal<typeof RuntimeFileMetadataClient>()),
  statRuntimePath
}))

const REPO_ID = 'repo-1'
const WORKTREE_ID = 'repo-1::/repo'
const initialAppState = useAppStore.getInitialState()

function commitDiff() {
  return makeOpenFile({
    id: 'commit-diff-dir',
    filePath: '/repo/src/app.ts',
    relativePath: 'src/app.ts',
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    mode: 'diff',
    diffSource: 'commit',
    commitCompare: {
      commitOid: '1234567890abcdef1234567890abcdef12345678',
      parentOid: '0000000000000000000000000000000000000000',
      compareRef: '1234567',
      baseRef: '0000000',
      compareVersion: '1234567'
    }
  })
}

function seedStore(file: ReturnType<typeof commitDiff>): void {
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    repos: [
      {
        id: REPO_ID,
        path: '/repo',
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
          path: '/repo',
          hostId: 'local'
        })
      ]
    },
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: 'local',
    openFiles: [file],
    activeFileId: file.id
  })
}

beforeEach(() => {
  statRuntimePath.mockReset()
  seedStore(commitDiff())
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialAppState, true)
})

describe('Open file disabled when the worktree path is a directory', () => {
  it('treats a directory at the working-tree path as missing and rechecks after a filesystem watcher event', async () => {
    let isDirectory = true
    statRuntimePath.mockImplementation(async () => ({
      size: 0,
      isDirectory,
      mtime: 0
    }))
    const file = commitDiff()

    const { result } = renderHook(() => useDiffWorktreeFileExists(file))

    await waitFor(() => {
      expect(result.current).toBe(false)
    })
    expect(getEditorHeaderOpenFileState(file, null, null, result.current)).toEqual({
      canOpen: false,
      missingInWorktree: true
    })
    expect(statRuntimePath).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { kind: 'local' },
        worktreeId: WORKTREE_ID
      }),
      '/repo/src/app.ts'
    )

    isDirectory = false
    act(() => {
      window.dispatchEvent(
        new CustomEvent(ORCA_WORKTREE_FILE_CHANGE_EVENT, {
          detail: {
            runtimeEnvironmentId: null,
            payload: {
              worktreePath: '/repo',
              events: [{ kind: 'update', absolutePath: '/repo/src/app.ts' }]
            }
          }
        })
      )
    })
    await waitFor(() => {
      expect(result.current).toBe(true)
    })
    expect(getEditorHeaderOpenFileState(file, null, null, result.current)).toEqual({
      canOpen: true
    })
  })
})
