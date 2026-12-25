// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { editor } from 'monaco-editor'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import type { QuickDiffChange } from './quick-diff-changes'
import { installQuickDiff, type QuickDiffPeekView } from './quick-diff-controller'

const mocks = vi.hoisted(() => {
  let keybindings: Record<string, string[]> = {}
  return {
    createWidget: vi.fn(),
    resolveTarget: vi.fn(),
    loadBaseline: vi.fn(),
    isObserved: vi.fn(),
    statusEntries: vi.fn(),
    canStage: vi.fn(),
    getKeybindings: () => keybindings,
    setKeybindings: (next: Record<string, string[]>) => {
      keybindings = next
    }
  }
})

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({ keybindings: mocks.getKeybindings() }),
    subscribe: () => () => {}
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

vi.mock('@/components/editor/quick-diff/quick-diff-worker-diff', () => ({
  QUICK_DIFF_MAX_COMPUTATION_MS: 1000,
  computeQuickDiffChanges: (original: editor.ITextModel, modified: editor.ITextModel) =>
    Promise.resolve(computeLineChanges(original, modified))
}))

vi.mock('@/components/editor/quick-diff/quick-diff-peek-widget', () => ({
  QUICK_DIFF_ESCAPE_WHEN: '!suggestWidgetVisible && !parameterHintsVisible && !renameInputVisible',
  createQuickDiffPeekWidget: mocks.createWidget
}))

vi.mock('@/components/editor/quick-diff/quick-diff-baseline', () => ({
  isQuickDiffSymlink: () => Promise.resolve(false),
  resolveQuickDiffTarget: mocks.resolveTarget,
  loadQuickDiffBaseline: mocks.loadBaseline,
  isQuickDiffTargetObserved: mocks.isObserved,
  quickDiffStatusEntries: mocks.statusEntries
}))

vi.mock('@/components/editor/quick-diff/quick-diff-stage', () => ({
  canStageQuickDiff: mocks.canStage,
  stageQuickDiffContent: () => Promise.resolve(false),
  verifyQuickDiffRevertBaseline: () => Promise.resolve(false)
}))

vi.mock('@/components/editor/blame/git-blame-index-rereads', () => ({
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

type FakeWidget = {
  headerNode: HTMLElement
  place: ReturnType<typeof vi.fn>
  revealChange: ReturnType<typeof vi.fn>
  setReadOnly: ReturnType<typeof vi.fn>
  hasFocus: () => boolean
  dispose: ReturnType<typeof vi.fn>
}

function fakePeekWidget(): FakeWidget {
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

function createFakeEditor(outerModel: editor.ITextModel) {
  const container = document.createElement('div')
  document.body.appendChild(container)
  let cursor = { lineNumber: 1, column: 1 }
  const gutterDecorations = {
    set: vi.fn(),
    clear: vi.fn(),
    getRange: () => null,
    length: 0
  }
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
  let collections = 0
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
    hasTextFocus: () => true,
    setPosition: vi.fn((position: { lineNumber: number; column: number }) => {
      cursor = position
    }),
    revealPositionInCenter: vi.fn(),
    focus: vi.fn(),
    getPosition: () => cursor,
    getModel: () => outerModel,
    getValue: () => outerModel.getValue()
  })
  return { editor, container, gutterDecorations }
}

const BASELINE_TEXT = 'keep-1\nold-2\nkeep-3\nold-4\nkeep-5\n'
const MODIFIED_TEXT = 'keep-1\nnew-2\nkeep-3\nnew-4\nkeep-5\n'

let activeCleanup: (() => void) | null = null

function runKey(container: HTMLElement, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init
  })
  container.dispatchEvent(event)
  return event
}

function modInit(): KeyboardEventInit {
  return getShortcutPlatform() === 'darwin' ? { metaKey: true } : { ctrlKey: true }
}

