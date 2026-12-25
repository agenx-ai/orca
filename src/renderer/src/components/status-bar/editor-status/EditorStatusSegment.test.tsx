// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor
} from '@testing-library/react'
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import 'monaco-editor/esm/vs/editor/contrib/indentation/browser/indentation.js'
import 'monaco-editor/esm/vs/basic-languages/python/python.contribution.js'
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { stubCanvasMeasureText } from '@/test-support/monaco/canvas-measure-text-stub'
import { getDiskBaselineSignature } from '../../../../../shared/file-write/disk-baseline-signature'
import { registerActiveTextEditor } from '@/components/editor/monaco/active-text-editor-registry'
import { applyModelLanguage } from '@/lib/monaco-languages/plugin-syntax-editor-options'
import { requestEditorFileSave } from '@/components/editor/autosave/editor-autosave'
import { attachEditorAutosaveController } from '@/components/editor/autosave/editor-autosave-controller'
import { __clearSelfWriteRegistryForTests } from '@/components/editor/external-changes/editor-self-write-registry'
import { useEditorContentChangeHandler } from '@/components/editor/model-lifetime/buffer-text/use-editor-content-change-handler'
import { useMonacoContentSyncBridge } from '@/components/editor/model-lifetime/buffer-text/use-monaco-content-sync-bridge'
import { createFakeEditorDisk } from '@/components/editor/autosave/editor-autosave-controller-test-fixture'
import { useEditorLanguageOverride } from '@/components/editor/monaco/editor-language-override'
import { EditorStatusSegment } from './EditorStatusSegment'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeRpcClientWithLayoutApply(await importOriginal())
)
vi.mock('@/runtime/workspace-layout/frames/runtime-layout-client', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeLayoutClientWithTestFrames(await importOriginal())
)
vi.mock('@/lib/workspace/ownership/connection-context', () => ({
  getConnectionIdForFile: () => undefined
}))

const PATH_A = '/repo/a.txt'
const PATH_B = '/repo/b.txt'

const cleanups: (() => void)[] = []

function makeFile(id: string, filePath: string, content: string): OpenFile {
  return {
    id,
    filePath,
    relativePath: filePath.split('/').pop() ?? filePath,
    worktreeId: 'wt-1',
    language: 'plaintext',
    isDirty: false,
    mode: 'edit',
    lastKnownDiskSignature: getDiskBaselineSignature(content)
  }
}

function setEditorStore(files: OpenFile[], activeFileId: string): void {
  useAppStore.setState({
    activeWorktreeId: 'wt-1',
    activeTabType: 'editor',
    activeFileId,
    activeWorkspaceKey: null,
    activeWorkspaceExecutionHostId: 'local',
    worktreesByRepo: {
      'repo-1': [makeWorktree({ id: 'wt-1', repoId: 'repo-1', path: '/repo', hostId: 'local' })]
    },
    openFiles: files,
    editorDrafts: {},
    settings: null
  })
}

function mountEditor({
  fileId,
  text,
  language = 'plaintext',
  tabSize = 2,
  insertSpaces = true,
  slot = ''
}: {
  fileId: string
  text: string
  language?: string
  tabSize?: number
  insertSpaces?: boolean
  slot?: string
}) {
  const model = monaco.editor.createModel(
    text,
    language,
    monaco.Uri.parse(`inmemory://editor-status/${fileId}${slot}.txt`)
  )
  model.updateOptions({ tabSize, indentSize: tabSize, insertSpaces })
  const host = document.createElement('div')
  const editor = monaco.editor.create(host, {
    model,
    automaticLayout: false,
    minimap: { enabled: false },
    occurrencesHighlight: 'off'
  })
  const unregister = registerActiveTextEditor({
    editor,
    fileId,
    readOnly: false,
    floating: false,
    listLanguages: () => monaco.languages.getLanguages()
  })
  cleanups.push(() => {
    unregister()
    editor.dispose()
    model.dispose()
  })
  return { model, editor }
}

