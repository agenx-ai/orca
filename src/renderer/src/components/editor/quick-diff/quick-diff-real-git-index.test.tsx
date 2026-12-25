// @vitest-environment happy-dom
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Monaco from 'monaco-editor'
import type { QuickDiffChange } from './quick-diff-changes'
import type { QuickDiffPeekView } from './quick-diff-peek'
import type { QuickDiffController } from './quick-diff-controller'
import { installQuickDiff } from './quick-diff-controller'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import type * as ScmRepoStatusRead from '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read'
import type * as GitBlameTarget from '../blame/git-blame-target'
import { removeTree } from '../../../../../shared/file-write/windows-transient-lock-removal'
import { installRealWorkerThreadChildProcesses } from '../../../../../main/worker-thread-child-process/worker-thread-child-process-real.test-fixtures'
import { stageFileContent } from '../../../../../main/git/source-control/mutations/stage-content'
import { getDiff } from '../../../../../main/git/source-control/diffs/file-diff'

installRealWorkerThreadChildProcesses()

const mocks = vi.hoisted(() => ({
  createWidget: vi.fn(),
  readScmRepoStatus: vi.fn(),
  toastInfo: vi.fn(),
  toastError: vi.fn()
}))

const repoState = vi.hoisted((): { path: string } => ({ path: '' }))