async function setupController(): Promise<{
  editor: editor.IStandaloneCodeEditor
  container: HTMLElement
  views: (QuickDiffPeekView | null)[]
  widget: FakeWidget
}> {
  const widget = fakePeekWidget()
  mocks.createWidget.mockReturnValue(widget)
  const outerModel = createMutableTextModel(MODIFIED_TEXT)
  const { editor, container, gutterDecorations } = createFakeEditor(outerModel)
  mocks.resolveTarget.mockResolvedValue({
    git: { target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' },
    relativePath: 'src/a.ts'
  })
  mocks.loadBaseline.mockResolvedValue({ text: BASELINE_TEXT, canRevert: false })
  mocks.isObserved.mockReturnValue(true)
  mocks.statusEntries.mockReturnValue([])
  mocks.canStage.mockResolvedValue(false)
  const views: (QuickDiffPeekView | null)[] = []
  const controller = installQuickDiff({
    editor,
    fileId: 'file-1',
    fileName: 'a.ts',
    readOnly: false,
    visible: true,
    save: vi.fn(),
    onPeekChange: (view) => {
      views.push(view)
    }
  })
  activeCleanup = () => {
    controller.dispose()
    container.remove()
  }
  await vi.waitFor(() => {
    expect(gutterDecorations.set).toHaveBeenCalledWith(
      expect.arrayContaining([expect.any(Object), expect.any(Object)])
    )
  })
  return { editor, container, views, widget }
}

beforeEach(() => {
  mocks.createWidget.mockReset()
  mocks.resolveTarget.mockReset()
  mocks.loadBaseline.mockReset()
  mocks.isObserved.mockReset()
  mocks.statusEntries.mockReset()
  mocks.canStage.mockReset()
  mocks.setKeybindings({})
})

afterEach(() => {
  activeCleanup?.()
  activeCleanup = null
  document.body.innerHTML = ''
  vi.clearAllMocks()
})

describe('quick diff controller keybindings', () => {
  it('moves the cursor to the next and previous change with Alt+F5 and Alt+Shift+F5', async () => {
    const { editor, container, views, widget } = await setupController()

    const nextEvent = runKey(container, { key: 'F5', altKey: true })
    expect(nextEvent.defaultPrevented).toBe(true)
    expect(editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 2, column: 1 })
    expect(editor.revealPositionInCenter).toHaveBeenLastCalledWith({ lineNumber: 2, column: 1 })

    runKey(container, { key: 'F5', altKey: true })
    expect(editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 4, column: 1 })

    runKey(container, { key: 'F5', altKey: true })
    expect(editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 2, column: 1 })

    const previousEvent = runKey(container, { key: 'F5', altKey: true, shiftKey: true })
    expect(previousEvent.defaultPrevented).toBe(true)
    expect(editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 4, column: 1 })

    runKey(container, { key: 'F5', altKey: true, shiftKey: true })
    expect(editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 2, column: 1 })

    expect(views).toEqual([])
    expect(mocks.createWidget).not.toHaveBeenCalled()
    expect(widget.place).not.toHaveBeenCalled()
  })

  it('opens the peek at the next and previous change with Alt+F3 and Alt+Shift+F3', async () => {
    const { editor, container, views, widget } = await setupController()

    const showNextEvent = runKey(container, { key: 'F3', altKey: true })
    expect(showNextEvent.defaultPrevented).toBe(true)
    expect(views).toHaveLength(1)
    expect(views[0]).toEqual(
      expect.objectContaining({
        fileName: 'a.ts',
        index: 0,
        count: 2,
        headerNode: widget.headerNode
      })
    )
    expect(widget.place).toHaveBeenLastCalledWith(
      expect.objectContaining({ modifiedStartLineNumber: 2, modifiedEndLineNumber: 2 }),
      true
    )
    expect(widget.revealChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ modifiedStartLineNumber: 2, modifiedEndLineNumber: 2 })
    )
    expect(editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 2, column: 1 })
    expect(editor.focus).toHaveBeenCalled()

    runKey(container, { key: 'F3', altKey: true })
    expect(views).toHaveLength(2)
    expect(views[1]).toEqual(expect.objectContaining({ index: 1, count: 2 }))
    expect(editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 4, column: 1 })

    const showPreviousEvent = runKey(container, { key: 'F3', altKey: true, shiftKey: true })
    expect(showPreviousEvent.defaultPrevented).toBe(true)
    expect(views).toHaveLength(3)
    expect(views[2]).toEqual(expect.objectContaining({ index: 0, count: 2 }))

    runKey(container, { key: 'F3', altKey: true, shiftKey: true })
    expect(views).toHaveLength(4)
    expect(views[3]).toEqual(expect.objectContaining({ index: 1, count: 2 }))
  })

  it('ignores the default chords after rebinding and responds to the new chords', async () => {
    mocks.setKeybindings({
      'editor.quickDiff.goToNextChange': ['Mod+Shift+U'],
      'editor.quickDiff.goToPreviousChange': ['Mod+Shift+I'],
      'editor.quickDiff.showNextChange': ['Mod+Shift+Y'],
      'editor.quickDiff.showPreviousChange': ['Mod+Shift+H']
    })
    const { editor, container, views } = await setupController()

    for (const init of [
      { key: 'F5', altKey: true },
      { key: 'F5', altKey: true, shiftKey: true },
      { key: 'F3', altKey: true },
      { key: 'F3', altKey: true, shiftKey: true }
    ]) {
      const event = runKey(container, init)
      expect(event.defaultPrevented).toBe(false)
    }
    expect(editor.setPosition).not.toHaveBeenCalled()
    expect(views).toEqual([])
    expect(mocks.createWidget).not.toHaveBeenCalled()

    const reboundNext = runKey(container, {
      key: 'U',
      code: 'KeyU',
      shiftKey: true,
      ...modInit()
    })
    expect(reboundNext.defaultPrevented).toBe(true)
    expect(editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 2, column: 1 })

    const reboundPrevious = runKey(container, {
      key: 'I',
      code: 'KeyI',
      shiftKey: true,
      ...modInit()
    })
    expect(reboundPrevious.defaultPrevented).toBe(true)
    expect(editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 4, column: 1 })
    editor.setPosition({ lineNumber: 1, column: 1 })

    const reboundShowNext = runKey(container, {
      key: 'Y',
      code: 'KeyY',
      shiftKey: true,
      ...modInit()
    })
    expect(reboundShowNext.defaultPrevented).toBe(true)
    expect(views).toHaveLength(1)
    expect(views[0]).toEqual(expect.objectContaining({ index: 0, count: 2 }))

    const reboundShowPrevious = runKey(container, {
      key: 'H',
      code: 'KeyH',
      shiftKey: true,
      ...modInit()
    })
    expect(reboundShowPrevious.defaultPrevented).toBe(true)
    expect(views).toHaveLength(2)
    expect(views[1]).toEqual(expect.objectContaining({ index: 1, count: 2 }))
  })
})