function mountContentSync(
  file: OpenFile,
  initialContent: string,
  model: monaco.editor.ITextModel,
  editor: monaco.editor.IStandaloneCodeEditor
): void {
  const changeHandler = renderHook(() =>
    useEditorContentChangeHandler({
      fileContents: { [file.id]: { content: initialContent, isBinary: false } },
      diffContents: {}
    })
  )
  renderHook(() =>
    useMonacoContentSyncBridge({
      editorRef: { current: editor },
      mountedEditor: editor,
      content: initialContent,
      contentRef: { current: initialContent },
      contentSyncModeRef: { current: 'undoable' },
      modelKey: model.uri.toString(),
      fileId: file.id,
      onContentChange: (value) => changeHandler.result.current(file, value)
    })
  )
}

function renderSegment(): void {
  render(
    <TranslationScopeProvider>
      <TooltipProvider delayDuration={0}>
        <EditorStatusSegment />
      </TooltipProvider>
    </TranslationScopeProvider>
  )
}

async function showTooltip(button: HTMLElement): Promise<string> {
  fireEvent.blur(button)
  fireEvent.keyDown(document, { key: 'Tab' })
  fireEvent.focus(button)
  const tooltip = await screen.findByRole('tooltip')
  return tooltip.textContent ?? ''
}

async function advanceFrames(count = 2): Promise<void> {
  await act(async () => {
    for (let index = 0; index < count; index += 1) {
      vi.advanceTimersByTime(17)
      await Promise.resolve()
    }
  })
}

function openDropdown(trigger: HTMLElement): void {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: 'mouse' })
  fireEvent.click(trigger)
}

async function pickMenuItem(name: string): Promise<void> {
  const item = await screen.findByRole('menuitem', { name })
  fireEvent.click(item)
  await advanceFrames(3)
}

async function pickRadioItem(name: string): Promise<void> {
  const item = await screen.findByRole('menuitemradio', { name })
  fireEvent.click(item)
  await advanceFrames(3)
}

function bytesOf(content: string): number[] {
  return [...new TextEncoder().encode(content)]
}

function expectOnlyCrlfBytes(content: string): void {
  const bytes = bytesOf(content)
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] === 10) {
      expect(bytes[index - 1]).toBe(13)
    }
  }
  expect(bytes).toContain(13)
  expect(bytes).toContain(10)
  expect(content.includes('\r\n')).toBe(true)
  expect(content.replace(/\r\n/g, '')).not.toContain('\n')
  expect(content.replace(/\r\n/g, '')).not.toContain('\r')
}

function expectOnlyLfBytes(content: string): void {
  const bytes = bytesOf(content)
  expect(bytes).toContain(10)
  expect(bytes).not.toContain(13)
  expect(content.includes('\n')).toBe(true)
  expect(content.includes('\r')).toBe(false)
}

function LanguageAppliedEditor({
  model,
  baseLanguage,
  testId
}: {
  model: monaco.editor.ITextModel
  baseLanguage: string
  testId: string
}): React.JSX.Element {
  const language = useEditorLanguageOverride(model.uri.toString(), baseLanguage)
  useEffect(() => {
    applyModelLanguage([model], language, model.uri.path)
  }, [model, language])
  return <span data-testid={testId}>{language}</span>
}

let disposeController: (() => void) | null = null
let disk = createFakeEditorDisk()
let originalClipboardItemDescriptor: PropertyDescriptor | undefined
let originalClipboardDescriptor: PropertyDescriptor | undefined