vi.mock('sonner', () => ({ toast: { info: mocks.toastInfo, error: mocks.toastError } }))
vi.mock('monaco-editor/esm/vs/editor/standalone/browser/standaloneServices.js', () => ({
  StandaloneServices: { get: () => null }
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
vi.mock('./quick-diff-worker-diff', () => ({
  QUICK_DIFF_MAX_COMPUTATION_MS: 1000,
  computeQuickDiffChanges: (
    original: Monaco.editor.ITextModel,
    modified: Monaco.editor.ITextModel
  ) => Promise.resolve(computeLineChanges(original, modified))
}))
vi.mock('./quick-diff-peek-widget', () => ({
  QUICK_DIFF_ESCAPE_WHEN: '!suggestWidgetVisible && !parameterHintsVisible && !renameInputVisible',
  createQuickDiffPeekWidget: mocks.createWidget
}))
vi.mock('@/runtime/files/reads/runtime-directory-read', () => ({
  readRuntimeDirectory: () => Promise.resolve([])
}))
vi.mock(
  '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read',
  async (importOriginal) => {
    const actual = await importOriginal<typeof ScmRepoStatusRead>()
    return { ...actual, readScmRepoStatus: mocks.readScmRepoStatus }
  }
)
vi.mock('../blame/git-blame-target', async (importOriginal) => {
  const actual = await importOriginal<typeof GitBlameTarget>()
  return {
    ...actual,
    resolveGitBlameTarget: () => ({
      git: {
        target: { kind: 'local' as const },
        worktreeId: currentWorktreeId(),
        worktreePath: repoState.path
      },
      relativePath: 'sample.ts'
    }),
    loadUnpublishedFolderBlameTarget: () => null
  }
})

function currentWorktreeId(): string {
  return `repo-qdiff::${repoState.path}`
}
const FILE_ID = 'file-qdiff-real-index'

const BASE_TEXT = 'keep-1\nold-2\nkeep-3\nold-4\nkeep-5\n'
const INDEX_TEXT = 'keep-1\nindex-2\nkeep-3\nold-4\nkeep-5\n'
const DISK_TEXT = 'keep-1\ndisk-2\nkeep-3\ndisk-4\nkeep-5\n'

function executableGit(args: string[]): string {
  if (!repoState.path) {
    throw new Error('expected repo')
  }
  return execFileSync('git', ['-C', repoState.path, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(repoState.path) }
  })
}

function currentIndexText(): string {
  return executableGit(['show', ':sample.ts'])
}

function createMutableTextModel(initialText: string, language = 'typescript') {
  let value = initialText
  let versionId = 1
  let disposed = false
  const model: Monaco.editor.ITextModel = Object.assign(Object.create(null), {
    getValue: () => value,
    setValue: (next: string) => {
      if (next === value) {
        return
      }
      value = next
      versionId += 1
    },
    getValueLength: () => value.length,
    getEOL: () => '\n',
    getLinesContent: () => value.split('\n'),
    getLineCount: () => value.split('\n').length,
    getLineContent: (line: number) => value.split('\n')[line - 1] ?? '',
    getLineMaxColumn: (line: number) => (value.split('\n')[line - 1] ?? '').length + 1,
    getVersionId: () => versionId,
    getAlternativeVersionId: () => versionId,
    getLanguageId: () => language,
    isDisposed: () => disposed,
    dispose: () => {
      disposed = true
    }
  })
  return model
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
    changes.push({
      originalStartLineNumber: start,
      originalEndLineNumber: line,
      modifiedStartLineNumber: start,
      modifiedEndLineNumber: line
    })
  }
  return changes
}

function offsetAt(model: Monaco.editor.ITextModel, line: number, column: number): number {
  const lines = model.getValue().split('\n')
  let offset = 0
  for (let index = 0; index < line - 1; index++) {
    offset += (lines[index]?.length ?? 0) + 1
  }
  return offset + column - 1
}

type FakeDecoration = {
  range: { startLineNumber: number; endLineNumber: number }
  options?: {
    linesDecorationsClassName?: string
    overviewRuler?: { color?: string }
    minimap?: { position?: number; color?: string }
  }
}

type FakeDecorationCollection = {
  length: number
  ranges: { startLineNumber: number; endLineNumber: number }[]
  setCalls: FakeDecoration[][]
  set: ReturnType<typeof vi.fn>
  clear: ReturnType<typeof vi.fn>
  getRange: (index: number) => { startLineNumber: number; endLineNumber: number } | null
}

function fakeCollection(): FakeDecorationCollection {
  const collection: FakeDecorationCollection = {
    length: 0,
    ranges: [],
    setCalls: [],
    set: vi.fn(),
    clear: vi.fn(),
    getRange: (index) => collection.ranges[index] ?? null
  }
  collection.set.mockImplementation((items: FakeDecoration[]) => {
    collection.ranges = items.map((item) => item.range)
    collection.length = items.length
    collection.setCalls.push(items.map((item) => ({ range: item.range, options: item.options })))
  })
  collection.clear.mockImplementation(() => {
    collection.ranges = []
    collection.length = 0
  })
  return collection
}

function createFakeEditor(initialText: string) {
  const model = createMutableTextModel(initialText)
  const container = document.createElement('div')
  document.body.appendChild(container)
  const gutter = fakeCollection()
  const anchor = fakeCollection()
  let collections = 0
  let cursor = { lineNumber: 1, column: 1 }
  let focused = true
  const contentListeners = new Set<() => void>()
  let mouseDown: ((event: unknown) => void) | null = null
  let mouseUp: ((event: unknown) => void) | null = null
  const edits: { range: Monaco.IRange; text: string }[] = []
  const editor: Monaco.editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
    createContextKey: () => ({ set: vi.fn() }),
    createDecorationsCollection: () => {
      collections += 1
      return collections === 1 ? gutter : anchor
    },
    addAction: () => ({ dispose: () => {} }),
    onMouseDown: (handler: (event: unknown) => void) => {
      mouseDown = handler
      return { dispose: () => {} }
    },
    onMouseUp: (handler: (event: unknown) => void) => {
      mouseUp = handler
      return { dispose: () => {} }
    },
    onDidChangeModelContent: (handler: () => void) => {
      contentListeners.add(handler)
      return { dispose: () => contentListeners.delete(handler) }
    },
    onDidChangeModel: () => ({ dispose: () => {} }),
    onDidFocusEditorText: () => ({ dispose: () => {} }),
    getContainerDomNode: () => container,
    hasTextFocus: () => focused,
    setPosition: vi.fn((next: { lineNumber: number; column: number }) => {
      cursor = next
    }),
    revealPositionInCenter: vi.fn(),
    focus: vi.fn(),
    getPosition: () => cursor,
    getModel: () => model,
    getValue: () => model.getValue(),
    executeEdits: (_source: string, next: { range: Monaco.IRange; text: string }[]) => {
      for (const edit of next) {
        edits.push(edit)
        const value = model.getValue()
        const start = offsetAt(model, edit.range.startLineNumber, edit.range.startColumn)
        const end = offsetAt(model, edit.range.endLineNumber, edit.range.endColumn)
        model.setValue(value.slice(0, start) + edit.text + value.slice(end))
      }
      for (const listener of contentListeners) {
        listener()
      }
    },
    pushUndoStop: vi.fn(),
    setSelections: vi.fn()
  })
  const clickGutterLine = (lineNumber: number): void => {
    const element = document.createElement('span')
    element.className = 'orca-quick-diff-glyph orca-quick-diff-modify'
    Object.defineProperty(element, 'offsetLeft', { value: 0, configurable: true })
    const target = Object.assign(Object.create(null), {
      type: 4,
      element,
      position: { lineNumber, column: 1 },
      mouseColumn: 1,
      range: {
        startLineNumber: lineNumber,
        startColumn: 1,
        endLineNumber: lineNumber,
        endColumn: 1
      },
      detail: { offsetX: 0 }
    })
    const downEvent = Object.assign(Object.create(null), {
      target,
      event: {
        leftButton: true,
        browserEvent: new MouseEvent('mousedown'),
        middleButton: false,
        rightButton: false,
        buttons: 1,
        target: element,
        detail: 1,
        posx: 0,
        posy: 0,
        ctrlKey: false,
        shiftKey: false,
        altKey: false,
        metaKey: false,
        timestamp: 0,
        defaultPrevented: false,
        preventDefault: () => {},
        stopPropagation: () => {}
      }
    })
    mouseDown?.(downEvent)
    mouseUp?.(Object.assign(Object.create(null), { target }))
  }
  const editModel = (nextText: string): void => {
    model.setValue(nextText)
    for (const listener of contentListeners) {
      listener()
    }
  }
  return {
    editor,
    model,
    container,
    gutter,
    anchor,
    edits,
    clickGutterLine,
    editModel,
    setFocused: (next: boolean) => {
      focused = next
    }
  }
}

