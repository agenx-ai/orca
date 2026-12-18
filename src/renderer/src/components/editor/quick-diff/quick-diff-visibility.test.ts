// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { editor } from 'monaco-editor'
import type { QuickDiffChange } from './quick-diff-changes'
import { installQuickDiff } from './quick-diff-controller'

const mocks = vi.hoisted(() => ({
  createWidget: vi.fn(),
  isSymlink: vi.fn(),
  resolveTarget: vi.fn(),
  loadBaseline: vi.fn(),
  isObserved: vi.fn(),
  statusEntries: vi.fn(),
  canStage: vi.fn(),
  appGetState: vi.fn(),
  appSubscribe: vi.fn()
}))

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: mocks.appGetState,
    subscribe: mocks.appSubscribe
  }
}))
vi.mock('@/lib/source-control/scm-view/scm-view-store', () => ({
  useScmViewStore: {
    getState: () => ({}),
    subscribe: () => () => {}
  }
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
      OverviewRulerLane: { Left: 1 },
      MinimapPosition: { Gutter: 2 },
      MouseTargetType: { GUTTER_LINE_DECORATIONS: 4 }
    }
  })
}))
vi.mock('./quick-diff-worker-diff', () => ({
  QUICK_DIFF_MAX_COMPUTATION_MS: 1000,
  computeQuickDiffChanges: (original: editor.ITextModel, modified: editor.ITextModel) =>
    Promise.resolve(computeLineChanges(original, modified))
}))
vi.mock('./quick-diff-peek-widget', () => ({
  QUICK_DIFF_ESCAPE_WHEN: '!suggestWidgetVisible && !parameterHintsVisible && !renameInputVisible',
  createQuickDiffPeekWidget: mocks.createWidget
}))
vi.mock('./quick-diff-baseline', () => ({
  isQuickDiffSymlink: mocks.isSymlink,
  resolveQuickDiffTarget: mocks.resolveTarget,
  loadQuickDiffBaseline: mocks.loadBaseline,
  isQuickDiffTargetObserved: mocks.isObserved,
  quickDiffStatusEntries: mocks.statusEntries
}))
vi.mock('./quick-diff-stage', () => ({
  canStageQuickDiff: mocks.canStage,
  stageQuickDiffContent: () => Promise.resolve(false),
  verifyQuickDiffRevertBaseline: () => Promise.resolve(false)
}))
vi.mock('../blame/git-blame-index-rereads', () => ({
  subscribeGitBlameIndexRereads: () => () => {}
}))

function createMutableTextModel(initialText: string, language?: string): editor.ITextModel {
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
  original: editor.ITextModel,
  modified: editor.ITextModel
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
    changes.push({
      originalStartLineNumber: start,
      originalEndLineNumber: line,
      modifiedStartLineNumber: start,
      modifiedEndLineNumber: line
    })
  }
  return changes
}

function createFakeEditor(outerModel: editor.ITextModel, textFocus: boolean) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  let collections = 0
  const gutterDecorations = {
    set: vi.fn(),
    clear: vi.fn(),
    getRange: () => null,
    length: 0
  }
  const anchor = {
    set: vi.fn(),
    clear: vi.fn(),
    getRange: () => null,
    length: 0
  }
  const editor: editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
    createContextKey: () => ({ set: vi.fn() }),
    createDecorationsCollection: () => {
      collections += 1
      return collections === 1 ? gutterDecorations : anchor
    },
    addAction: () => ({ dispose: () => {} }),
    onMouseDown: () => ({ dispose: () => {} }),
    onMouseUp: () => ({ dispose: () => {} }),
    onDidChangeModelContent: () => ({ dispose: () => {} }),
    onDidChangeModel: () => ({ dispose: () => {} }),
    onDidFocusEditorText: () => ({ dispose: () => {} }),
    getContainerDomNode: () => container,
    hasTextFocus: () => textFocus,
    setPosition: vi.fn(),
    revealPositionInCenter: vi.fn(),
    focus: vi.fn(),
    getPosition: () => ({ lineNumber: 1, column: 1 }),
    getModel: () => outerModel,
    getValue: () => outerModel.getValue()
  })
  return { editor, container, gutterDecorations }
}