beforeEach(async () => {
  await setRendererUiLanguage('en')
  originalClipboardItemDescriptor = Object.getOwnPropertyDescriptor(window, 'ClipboardItem')
  originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  stubCanvasMeasureText()
  useAppStore.setState(useAppStore.getInitialState(), true)
  disk = createFakeEditorDisk({ [PATH_A]: '', [PATH_B]: '' })
  Object.assign(window, { api: { fs: disk.fs } })
  class ClipboardItemStub {
    data: Record<string, Promise<unknown>>
    constructor(data: Record<string, Promise<unknown>>) {
      this.data = data
    }
  }
  Object.defineProperty(window, 'ClipboardItem', {
    configurable: true,
    value: ClipboardItemStub
  })
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      write: (items: readonly { data: Record<string, Promise<unknown>> }[]) => {
        for (const item of items) {
          for (const promise of Object.values(item.data)) {
            promise.catch(() => {})
          }
        }
        return Promise.resolve()
      }
    }
  })
})

afterEach(async () => {
  cleanup()
  for (const dispose of cleanups.splice(0)) {
    dispose()
  }
  disposeController?.()
  disposeController = null
  __clearSelfWriteRegistryForTests()
  vi.useRealTimers()
  vi.restoreAllMocks()
  if (originalClipboardItemDescriptor) {
    Object.defineProperty(window, 'ClipboardItem', originalClipboardItemDescriptor)
  } else {
    Reflect.deleteProperty(window, 'ClipboardItem')
  }
  if (originalClipboardDescriptor) {
    Object.defineProperty(navigator, 'clipboard', originalClipboardDescriptor)
  } else {
    Reflect.deleteProperty(navigator, 'clipboard')
  }
  Reflect.deleteProperty(window, 'api')
  useAppStore.setState(useAppStore.getInitialState(), true)
  await setRendererUiLanguage('en')
})

describe('editor status bar selection, split focus and go to line', () => {
  it('shows the tab-expanded Ln/Col of the focused split editor and jumps to line on click', async () => {
    const fileA = makeFile('split-a', PATH_A, 'hello\nworld')
    const fileB = makeFile('split-b', PATH_B, '\tabc\ndef')
    setEditorStore([fileA, fileB], fileA.id)
    const first = mountEditor({ fileId: fileA.id, text: 'hello\nworld', slot: '-split' })
    const second = mountEditor({
      fileId: fileB.id,
      text: '\tabc\ndef',
      tabSize: 4,
      slot: '-split'
    })
    first.editor.setPosition({ lineNumber: 1, column: 3 })
    second.editor.setPosition({ lineNumber: 2, column: 2 })
    renderSegment()

    const firstPosition = await screen.findByRole('button', { name: 'Ln 1, Col 3' })
    expect(firstPosition).toBeTruthy()

    // Focusing a second split of the same workspace changes the active editor id and promotes it.
    const previousActive = useAppStore.getState().activeFileId
    act(() => {
      useAppStore.setState({ activeFileId: fileB.id })
    })
    await act(async () => {
      second.editor.focus()
      await Promise.resolve()
    })
    expect(await screen.findByRole('button', { name: 'Ln 2, Col 2' })).toBeTruthy()

    await act(async () => {
      second.editor.setPosition({ lineNumber: 1, column: 4 })
    })
    await advanceFrames(2)
    const tabbed = await screen.findByRole('button', { name: 'Ln 1, Col 7' })
    expect(tabbed).toBeTruthy()

    // Focusing the first split again shows its own Ln/Col.
    act(() => {
      useAppStore.setState({ activeFileId: previousActive ?? fileA.id })
    })
    await act(async () => {
      first.editor.focus()
      await Promise.resolve()
    })
    expect(await screen.findByRole('button', { name: 'Ln 1, Col 3' })).toBeTruthy()

    const run = vi.fn()
    const originalGetAction = first.editor.getAction.bind(first.editor)
    vi.spyOn(first.editor, 'getAction').mockImplementation((id: string) => {
      const action = originalGetAction(id)
      if (id !== 'editor.action.gotoLine') {
        return action
      }
      return action ? { ...action, run } : null
    })
    fireEvent.click(screen.getByRole('button', { name: 'Ln 1, Col 3' }))
    await act(async () => {
      await Promise.resolve()
    })
    expect(run).toHaveBeenCalledTimes(1)
  })
})

