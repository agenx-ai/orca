// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type * as Monaco from 'monaco-editor'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeStatus } from '../../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { GIT_STAGE_CONTENT_RUNTIME_CAPABILITY } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { toRuntimeExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type * as RuntimeGitWorkingTreeClient from '@/runtime/source-control/git/runtime-git-working-tree-client'
import type * as ScmRepoStatusRead from '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import type { GitBlameTarget } from '../../blame/git-blame-target'
import {
  clearRuntimeCompatibilityCache,
  compatibilityEntry,
  runtimeCompatibilityChecks
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import type { QuickDiffChange } from '@/components/editor/quick-diff/quick-diff-changes'
import type { QuickDiffModel } from '@/components/editor/quick-diff/quick-diff-model'
import {
  createQuickDiffPeek,
  type QuickDiffPeekView
} from '@/components/editor/quick-diff/quick-diff-peek'
import { canStageQuickDiff } from '@/components/editor/quick-diff/quick-diff-stage'
import { MonacoQuickDiff } from '@/components/editor/quick-diff/MonacoQuickDiff'

function createMutableTextModel(
  initialText: string,
  language = 'typescript'
): Monaco.editor.ITextModel {
  let value = initialText
  let versionId = 1
  let disposed = false
  return Object.assign(Object.create(null), {
    getValue: () => value,
    setValue: (next: string) => {
      value = next
      versionId += 1
    },
    getValueLength: () => value.length,
    getEOL: () => '\n',
    getLinesContent: () => value.split('\n'),
    getLineCount: () => value.split('\n').length,
    getVersionId: () => versionId,
    isDisposed: () => disposed,
    getLanguageId: () => language,
    dispose: () => {
      disposed = true
    }
  })
}

function computeLineChanges(
  original: Monaco.editor.ITextModel,
  modified: Monaco.editor.ITextModel
): QuickDiffChange[] {
  const originalLines = original.getLinesContent()
  const modifiedLines = modified.getLinesContent()
  const maxLines = Math.max(originalLines.length, modifiedLines.length)
  const changes: QuickDiffChange[] = []
  let line = 0
  while (line < maxLines) {
    if (originalLines[line] === modifiedLines[line]) {
      line += 1
      continue
    }
    const start = line + 1
    while (line < maxLines && originalLines[line] !== modifiedLines[line]) {
      line += 1
    }
    const end = line
    changes.push({
      originalStartLineNumber: start,
      originalEndLineNumber: end,
      modifiedStartLineNumber: start,
      modifiedEndLineNumber: end
    })
  }
  return changes
}

const mocks = vi.hoisted(() => ({
  createQuickDiffPeekWidget: vi.fn(),
  readRuntimeDirectory: vi.fn(),
  getRuntimeGitDiff: vi.fn(),
  stageRuntimeGitContent: vi.fn(),
  unstageRuntimeGitPath: vi.fn(),
  readScmRepoStatus: vi.fn()
}))

vi.mock('@/lib/editor/monaco/monaco-setup', () => ({
  monaco: Object.assign(Object.create(null), {
    Range: class Range {
      startLineNumber: number
      endLineNumber: number
      constructor(
        startLineNumber: number,
        _startColumn: number,
        endLineNumber: number,
        _endColumn: number
      ) {
        this.startLineNumber = startLineNumber
        this.endLineNumber = endLineNumber
      }
    },
    KeyCode: { Escape: 9 },
    KeyMod: { Shift: 1024 },
    editor: {
      createModel: (text: string, language?: string) => createMutableTextModel(text, language),
      TrackedRangeStickiness: { NeverGrowsWhenTypingAtEdges: 0 },
      MouseTargetType: { GUTTER_LINE_DECORATIONS: 4 },
      OverviewRulerLane: { Left: 1 },
      MinimapPosition: { Gutter: 2 }
    }
  })
}))
vi.mock('@/components/editor/quick-diff/quick-diff-worker-diff', () => ({
  QUICK_DIFF_MAX_COMPUTATION_MS: 1000,
  computeQuickDiffChanges: (
    original: Monaco.editor.ITextModel,
    modified: Monaco.editor.ITextModel
  ) => Promise.resolve(computeLineChanges(original, modified))
}))
vi.mock('@/components/editor/quick-diff/quick-diff-peek-widget', () => ({
  QUICK_DIFF_ESCAPE_WHEN: '!suggestWidgetVisible && !parameterHintsVisible && !renameInputVisible',
  createQuickDiffPeekWidget: mocks.createQuickDiffPeekWidget
}))
vi.mock('@/runtime/files/reads/runtime-directory-read', () => ({
  readRuntimeDirectory: mocks.readRuntimeDirectory
}))
vi.mock('@/runtime/source-control/git/runtime-git-diff-client', () => ({
  getRuntimeGitDiff: mocks.getRuntimeGitDiff
}))
vi.mock('@/runtime/source-control/git/runtime-git-working-tree-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitWorkingTreeClient>()
  return {
    ...actual,
    stageRuntimeGitContent: mocks.stageRuntimeGitContent,
    unstageRuntimeGitPath: mocks.unstageRuntimeGitPath
  }
})
vi.mock(
  '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read',
  async (importOriginal) => {
    const actual = await importOriginal<typeof ScmRepoStatusRead>()
    return { ...actual, readScmRepoStatus: mocks.readScmRepoStatus }
  }
)