type FakeWidget = {
  headerNode: HTMLElement
  placed: { change: QuickDiffChange; reveal: boolean }[]
  revealed: QuickDiffChange[]
  readOnlyValues: boolean[]
  hasFocusValue: boolean
  disposed: boolean
  place: ReturnType<typeof vi.fn>
  revealChange: ReturnType<typeof vi.fn>
  setReadOnly: ReturnType<typeof vi.fn>
  hasFocus: () => boolean
  dispose: ReturnType<typeof vi.fn>
}

function createFakeWidget(initialReadOnly = false): FakeWidget {
  const headerNode = document.createElement('div')
  document.body.appendChild(headerNode)
  const widget: FakeWidget = {
    headerNode,
    placed: [],
    revealed: [],
    readOnlyValues: initialReadOnly ? [true] : [],
    hasFocusValue: false,
    disposed: false,
    place: vi.fn(),
    revealChange: vi.fn(),
    setReadOnly: vi.fn(),
    hasFocus: () => widget.hasFocusValue,
    dispose: vi.fn()
  }
  widget.place.mockImplementation((change: QuickDiffChange, reveal: boolean) => {
    widget.placed.push({ change, reveal })
  })
  widget.revealChange.mockImplementation((change: QuickDiffChange) => {
    widget.revealed.push(change)
  })
  widget.setReadOnly.mockImplementation((next: boolean) => {
    widget.readOnlyValues.push(next)
  })
  widget.dispose.mockImplementation(() => {
    widget.disposed = true
    headerNode.remove()
  })
  return widget
}