describe('editor status bar indentation and line ending menus', () => {
  it('applies indentation and CRLF choices to the active editor and saves CRLF bytes with tab indentation', async () => {
    const content = 'function f() {\n  return 1\n}\n'
    const file = makeFile('a', PATH_A, content)
    disk = createFakeEditorDisk({ [PATH_A]: content })
    Object.assign(window, { api: { fs: disk.fs } })
    setEditorStore([file], file.id)
    disposeController = attachEditorAutosaveController(useAppStore)
    const { model, editor } = mountEditor({ fileId: file.id, text: content })
    mountContentSync(file, content, model, editor)
    renderSegment()

    const menu = await screen.findByRole('button', { name: 'Spaces: 2' })
    openDropdown(menu)
    await pickMenuItem('Convert Indentation to Tabs')

    expect(model.getValue()).toBe('function f() {\n\treturn 1\n}\n')
    expect(model.getOptions().insertSpaces).toBe(false)
    expect(screen.getByRole('button', { name: 'Tab Size: 2' })).toBeTruthy()

    openDropdown(screen.getByRole('button', { name: 'LF' }))
    await pickRadioItem('CRLF')

    expect(model.getEOL()).toBe('\r\n')
    expect(model.getValue()).toBe('function f() {\r\n\treturn 1\r\n}\r\n')
    expect(screen.getByRole('button', { name: 'CRLF' })).toBeTruthy()

    await act(async () => {
      await requestEditorFileSave({ fileId: file.id, fallbackContent: model.getValue() })
    })
    expect(disk.fs.writeFile).toHaveBeenCalledTimes(1)
    const written = disk.files.get(PATH_A) ?? ''
    expectOnlyCrlfBytes(written)
    expect(written).toBe('function f() {\r\n\treturn 1\r\n}\r\n')
    expect(written).toContain('\treturn 1')
  })

  it('switches CRLF back to LF and converts tab indentation to spaces before saving LF bytes', async () => {
    const content = 'function f() {\r\n\treturn 1\r\n}\r\n'
    const file = makeFile('b', PATH_B, content)
    disk = createFakeEditorDisk({ [PATH_B]: content })
    Object.assign(window, { api: { fs: disk.fs } })
    setEditorStore([file], file.id)
    disposeController = attachEditorAutosaveController(useAppStore)
    const { model, editor } = mountEditor({
      fileId: file.id,
      text: content,
      tabSize: 2,
      insertSpaces: false
    })
    mountContentSync(file, content, model, editor)
    renderSegment()

    expect(screen.getByRole('button', { name: 'CRLF' })).toBeTruthy()
    openDropdown(screen.getByRole('button', { name: 'Tab Size: 2' }))
    await pickMenuItem('Convert Indentation to Spaces')

    expect(model.getValue()).toBe('function f() {\r\n  return 1\r\n}\r\n')
    expect(model.getOptions().insertSpaces).toBe(true)
    expect(screen.getByRole('button', { name: 'Spaces: 2' })).toBeTruthy()

    openDropdown(screen.getByRole('button', { name: 'CRLF' }))
    await pickRadioItem('LF')

    expect(model.getEOL()).toBe('\n')
    expect(model.getValue()).toBe('function f() {\n  return 1\n}\n')
    expect(screen.getByRole('button', { name: 'LF' })).toBeTruthy()

    await act(async () => {
      await requestEditorFileSave({ fileId: file.id, fallbackContent: model.getValue() })
    })
    expect(disk.fs.writeFile).toHaveBeenCalledTimes(1)
    const written = disk.files.get(PATH_B) ?? ''
    expectOnlyLfBytes(written)
    expect(written).toBe('function f() {\n  return 1\n}\n')
    expect(written).toContain('\n  return 1')
  })
})