const REPO_ID = 'repo-1'
const WORKTREE_ID = 'repo-1::/work'
const WORKTREE_PATH = '/work'
const RELATIVE_PATH = 'src/a.ts'
const FILE_PATH = `${WORKTREE_PATH}/${RELATIVE_PATH}`

function runtimeStatus(
  environmentId: string,
  capabilities: RuntimeStatus['capabilities']
): RuntimeStatus {
  return {
    runtimeId: `runtime-${environmentId}`,
    rendererGraphEpoch: 1,
    graphStatus: 'ready',
    authoritativeWindowId: 0,
    liveTabCount: 0,
    liveLeafCount: 0,
    capabilities
  }
}

function seedStageCapability(environmentId: string, supported: boolean): GitBlameTarget {
  runtimeCompatibilityChecks.set(
    environmentId,
    compatibilityEntry(
      runtimeStatus(environmentId, supported ? [GIT_STAGE_CONTENT_RUNTIME_CAPABILITY] : [])
    )
  )
  return {
    git: {
      target: { kind: 'environment', environmentId },
      worktreeId: WORKTREE_ID,
      worktreePath: WORKTREE_PATH
    },
    relativePath: RELATIVE_PATH
  }
}

function seedQuickDiffWorkspace(args: {
  environmentId: string
  stageSupported: boolean
  baselineText: string
  modifiedText: string
}): OpenFile {
  seedStageCapability(args.environmentId, args.stageSupported)
  const hostId = toRuntimeExecutionHostId(args.environmentId)
  const file: OpenFile = {
    id: FILE_PATH,
    filePath: FILE_PATH,
    relativePath: RELATIVE_PATH,
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    mode: 'edit',
    isDirty: false,
    runtimeEnvironmentId: args.environmentId
  }
  useAppStore.setState({
    repos: [
      {
        id: REPO_ID,
        path: WORKTREE_PATH,
        displayName: 'Repo',
        badgeColor: '#000000',
        addedAt: 0,
        executionHostId: hostId
      }
    ],
    worktreesByRepo: {
      [REPO_ID]: [
        makeWorktree({
          id: WORKTREE_ID,
          repoId: REPO_ID,
          path: WORKTREE_PATH,
          hostId
        })
      ]
    },
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: hostId,
    openFiles: [file],
    gitStatusByWorktree: {
      [WORKTREE_ID]: [{ path: RELATIVE_PATH, status: 'modified', area: 'unstaged' }]
    },
    gitStatusHugeByWorktree: {}
  })
  mocks.getRuntimeGitDiff.mockResolvedValue({
    kind: 'text',
    originalContent: args.baselineText,
    modifiedContent: args.modifiedText,
    originalIsBinary: false,
    modifiedIsBinary: false
  })
  return file
}

function fakeControllerEditor(outerModel: Monaco.editor.ITextModel) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  let cursorPosition = { lineNumber: 1, column: 1 }
  const gutterDecorations = {
    set: vi.fn(),
    clear: vi.fn(),
    getRange: () => null,
    length: 0
  }
  let decorationCollections = 0
  let anchorRanges: { startLineNumber: number; endLineNumber: number }[] = []
  const anchor = {
    set: vi.fn((items: { range: { startLineNumber: number; endLineNumber: number } }[]) => {
      anchorRanges = items.map((item) => item.range)
    }),
    clear: vi.fn(() => {
      anchorRanges = []
    }),
    getRange: (index: number) => anchorRanges[index] ?? null,
    get length() {
      return anchorRanges.length
    }
  }
  const visibleKeySet = vi.fn()
  const editor: Monaco.editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
    createContextKey: (_key: string, _value: boolean) => ({ set: visibleKeySet }),
    createDecorationsCollection: () => {
      decorationCollections += 1
      return decorationCollections === 1 ? gutterDecorations : anchor
    },
    addAction: () => ({ dispose: () => {} }),
    onMouseDown: () => ({ dispose: () => {} }),
    onMouseUp: () => ({ dispose: () => {} }),
    onDidChangeModelContent: () => ({ dispose: () => {} }),
    onDidChangeModel: () => ({ dispose: () => {} }),
    onDidFocusEditorText: () => ({ dispose: () => {} }),
    getContainerDomNode: () => container,
    hasTextFocus: () => true,
    setPosition: vi.fn((position: { lineNumber: number; column: number }) => {
      cursorPosition = position
    }),
    revealPositionInCenter: vi.fn(),
    focus: vi.fn(),
    getPosition: () => cursorPosition,
    getModel: () => outerModel,
    getValue: () => outerModel.getValue()
  })
  return { editor, container, gutterDecorations, anchor, visibleKeySet }
}