const BASELINE = 'one\ntwo\nthree\n'
const MODIFIED = 'one\ntwo\nthree\n'

let activeCleanup: (() => void) | null = null
let appState: Record<string, unknown> = {}
let appListeners: ((state: Record<string, unknown>, previous: Record<string, unknown>) => void)[] =
  []

function setupController(options: { visible: boolean; textFocus?: boolean }): {
  editor: editor.IStandaloneCodeEditor
  gutterDecorations: { set: ReturnType<typeof vi.fn> }
  controller: ReturnType<typeof installQuickDiff>
} {
  mocks.resolveTarget.mockResolvedValue({
    git: { target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' },
    relativePath: 'src/a.ts'
  })
  mocks.loadBaseline.mockResolvedValue({ text: BASELINE, canRevert: true })
  mocks.isObserved.mockReturnValue(true)
  mocks.statusEntries.mockReturnValue([])
  mocks.canStage.mockResolvedValue(false)
  const outerModel = createMutableTextModel(MODIFIED)
  const { editor, container, gutterDecorations } = createFakeEditor(
    outerModel,
    options.textFocus ?? true
  )
  const controller = installQuickDiff({
    editor,
    fileId: 'file-1',
    fileName: 'a.ts',
    readOnly: false,
    visible: options.visible,
    save: vi.fn(),
    onPeekChange: vi.fn()
  })
  activeCleanup = () => {
    controller.dispose()
    container.remove()
  }
  return { editor, gutterDecorations, controller }
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset()
  }
  appState = {
    keybindings: {},
    gitStatusHeadByWorktree: { 'wt-1': 'head-1' },
    gitStatusByWorktree: { 'wt-1': [] },
    openFiles: []
  }
  appListeners = []
  mocks.appGetState.mockImplementation(() => appState)
  mocks.appSubscribe.mockImplementation(
    (listener: (state: Record<string, unknown>, previous: Record<string, unknown>) => void) => {
      appListeners.push(listener)
      return () => {}
    }
  )
  mocks.isSymlink.mockResolvedValue(false)
})

afterEach(() => {
  activeCleanup?.()
  activeCleanup = null
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('quick diff visibility and symlink marks', () => {
  it('adds no quick diff marks for a symlinked working file', async () => {
    mocks.isSymlink.mockResolvedValue(true)
    const { gutterDecorations } = setupController({ visible: true })

    await vi.waitFor(() => {
      expect(mocks.isSymlink).toHaveBeenCalledWith(expect.anything(), 'file-1')
    })
    expect(mocks.resolveTarget).not.toHaveBeenCalled()
    expect(mocks.loadBaseline).not.toHaveBeenCalled()
    expect(gutterDecorations.set).not.toHaveBeenCalled()
  })

  it('rereads the latest baseline and updates gutter marks after a hidden split is shown again', async () => {
    mocks.loadBaseline.mockResolvedValueOnce({
      text: 'one\ntwo\nTHREE\n',
      canRevert: true
    })
    const { gutterDecorations, controller } = setupController({
      visible: true,
      textFocus: false
    })

    await vi.waitFor(() => {
      expect(gutterDecorations.set.mock.calls.at(-1)?.[0]).toEqual([
        expect.objectContaining({
          range: expect.objectContaining({ startLineNumber: 3, endLineNumber: 3 })
        })
      ])
    })

    controller.setVisible(false)
    const previous = appState
    appState = {
      ...previous,
      gitStatusHeadByWorktree: { 'wt-1': 'head-2' }
    }
    for (const listener of appListeners) {
      listener(appState, previous)
    }
    expect(mocks.loadBaseline).toHaveBeenCalledTimes(1)
    mocks.loadBaseline.mockResolvedValueOnce({
      text: 'old-one\ntwo\nthree\n',
      canRevert: true
    })
    controller.setVisible(true)

    await vi.waitFor(() => {
      expect(mocks.loadBaseline).toHaveBeenCalledTimes(2)
      expect(gutterDecorations.set.mock.calls.at(-1)?.[0]).toEqual([
        expect.objectContaining({
          range: expect.objectContaining({ startLineNumber: 1, endLineNumber: 1 })
        })
      ])
    })
  })
})