type Harness = {
  editor: Monaco.editor.IStandaloneCodeEditor
  model: Monaco.editor.ITextModel
  gutter: FakeDecorationCollection
  anchor: FakeDecorationCollection
  edits: { range: Monaco.IRange; text: string }[]
  clickGutterLine: (lineNumber: number) => void
  editModel: (nextText: string) => void
  widgets: FakeWidget[]
  views: (QuickDiffPeekView | null)[]
  peekBaselineModels: Monaco.editor.ITextModel[]
  savedValues: string[]
  controller: QuickDiffController
  keyDown: (init: KeyboardEventInit) => KeyboardEvent
  dispose: () => void
}

let activeHarness: Harness | null = null

function seedStore(): OpenFile {
  const file: OpenFile = {
    id: FILE_ID,
    filePath: path.join(repoState.path, 'sample.ts'),
    relativePath: 'sample.ts',
    worktreeId: currentWorktreeId(),
    language: 'typescript',
    mode: 'edit',
    isDirty: false,
    runtimeEnvironmentId: null
  }
  useAppStore.setState({
    openFiles: [file],
    activeFileId: file.id,
    activeTabType: 'editor',
    statusBarVisible: false,
    statusBarItems: [],
    keybindings: {},
    gitStatusByWorktree: {},
    gitStatusHugeByWorktree: {},
    gitStatusHeadByWorktree: {}
  })
  useScmViewStore.setState({ scopeKey: null, repos: [] })
  return file
}

function startHarness(options?: { saveWritesDisk?: boolean }): Harness {
  const fake = createFakeEditor(DISK_TEXT)
  const widgets: FakeWidget[] = []
  const views: (QuickDiffPeekView | null)[] = []
  const peekBaselineModels: Monaco.editor.ITextModel[] = []
  const savedValues: string[] = []
  mocks.createWidget.mockImplementation(
    (_editor: unknown, original: Monaco.editor.ITextModel, readOnly: boolean) => {
      const widget = createFakeWidget(readOnly)
      widgets.push(widget)
      peekBaselineModels.push(original)
      return widget
    }
  )
  const controller = installQuickDiff({
    editor: fake.editor,
    fileId: FILE_ID,
    fileName: 'sample.ts',
    readOnly: false,
    visible: true,
    save: () => {
      const value = fake.editor.getValue()
      savedValues.push(value)
      if (options?.saveWritesDisk) {
        writeFileSync(path.join(repoState.path, 'sample.ts'), value)
      }
    },
    onPeekChange: (view) => {
      views.push(view)
    }
  })
  const harness: Harness = {
    editor: fake.editor,
    model: fake.model,
    gutter: fake.gutter,
    anchor: fake.anchor,
    edits: fake.edits,
    clickGutterLine: fake.clickGutterLine,
    editModel: fake.editModel,
    widgets,
    views,
    peekBaselineModels,
    savedValues,
    controller,
    keyDown: (init) => {
      const event = new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        ...init
      })
      fake.container.dispatchEvent(event)
      return event
    },
    dispose: () => {
      controller.dispose()
      fake.container.remove()
    }
  }
  activeHarness = harness
  return harness
}

function latestView(harness: Harness): QuickDiffPeekView {
  const view = harness.views.at(-1)
  if (!view) {
    throw new Error('expected a peek view')
  }
  return view
}

function latestGutterLines(harness: Harness): number[] {
  const last = harness.gutter.setCalls.at(-1) ?? []
  return last.map((item) => item.range.startLineNumber)
}

function installWindowGitApi(): void {
  vi.stubGlobal('api', {
    git: {
      diff: (request: {
        worktreePath: string
        filePath: string
        staged: boolean
        compareAgainstHead?: boolean
        oldPath?: string
      }) =>
        getDiff(
          request.worktreePath,
          request.filePath,
          request.staged,
          request.compareAgainstHead === true
        ),
      stageContent: (request: { worktreePath: string; filePath: string; content: string }) =>
        stageFileContent(request.worktreePath, request.filePath, request.content)
    }
  })
}

