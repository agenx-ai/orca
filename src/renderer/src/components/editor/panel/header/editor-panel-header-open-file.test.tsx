// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { editor } from 'monaco-editor'
import type * as EditorRevisionNavigation from '../../revision-history/EditorRevisionNavigation'
import { useAppStore } from '@/store/index'
import { makeOpenFile } from '@/store/slices/editor/types/open-file.test-fixture'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { OpenFileOptions } from '@/store/slices/editor/types/editor-files-slice'
import { TooltipProvider } from '@/components/ui/tooltip'
import { editorPanelFileActions } from '../editor-panel-file-actions'
import { getEditorHeaderOpenFileState } from './editor-header'
import { getEditorDisplayLabel } from './editor-labels'
import { EditorPanelHeader } from './EditorPanelHeader'
import {
  DiffNavigationProvider,
  useDiffEditorRegistration
} from '../../diff/review/diff-navigation-context'

vi.mock('../../revision-history/EditorRevisionNavigation', async (importOriginal) => ({
  ...(await importOriginal<typeof EditorRevisionNavigation>()),
  EditorDiffRevisionControls: () => null
}))

const REPO_ID = 'repo-1'
const WORKTREE_ID = 'repo-1::/repo'
const initialAppState = useAppStore.getInitialState()

function commitDiff(overrides: Partial<OpenFile> = {}): OpenFile {
  return makeOpenFile({
    id: 'commit-diff-md',
    filePath: '/repo/docs/guide.md',
    relativePath: 'docs/guide.md',
    worktreeId: WORKTREE_ID,
    language: 'markdown',
    mode: 'diff',
    diffSource: 'commit',
    commitCompare: {
      commitOid: '1234567890abcdef1234567890abcdef12345678',
      parentOid: '0000000000000000000000000000000000000000',
      compareRef: '1234567',
      baseRef: '0000000',
      compareVersion: '1234567'
    },
    ...overrides
  })
}

function seedStore(files: OpenFile[]): void {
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
    openFiles: files,
    activeFileId: files[0]?.id ?? null
  })
}

const fakeDiffEditor: editor.IStandaloneDiffEditor = Object.assign(Object.create(null), {
  getLineChanges: () => [],
  onDidUpdateDiff: () => ({ dispose: () => {} }),
  getContainerDomNode: () => document.createElement('div'),
  getModifiedEditor: () => ({
    getVisibleRanges: () => [{ startLineNumber: 39, endLineNumber: 43 }]
  }),
  goToDiff: () => {}
})

function RegisterVisibleDiffEditor(): null {
  const { registerDiffEditor, unregisterDiffEditor } = useDiffEditorRegistration()
  useEffect(() => {
    registerDiffEditor(fakeDiffEditor)
    return () => unregisterDiffEditor(fakeDiffEditor)
  }, [registerDiffEditor, unregisterDiffEditor])
  return null
}

function HeaderHarness({
  file,
  worktreeFileExists = true
}: {
  file: OpenFile
  worktreeFileExists?: boolean
}): React.JSX.Element {
  const openFileState = getEditorHeaderOpenFileState(file, null, null, worktreeFileExists)
  const actions = editorPanelFileActions(file, 'view-1', {
    openFileState,
    resolvedLanguage: 'markdown'
  })
  return (
    <TooltipProvider>
      <DiffNavigationProvider>
        <RegisterVisibleDiffEditor />
        <EditorPanelHeader
          activeFile={file}
          viewStateId="view-1"
          copiedPathVisible={false}
          isSingleDiff
          isDiffSurface={false}
          isMarkdown
          isCsv={false}
          isNotebook={false}
          hasEditorToggle
          availableEditorToggleModes={['source', 'rich']}
          effectiveToggleValue="rich"
          canOpenPreview={false}
          canShowMarkdownPreview={false}
          canShowMarkdownTableOfContents={false}
          isMarkdownTableOfContentsDisabled
          shouldShowMarkdownExportAction={false}
          canExportMarkdownToPdf={false}
          showMarkdownTableOfContents={false}
          canShowMarkdownFrontmatterToggle={false}
          markdownFrontmatterVisible={false}
          sideBySide={false}
          openFileState={openFileState}
          onCopyPath={() => {}}
          onOpenDiffTargetFile={actions.handleOpenDiffTargetFile}
          onOpenPreview={() => {}}
          onOpenMarkdownPreview={() => {}}
          onToggleSideBySide={() => {}}
          onEditorToggleChange={() => {}}
          onToggleMarkdownTableOfContents={() => {}}
          onToggleMarkdownFrontmatter={() => {}}
          onExportMarkdownToPdf={() => {}}
        />
      </DiffNavigationProvider>
    </TooltipProvider>
  )
}

beforeEach(() => {
  seedStore([commitDiff()])
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialAppState, true)
})