function fakePeekEditor(outerModel: Monaco.editor.ITextModel) {
  let ranges: { startLineNumber: number; endLineNumber: number }[] = []
  const anchor = {
    set: vi.fn((items: { range: { startLineNumber: number; endLineNumber: number } }[]) => {
      ranges = items.map((item) => item.range)
    }),
    clear: vi.fn(() => {
      ranges = []
    }),
    getRange: (index: number) => ranges[index] ?? null,
    get length() {
      return ranges.length
    }
  }
  const visibleKeySet = vi.fn()
  const editor: Monaco.editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
    createContextKey: (_key: string, _value: boolean) => ({ set: visibleKeySet }),
    createDecorationsCollection: () => anchor,
    setPosition: vi.fn(),
    focus: vi.fn(),
    getPosition: () => ({ lineNumber: 1, column: 1 }),
    getModel: () => outerModel
  })
  return { editor, anchor, visibleKeySet }
}

function fakeQuickDiffModel(baselineText: string): QuickDiffModel {
  const change = {
    originalStartLineNumber: 1,
    originalEndLineNumber: 1,
    modifiedStartLineNumber: 1,
    modifiedEndLineNumber: 1
  }
  return {
    baseline: createMutableTextModel(baselineText),
    baselineText: () => baselineText,
    changes: () => [change],
    setBaseline: vi.fn(),
    schedule: vi.fn(),
    flush: async () => true,
    dispose: vi.fn()
  }
}

function fakePeekWidget() {
  const headerNode = document.createElement('div')
  document.body.appendChild(headerNode)
  return {
    headerNode,
    place: vi.fn(),
    revealChange: vi.fn(),
    setReadOnly: vi.fn(),
    hasFocus: () => false,
    dispose: vi.fn(() => {
      headerNode.remove()
    })
  }
}