beforeEach(() => {
  repoState.path = mkdtempSync(path.join(tmpdir(), 'orca-qdiff-real-index-'))
  executableGit(['init', '-q', '-b', 'main'])
  executableGit(['config', 'user.name', 'Orca Tester'])
  executableGit(['config', 'user.email', 'tester@example.com'])
  executableGit(['config', 'core.autocrlf', 'false'])
  executableGit(['config', 'commit.gpgsign', 'false'])
  executableGit(['config', 'core.hooksPath', '.git/hooks'])
  writeFileSync(path.join(repoState.path, 'sample.ts'), BASE_TEXT)
  executableGit(['add', 'sample.ts'])
  executableGit(['commit', '-q', '-m', 'Base sample'])
  writeFileSync(path.join(repoState.path, 'sample.ts'), INDEX_TEXT)
  executableGit(['add', 'sample.ts'])
  writeFileSync(path.join(repoState.path, 'sample.ts'), DISK_TEXT)
  mocks.toastInfo.mockReset()
  mocks.toastError.mockReset()
  mocks.readScmRepoStatus.mockReset()
  mocks.readScmRepoStatus.mockResolvedValue(undefined)
  mocks.createWidget.mockReset()
  installWindowGitApi()
  seedStore()
})

afterEach(async () => {
  activeHarness?.dispose()
  activeHarness = null
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
  vi.clearAllMocks()
  if (repoState.path) {
    await removeTree(repoState.path)
    repoState.path = ''
  }
})

describe('quick diff against real index baseline', () => {
  it('draws gutter, overview ruler and minimap marks for the same index hunks that navigation and the peek use', async () => {
    const harness = startHarness()
    await vi.waitFor(() => {
      expect(latestGutterLines(harness)).toEqual([2, 4])
    })
    const gutterMarks = harness.gutter.setCalls.at(-1) ?? []
    expect(gutterMarks).toHaveLength(2)
    expect(gutterMarks.map((item) => item.range.startLineNumber)).toEqual([2, 4])
    for (const item of gutterMarks) {
      const options = item.options
      if (!options) {
        throw new Error('expected decoration options')
      }
      expect(options).toMatchObject({
        linesDecorationsClassName: expect.stringContaining('orca-quick-diff-glyph'),
        overviewRuler: expect.objectContaining({ color: expect.any(String) }),
        minimap: expect.objectContaining({ color: expect.any(String) })
      })
      expect(options.linesDecorationsClassName).toContain('orca-quick-diff-modify')
      expect(options.overviewRuler?.color).toMatch(/^#[0-9A-Fa-f]{6}99$/)
      expect(options.minimap?.position).toBe(2)
    }

    const firstNext = harness.keyDown({ key: 'F5', altKey: true })
    expect(firstNext.defaultPrevented).toBe(true)
    expect(harness.editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 2, column: 1 })
    harness.keyDown({ key: 'F5', altKey: true })
    expect(harness.editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 4, column: 1 })
    harness.keyDown({ key: 'F5', altKey: true })
    expect(harness.editor.setPosition).toHaveBeenLastCalledWith({ lineNumber: 2, column: 1 })

    const showNext = harness.keyDown({ key: 'F3', altKey: true })
    expect(showNext.defaultPrevented).toBe(true)
    const view = latestView(harness)
    expect(view).toMatchObject({ fileName: 'sample.ts', index: 0, count: 2 })
    const widget = harness.widgets.at(-1)
    expect(widget?.placed.at(-1)?.change).toMatchObject({
      originalStartLineNumber: 2,
      originalEndLineNumber: 2,
      modifiedStartLineNumber: 2,
      modifiedEndLineNumber: 2
    })
    expect(harness.peekBaselineModels.at(-1)?.getValue()).toBe(currentIndexText())
    expect(currentIndexText()).toBe(INDEX_TEXT)
  })
})