describe('editor status bar language mode menu', () => {
  it('changes the language mode of the most recently active editor model without touching another editor', async () => {
    const content = 'print("hi")\n'
    const fileA = makeFile('a', PATH_A, content)
    const fileB = makeFile('b', PATH_B, content)
    setEditorStore([fileA, fileB], fileA.id)
    const primary = mountEditor({ fileId: fileA.id, text: content })
    const secondary = mountEditor({ fileId: fileB.id, text: content })
    renderSegment()
    render(
      <TooltipProvider>
        <LanguageAppliedEditor
          model={primary.model}
          baseLanguage="plaintext"
          testId="applied-primary"
        />
      </TooltipProvider>
    )
    render(
      <TooltipProvider>
        <LanguageAppliedEditor
          model={secondary.model}
          baseLanguage="plaintext"
          testId="applied-secondary"
        />
      </TooltipProvider>
    )
    expect(screen.getByTestId('applied-primary').textContent).toBe('plaintext')
    expect(screen.getByTestId('applied-secondary').textContent).toBe('plaintext')
    const languageTrigger = screen.getByRole('button', { name: 'Plain Text' })
    fireEvent.click(languageTrigger)
    const pythonOption = await screen.findByRole('option', { name: /Python/ })
    fireEvent.click(pythonOption)
    await advanceFrames()

    expect(primary.model.getLanguageId()).toBe('python')
    expect(secondary.model.getLanguageId()).toBe('plaintext')
    expect(screen.getByTestId('applied-primary').textContent).toBe('python')
    expect(screen.getByTestId('applied-secondary').textContent).toBe('plaintext')
    expect(await screen.findByRole('button', { name: 'Python' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Python' }))
    const autoDetect = await screen.findByRole('option', { name: /Auto Detect/ })
    fireEvent.click(autoDetect)
    await advanceFrames()

    expect(primary.model.getLanguageId()).toBe('plaintext')
    expect(screen.getByTestId('applied-primary').textContent).toBe('plaintext')
  })
})

describe('editor status bar copy switching', () => {
  it('refreshes selection, indentation, line-ending, and language tooltips without remounting when the language changes', async () => {
    const content = 'print("hi")\n'
    const file = makeFile('lang-3', PATH_A, content)
    setEditorStore([file], file.id)
    mountEditor({ fileId: file.id, text: content })
    renderSegment()

    const selection = await screen.findByRole('button', { name: 'Ln 1, Col 1' })
    const indentation = screen.getByRole('button', { name: 'Spaces: 2' })
    const eol = screen.getByRole('button', { name: 'LF' })
    const language = screen.getByRole('button', { name: 'Plain Text' })

    expect(await showTooltip(selection)).toBe('Go to Line/Column')
    await waitFor(() => expect(showTooltip(indentation)).resolves.toBe('Select Indentation'))
    await waitFor(() => expect(showTooltip(eol)).resolves.toBe('Select End of Line Sequence'))
    await waitFor(() => expect(showTooltip(language)).resolves.toBe('Select Language Mode'))

    await act(async () => {
      await setRendererUiLanguage('zh')
    })

    expect(screen.getByRole('button', { name: '行 1，列 1' })).toBe(selection)
    expect(screen.getByRole('button', { name: '空格: 2' })).toBe(indentation)
    expect(screen.getByRole('button', { name: 'LF' })).toBe(eol)
    expect(screen.getByRole('button', { name: 'Plain Text' })).toBe(language)

    expect(await showTooltip(selection)).toBe('转到行/列')
    await waitFor(() => expect(showTooltip(indentation)).resolves.toBe('选择缩进'))
    await waitFor(() => expect(showTooltip(eol)).resolves.toBe('选择行尾序列'))
    await waitFor(() => expect(showTooltip(language)).resolves.toBe('选择语言模式'))
  })
})
