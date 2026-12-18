// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as GitRevisionFileContentModule from '../../loading/git-revision-file-content'
import { readGitRevisionFileContent } from '../../loading/git-revision-file-content'
import { useEditorPanelContentState } from '../../loading/useEditorPanelContentState'
import type { FsChangedPayload } from '../../../../../../shared/file-watch/filesystem-change-event'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { useAppStore } from '@/store/index'
import { buildEditorExternalWatchEventHandler } from './editor-external-watch-event-reconciliation'
import type { EditorExternalWatchTarget } from './editor-external-watch-targets'

vi.mock('../../loading/git-revision-file-content', async (importOriginal) => ({
  ...(await importOriginal<typeof GitRevisionFileContentModule>()),
  readGitRevisionFileContent: vi.fn()
}))

const WORKTREE_ID = 'repo::/repo'
const WORKTREE_PATH = '/repo'
const WORKTREE_FILE = '/repo/src/a.ts'
const REVISION_OID = 'b'.repeat(40)
const REVISION_TEXT = 'const committed = 1\n'
const RELOADED_TEXT = 'const working = 2\n'
const initialAppState = useAppStore.getInitialState()

function revisionFile() {
  return makeOpenFile({
    id: 'revision-tab',
    filePath: WORKTREE_FILE,
    relativePath: 'src/a.ts',
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    isDirty: false,
    mode: 'edit',
    readOnly: true,
    gitRevision: {
      oid: REVISION_OID,
      path: 'src/a.ts',
      git: {
        target: { kind: 'local' },
        worktreeId: WORKTREE_ID,
        worktreePath: WORKTREE_PATH
      }
    }
  })
}

function watchTarget(): EditorExternalWatchTarget {
  return {
    worktreeId: WORKTREE_ID,
    worktreePath: WORKTREE_PATH,
    connectionId: undefined,
    runtimeEnvironmentId: null
  }
}

describe('revision content across a real external watch event', () => {
  beforeEach(() => {
    vi.mocked(readGitRevisionFileContent).mockReset()
    useAppStore.setState(initialAppState, true)
    vi.stubGlobal('api', {
      fs: {
        onFsChanged: vi.fn(() => () => {})
      }
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    useAppStore.setState(initialAppState, true)
  })

  it('keeps the committed revision content and never reloads it when the working path changes on disk', async () => {
    vi.mocked(readGitRevisionFileContent)
      .mockResolvedValueOnce({ content: REVISION_TEXT, isBinary: false })
      .mockResolvedValue({ content: RELOADED_TEXT, isBinary: false })
    const revision = revisionFile()
    useAppStore.setState({
      openFiles: [revision],
      activeFileId: revision.id,
      activeFileIdByWorktree: { [WORKTREE_ID]: revision.id },
      activeWorktreeId: WORKTREE_ID
    })

    const { result } = renderHook(() =>
      useEditorPanelContentState({
        activeFile: revision,
        isVisible: true,
        isChangesMode: false,
        openFiles: [revision],
        gitStatusEntries: undefined,
        editorViewMode: {}
      })
    )

    await waitFor(() => {
      expect(result.current.fileContents[revision.id]).toMatchObject({
        content: REVISION_TEXT,
        isBinary: false
      })
    })
    expect(readGitRevisionFileContent).toHaveBeenCalledTimes(1)

    const { handleFsChanged, dispose } = buildEditorExternalWatchEventHandler(() => watchTarget())
    const payload: FsChangedPayload = {
      worktreePath: WORKTREE_PATH,
      events: [
        { kind: 'update', absolutePath: WORKTREE_FILE },
        { kind: 'delete', absolutePath: WORKTREE_FILE }
      ]
    }
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      act(() => {
        handleFsChanged(payload)
      })
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200)
      })
    } finally {
      vi.useRealTimers()
      dispose()
    }

    expect(readGitRevisionFileContent).toHaveBeenCalledTimes(1)
    expect(result.current.fileContents[revision.id]).toMatchObject({
      content: REVISION_TEXT,
      isBinary: false
    })
    expect(useAppStore.getState().openFiles.find((file) => file.id === revision.id)).toMatchObject({
      readOnly: true,
      gitRevision: { oid: REVISION_OID }
    })
    expect(
      useAppStore.getState().openFiles.find((file) => file.id === revision.id)?.externalMutation
    ).toBeUndefined()
  })
})