describe('commit diff open file, short SHA, and Markdown source reveal', () => {
  it('labels commit diff tabs with the short SHA', () => {
    expect(getEditorDisplayLabel(commitDiff())).toBe('guide.md (1234567)')
    expect(
      getEditorDisplayLabel(
        commitDiff({
          commitCompare: {
            commitOid: '1234567890abcdef1234567890abcdef12345678',
            parentOid: null,
            compareRef: '',
            baseRef: 'empty tree',
            compareVersion: '1234567890abcdef1234567890abcdef12345678'
          }
        })
      )
    ).toBe('guide.md (1234567)')
  })

  it('opens a Markdown commit diff in source mode and reveals the current visible line', () => {
    render(<HeaderHarness file={commitDiff()} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open file' }))

    const opened = useAppStore
      .getState()
      .openFiles.find((file) => file.mode === 'edit' && file.relativePath === 'docs/guide.md')
    expect(opened).toMatchObject({
      filePath: '/repo/docs/guide.md',
      relativePath: 'docs/guide.md',
      language: 'markdown',
      mode: 'edit'
    })
    if (!opened) {
      throw new Error('Expected the Markdown working file to open')
    }
    expect(useAppStore.getState().markdownViewMode[opened.id]).toBe('source')
    expect(useAppStore.getState().pendingEditorReveal).toEqual({
      filePath: '/repo/docs/guide.md',
      fileId: opened.id,
      line: 41,
      column: 1,
      matchLength: 0
    })
  })

  it.each(['commit', 'ref-worktree'] as const)(
    'reveals the visible line for a %s diff without a Markdown view mode',
    (diffSource) => {
      const file = commitDiff({ diffSource })
      const actions = editorPanelFileActions(file, 'view-1', {
        openFileState: getEditorHeaderOpenFileState(file, null, null, true),
        resolvedLanguage: 'markdown'
      })
      actions.handleOpenDiffTargetFile(undefined, 41)

      const opened = useAppStore
        .getState()
        .openFiles.find(
          (openFile) => openFile.mode === 'edit' && openFile.relativePath === 'docs/guide.md'
        )
      expect(opened).toBeDefined()
      expect(useAppStore.getState().pendingEditorReveal).toEqual({
        filePath: '/repo/docs/guide.md',
        fileId: opened?.id,
        line: 41,
        column: 1,
        matchLength: 0
      })
    }
  )

  it('requires the active selection before revealing an asynchronously opened diff target', async () => {
    const openFile = vi.fn(
      async (_file: Omit<OpenFile, 'id' | 'isDirty'>, _options?: OpenFileOptions) => 'async-open-id'
    )
    const setEditorViewMode = vi.fn()
    const setMarkdownViewMode = vi.fn()
    const setPendingEditorReveal = vi.fn()
    useAppStore.setState({
      openFile,
      setEditorViewMode,
      setMarkdownViewMode,
      setPendingEditorReveal
    })
    const actions = editorPanelFileActions(commitDiff(), 'view-1', {
      openFileState: getEditorHeaderOpenFileState(commitDiff(), null, null, true),
      resolvedLanguage: 'markdown'
    })

    actions.handleOpenDiffTargetFile('source', 41)
    expect(openFile).toHaveBeenCalledWith(
      expect.objectContaining({ relativePath: 'docs/guide.md' }),
      expect.objectContaining({ requireSelectionForResult: true })
    )
    expect(setPendingEditorReveal).not.toHaveBeenCalled()

    await vi.waitFor(() => {
      expect(setPendingEditorReveal).toHaveBeenCalledWith({
        filePath: '/repo/docs/guide.md',
        fileId: 'async-open-id',
        line: 41,
        column: 1,
        matchLength: 0
      })
    })
    expect(setEditorViewMode).toHaveBeenCalledWith('async-open-id', 'edit')
    expect(setMarkdownViewMode).toHaveBeenCalledWith('async-open-id', 'source')
  })

  it('skips the reveal when a delayed async open resolves without a selected id', async () => {
    const openFile = vi.fn(
      async (_file: Omit<OpenFile, 'id' | 'isDirty'>, _options?: OpenFileOptions) => undefined
    )
    const setEditorViewMode = vi.fn()
    const setMarkdownViewMode = vi.fn()
    const setPendingEditorReveal = vi.fn()
    useAppStore.setState({
      openFile,
      setEditorViewMode,
      setMarkdownViewMode,
      setPendingEditorReveal
    })
    const actions = editorPanelFileActions(commitDiff(), 'view-1', {
      openFileState: getEditorHeaderOpenFileState(commitDiff(), null, null, true),
      resolvedLanguage: 'markdown'
    })

    actions.handleOpenDiffTargetFile('source', 41)
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(setEditorViewMode).not.toHaveBeenCalled()
    expect(setMarkdownViewMode).not.toHaveBeenCalled()
    expect(setPendingEditorReveal).not.toHaveBeenCalled()
  })

  it('disables Open file when the commit diff has no openable worktree file', () => {
    render(<HeaderHarness file={commitDiff()} worktreeFileExists={false} />)
    const button = screen.getByRole('button', { name: 'Open file' })
    expect(button.hasAttribute('disabled')).toBe(true)
    fireEvent.click(button)
    expect(useAppStore.getState().openFiles.some((file) => file.mode === 'edit')).toBe(false)
  })
})