describe('quick diff gutter click peek stage and revert', () => {
  it('opens the clicked hunk in the peek, stages only that index hunk, then reverts and saves only the target disk hunk', async () => {
    const harness = startHarness({ saveWritesDisk: true })
    await vi.waitFor(() => {
      expect(latestGutterLines(harness)).toEqual([2, 4])
    })

    harness.clickGutterLine(2)
    const firstView = latestView(harness)
    expect(firstView).toMatchObject({ index: 0, count: 2 })
    expect(firstView.stage).toBeTypeOf('function')
    expect(firstView.revert).toBeTypeOf('function')
    expect(harness.widgets.at(-1)?.placed.at(-1)?.change).toMatchObject({
      modifiedStartLineNumber: 2,
      modifiedEndLineNumber: 2
    })
    expect(harness.peekBaselineModels.at(-1)?.getValue()).toBe(INDEX_TEXT)

    firstView.stage?.()
    await vi.waitFor(() => {
      expect(currentIndexText()).toBe('keep-1\ndisk-2\nkeep-3\nold-4\nkeep-5\n')
    })
    expect(readFileSync(path.join(repoState.path, 'sample.ts'), 'utf8')).toBe(DISK_TEXT)
    await vi.waitFor(() => {
      expect(harness.widgets.at(-1)?.disposed).toBe(true)
      expect(latestGutterLines(harness)).toEqual([4])
    })

    harness.clickGutterLine(4)
    const secondView = latestView(harness)
    expect(secondView).toMatchObject({ index: 0, count: 1 })
    expect(harness.widgets.at(-1)?.placed.at(-1)?.change).toMatchObject({
      originalStartLineNumber: 4,
      originalEndLineNumber: 4,
      modifiedStartLineNumber: 4,
      modifiedEndLineNumber: 4
    })
    expect(harness.peekBaselineModels.at(-1)?.getValue()).toBe(
      'keep-1\ndisk-2\nkeep-3\nold-4\nkeep-5\n'
    )

    secondView.revert?.()
    await vi.waitFor(() => {
      expect(harness.savedValues).toHaveLength(1)
    })
    expect(harness.savedValues[0]).toBe('keep-1\ndisk-2\nkeep-3\nold-4\nkeep-5\n')
    expect(readFileSync(path.join(repoState.path, 'sample.ts'), 'utf8')).toBe(
      'keep-1\ndisk-2\nkeep-3\nold-4\nkeep-5\n'
    )
    expect(currentIndexText()).toBe('keep-1\ndisk-2\nkeep-3\nold-4\nkeep-5\n')
    expect(harness.edits).toHaveLength(1)
    expect(harness.edits[0]?.range).toMatchObject({ startLineNumber: 4, endLineNumber: 4 })
    expect(harness.edits[0]?.text).toBe('old-4')
  })
})