beforeEach(() => {
  mocks.createQuickDiffPeekWidget.mockReset()
  mocks.readRuntimeDirectory.mockReset()
  mocks.readRuntimeDirectory.mockResolvedValue([])
  mocks.getRuntimeGitDiff.mockReset()
  mocks.stageRuntimeGitContent.mockReset()
  mocks.stageRuntimeGitContent.mockResolvedValue(undefined)
  mocks.unstageRuntimeGitPath.mockReset()
  mocks.unstageRuntimeGitPath.mockResolvedValue(undefined)
  mocks.readScmRepoStatus.mockReset()
  mocks.readScmRepoStatus.mockResolvedValue(undefined)
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  clearRuntimeCompatibilityCache()
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

describe('quick diff peek staging host capability', () => {
  it('reports whether a host can stage selected ranges from the git.stageContent.v1 capability', async () => {
    const oldTarget = seedStageCapability('env-qdiff-old', false)
    await expect(canStageQuickDiff(oldTarget)).resolves.toBe(false)

    const newTarget = seedStageCapability('env-qdiff-new', true)
    await expect(canStageQuickDiff(newTarget)).resolves.toBe(true)
  })

  it('omits the peek stage action when staging is unavailable while keeping navigation and close', () => {
    const widget = fakePeekWidget()
    mocks.createQuickDiffPeekWidget.mockReturnValue(widget)
    const outerModel = createMutableTextModel('new\n')
    const { editor } = fakePeekEditor(outerModel)
    const views: (QuickDiffPeekView | null)[] = []
    const peek = createQuickDiffPeek({
      editor,
      model: fakeQuickDiffModel('old\n'),
      fileName: 'a.ts',
      readOnly: false,
      canRevert: () => true,
      save: vi.fn(),
      stager: () => null,
      onPeekChange: (view) => {
        views.push(view)
      }
    })
    peek.showAt(1)
    const view = views[0]
    if (!view) {
      throw new Error('expected a peek view')
    }
    expect('stage' in view).toBe(false)
    expect(view.previous).toBeTypeOf('function')
    expect(view.next).toBeTypeOf('function')
    expect(view.close).toBeTypeOf('function')
    expect(widget.place).toHaveBeenCalledTimes(1)
    view.close()
    expect(widget.dispose).toHaveBeenCalledTimes(1)
    expect(views.at(-1)).toBeNull()
  })

  it('offers a working peek stage action when the host supports staging', async () => {
    const widget = fakePeekWidget()
    mocks.createQuickDiffPeekWidget.mockReturnValue(widget)
    const write = vi.fn().mockResolvedValue(true)
    const outerModel = createMutableTextModel('new\n')
    const { editor } = fakePeekEditor(outerModel)
    const views: (QuickDiffPeekView | null)[] = []
    const peek = createQuickDiffPeek({
      editor,
      model: fakeQuickDiffModel('old\n'),
      fileName: 'a.ts',
      readOnly: false,
      canRevert: () => true,
      save: vi.fn(),
      stager: () => write,
      onPeekChange: (view) => {
        views.push(view)
      }
    })
    peek.showAt(1)
    const view = views[0]
    if (!view?.stage) {
      throw new Error('expected a peek stage action')
    }
    view.stage()
    await vi.waitFor(() => {
      expect(write).toHaveBeenCalledWith('new\n', 'old\n')
    })
    await vi.waitFor(() => {
      expect(widget.dispose).toHaveBeenCalledTimes(1)
    })
    expect(views.at(-1)).toBeNull()
  })

  it('wires real installQuickDiff without Stage Change when the host lacks git.stageContent.v1 while keeping peek navigation and close working', async () => {
    const widget = fakePeekWidget()
    mocks.createQuickDiffPeekWidget.mockReturnValue(widget)
    const baselineText = 'old-1\nkeep\nold-2\n'
    const modifiedText = 'new-1\nkeep\nnew-2\n'
    const file = seedQuickDiffWorkspace({
      environmentId: 'env-qdiff-install-old',
      stageSupported: false,
      baselineText,
      modifiedText
    })
    const { editor, container, gutterDecorations } = fakeControllerEditor(
      createMutableTextModel(modifiedText)
    )
    render(
      <MonacoQuickDiff
        mountedEditor={editor}
        fileId={file.id}
        filePath={file.filePath}
        enabled
        readOnly={false}
        onSave={() => {}}
      />
    )
    await waitFor(() => {
      expect(gutterDecorations.set).toHaveBeenCalledWith(
        expect.arrayContaining([expect.any(Object), expect.any(Object)])
      )
    })
    await act(async () => {
      await Promise.resolve()
    })

    act(() => {
      container.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3', altKey: true }))
    })
    expect(await screen.findByText('1 of 2 changes')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Stage Change' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Show Next Change' }))
    expect(screen.getByText('2 of 2 changes')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show Previous Change' }))
    expect(screen.getByText('1 of 2 changes')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(widget.dispose).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Show Next Change' })).toBeNull()
    expect(mocks.stageRuntimeGitContent).not.toHaveBeenCalled()
  })

  it('wires real installQuickDiff with Stage Change when the host supports git.stageContent.v1 and stages the selected hunk content', async () => {
    const widget = fakePeekWidget()
    mocks.createQuickDiffPeekWidget.mockReturnValue(widget)
    const baselineText = 'old-1\nkeep\nold-2\n'
    const modifiedText = 'new-1\nkeep\nnew-2\n'
    const file = seedQuickDiffWorkspace({
      environmentId: 'env-qdiff-install-new',
      stageSupported: true,
      baselineText,
      modifiedText
    })
    const { editor, container, gutterDecorations } = fakeControllerEditor(
      createMutableTextModel(modifiedText)
    )
    render(
      <MonacoQuickDiff
        mountedEditor={editor}
        fileId={file.id}
        filePath={file.filePath}
        enabled
        readOnly={false}
        onSave={() => {}}
      />
    )
    await waitFor(() => {
      expect(gutterDecorations.set).toHaveBeenCalledWith(
        expect.arrayContaining([expect.any(Object), expect.any(Object)])
      )
    })
    await act(async () => {
      await Promise.resolve()
    })

    act(() => {
      container.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3', altKey: true }))
    })
    const stageButton = await screen.findByRole('button', { name: 'Stage Change' })
    expect(screen.getByText('1 of 2 changes')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show Next Change' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show Previous Change' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()

    fireEvent.click(stageButton)
    await waitFor(() => {
      expect(mocks.stageRuntimeGitContent).toHaveBeenCalledWith(
        expect.objectContaining({
          target: { kind: 'environment', environmentId: 'env-qdiff-install-new' },
          worktreeId: WORKTREE_ID,
          worktreePath: WORKTREE_PATH
        }),
        RELATIVE_PATH,
        'new-1\nkeep\nold-2\n'
      )
    })
    await waitFor(() => {
      expect(widget.dispose).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByRole('button', { name: 'Stage Change' })).toBeNull()
  })
})