describe('quick diff peek stale baseline and model version rejection', () => {
  it('rejects a peek revert after the real index changed and refreshes the baseline and peek', async () => {
    const harness = startHarness()
    await vi.waitFor(() => {
      expect(latestGutterLines(harness)).toEqual([2, 4])
    })
    harness.clickGutterLine(2)
    const view = latestView(harness)
    expect(view.index).toBe(0)
    const staleWidget = harness.widgets.at(-1)

    const externalIndex = 'keep-1\nexternal-2\nkeep-3\nold-4\nkeep-5\n'
    await stageFileContent(repoState.path, 'sample.ts', externalIndex)
    view.revert?.()

    await vi.waitFor(() => {
      expect(mocks.toastInfo).toHaveBeenCalledWith('Index has changed, refreshed.')
    })
    expect(harness.edits).toHaveLength(0)
    expect(harness.savedValues).toHaveLength(0)
    expect(readFileSync(path.join(repoState.path, 'sample.ts'), 'utf8')).toBe(DISK_TEXT)
    expect(currentIndexText()).toBe(externalIndex)
    expect(mocks.readScmRepoStatus).toHaveBeenCalled()
    await vi.waitFor(() => {
      expect(harness.peekBaselineModels.at(-1)?.getValue()).toBe(externalIndex)
    })
    expect(staleWidget?.disposed).toBe(false)
    await vi.waitFor(() => {
      expect(staleWidget?.revealed.length ?? 0).toBeGreaterThan(0)
    })
    expect(latestView(harness)).toMatchObject({ index: 0, count: 2 })
    expect(harness.widgets.at(-1)?.placed.at(-1)?.change).toMatchObject({
      modifiedStartLineNumber: 2,
      modifiedEndLineNumber: 2
    })
  })

  it('rejects a peek revert when the model changes while baseline verification is in flight', async () => {
    const harness = startHarness()
    await vi.waitFor(() => {
      expect(latestGutterLines(harness)).toEqual([2, 4])
    })
    harness.clickGutterLine(2)
    const view = latestView(harness)
    expect(view.index).toBe(0)
    const widget = harness.widgets.at(-1)

    let releaseDiff: () => void = () => {}
    let verificationStarted: () => void = () => {}
    const started = new Promise<void>((resolve) => {
      verificationStarted = resolve
    })
    const pending = new Promise<void>((resolve) => {
      releaseDiff = resolve
    })
    const originalDiff = window.api.git.diff
    let held = false
    vi.stubGlobal('api', {
      ...window.api,
      git: {
        ...window.api.git,
        diff: async (request: Parameters<typeof originalDiff>[0]) => {
          if (!held && harness.views.at(-1)?.revert && view.index === 0) {
            held = true
            verificationStarted()
            await pending
          }
          return originalDiff(request)
        }
      }
    })

    view.revert?.()
    await started
    harness.editModel('keep-1\ndisk-2\nkeep-3\nold-4\nkeep-5\n')
    releaseDiff()

    await vi.waitFor(() => {
      expect(latestView(harness)).toMatchObject({ index: 0, count: 1 })
    })
    expect(harness.edits).toHaveLength(0)
    expect(harness.savedValues).toHaveLength(0)
    expect(readFileSync(path.join(repoState.path, 'sample.ts'), 'utf8')).toBe(DISK_TEXT)
    expect(currentIndexText()).toBe(INDEX_TEXT)
    expect(latestView(harness)).toMatchObject({ index: 0, count: 1 })
    expect(widget?.placed.at(-1)?.change).toMatchObject({
      modifiedStartLineNumber: 2,
      modifiedEndLineNumber: 2
    })
  })
})

describe('quick diff peek blocks revert for a failed checkout conversion', () => {
  it('omits peek revert and opens read-only when the index side failed filter conversion', async () => {
    const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:abc\n'
    writeFileSync(path.join(repoState.path, 'sample.ts'), pointer)
    executableGit(['add', 'sample.ts'])
    executableGit(['commit', '-q', '-m', 'Pointer sample'])
    writeFileSync(path.join(repoState.path, '.gitattributes'), 'sample.ts filter=missinglfs\n')
    executableGit(['config', 'filter.missinglfs.smudge', 'nonexistent-orca-smudge-filter'])
    executableGit(['config', 'filter.missinglfs.required', 'true'])
    writeFileSync(path.join(repoState.path, 'sample.ts'), DISK_TEXT)

    const harness = startHarness()
    await vi.waitFor(() => {
      expect(latestGutterLines(harness).length).toBeGreaterThan(0)
    })
    const firstLine = latestGutterLines(harness)[0]
    harness.clickGutterLine(firstLine)
    await vi.waitFor(() => {
      expect(harness.views.at(-1)?.index).toBe(0)
    })
    const view = latestView(harness)
    expect('revert' in view).toBe(false)
    const widget = harness.widgets.at(-1)
    expect(widget?.readOnlyValues[0]).toBe(true)
    expect(harness.peekBaselineModels.at(-1)?.getValue()).toBe(pointer)
    expect(harness.edits).toHaveLength(0)
    expect(harness.savedValues).toHaveLength(0)
    expect(readFileSync(path.join(repoState.path, 'sample.ts'), 'utf-8')).toBe(DISK_TEXT)
  })
})
