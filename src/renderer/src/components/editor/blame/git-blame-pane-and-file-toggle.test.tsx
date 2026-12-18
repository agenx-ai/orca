// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { JSX } from 'react'
import type * as Monaco from 'monaco-editor'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { GitBlameResult } from '../../../../../shared/git/blame/git-blame-types'
import type * as RuntimeGitBlameClient from '@/runtime/source-control/git/runtime-git-blame-client'
import type * as GitBlameTargetModule from './git-blame-target'
import { useMonacoGitBlame } from './use-monaco-git-blame'
import {
  isFileBlameAnnotated,
  toggleFileBlame,
  useFileBlameAnnotated
} from './git-file-blame-toggle'
import { getFocusedLineBlame } from './git-blame-line-store'
import { EditorEditGitActions } from '../revision-history/EditorRevisionNavigation'
import { FILE_BLAME_BLANK } from './git-file-blame-format'

const mocks = vi.hoisted(() => ({
  getRuntimeGitBlame: vi.fn()
}))

vi.mock('@/runtime/source-control/git/runtime-git-blame-client', async (importOriginal) => {
  const actual = await importOriginal<typeof RuntimeGitBlameClient>()
  return { ...actual, getRuntimeGitBlame: mocks.getRuntimeGitBlame }
})
vi.mock('@/lib/editor/monaco/monaco-setup', () => ({
  monaco: {
    editor: {
      CursorChangeReason: { Explicit: 3, NotSet: 0 }
    }
  }
}))

const WORKTREE_ID = 'wt-split'
const WORKTREE_PATH = '/repo-split'
const TARGET: GitBlameTargetModule.GitBlameTarget = {
  git: { target: { kind: 'local' }, worktreeId: WORKTREE_ID, worktreePath: WORKTREE_PATH },
  relativePath: 'src/sample.ts'
}

vi.mock('./git-blame-target', async (importOriginal) => {
  const actual = await importOriginal<typeof GitBlameTargetModule>()
  return {
    ...actual,
    resolveGitBlameTarget: () => TARGET,
    loadUnpublishedFolderBlameTarget: () => null
  }
})

const file: OpenFile = {
  id: 'file-split',
  filePath: `${WORKTREE_PATH}/src/sample.ts`,
  relativePath: 'src/sample.ts',
  worktreeId: WORKTREE_ID,
  language: 'typescript',
  mode: 'edit',
  isDirty: false,
  runtimeEnvironmentId: null
}

const READY_BLAME: GitBlameResult = {
  kind: 'ready',
  headOid: 'a'.repeat(40),
  headText: 'line one\nline two\nline three',
  commits: [
    {
      oid: 'a'.repeat(40),
      author: 'Ada Lovelace',
      authorEmail: 'ada@example.com',
      authorTime: Date.UTC(2026, 11, 1),
      summary: 'Initial sample'
    },
    {
      oid: 'b'.repeat(40),
      author: 'Grace Hopper',
      authorEmail: 'grace@example.com',
      authorTime: Date.UTC(2026, 11, 2),
      summary: 'Second sample'
    }
  ],
  ranges: [1, 2, 0, 3, 1, 1]
}

type InlineDecoration = {
  range: { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
  options: { afterContentClassName?: string }
}

type FileDecorationRecord = {
  id: string
  lineNumber: number
  content: string
  className: string
}

function createFakeEditor(id: string, initialText: string, initiallyFocused: boolean) {
  let text = initialText
  let versionId = 1
  let alternativeVersionId = 1
  let focused = initiallyFocused
  let cursorLine = 1
  const container = document.createElement('div')
  document.body.appendChild(container)
  const contentListeners = new Set<(event: Monaco.editor.IModelContentChangedEvent) => void>()
  const cursorListeners = new Set<(event: Monaco.editor.ICursorSelectionChangedEvent) => void>()
  const focusListeners = new Set<() => void>()
  const collectionSet = vi.fn((items: InlineDecoration[]) => {
    collection.length = items.length
  })
  const collectionClear = vi.fn(() => {
    collection.length = 0
  })
  const collection = {
    length: 0,
    set: collectionSet,
    clear: collectionClear,
    getRange: () => null
  }
  const decorationRanges = new Map<
    string,
    { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
  >()
  const fileDecorations = new Map<string, FileDecorationRecord>()
  let serial = 0
  const lines = () => text.split('\n')
  const model: Monaco.editor.ITextModel = Object.assign(Object.create(null), {
    id: `model-${id}`,
    getValue: () => text,
    setValue: (next: string) => {
      text = next
      versionId += 1
      alternativeVersionId += 1
    },
    getValueLength: () => text.length,
    getEOL: () => '\n',
    getLinesContent: () => lines(),
    getLineCount: () => lines().length,
    getLineContent: (line: number) => lines()[line - 1] ?? '',
    getLineMaxColumn: (line: number) => (lines()[line - 1] ?? '').length + 1,
    getAlternativeVersionId: () => alternativeVersionId,
    getVersionId: () => versionId,
    getDecorationRange: (decorationId: string) => decorationRanges.get(decorationId) ?? null,
    isDisposed: () => false,
    dispose: () => {}
  })
  const editor: Monaco.editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
    getId: () => id,
    hasTextFocus: () => focused,
    getModel: () => model,
    getPosition: () => ({ lineNumber: cursorLine, column: 1 }),
    getSelections: () => [
      {
        selectionStartLineNumber: cursorLine,
        selectionStartColumn: 1,
        positionLineNumber: cursorLine,
        positionColumn: 1
      }
    ],
    getContainerDomNode: () => container,
    createDecorationsCollection: () => collection,
    applyEdits: (edits: { range: unknown; text: string }[]) => {
      for (const edit of edits) {
        model.setValue(edit.text)
      }
    },
    getValue: () => model.getValue(),
    deltaDecorations: (
      oldDecorations: string[],
      newDecorations: Monaco.editor.IModelDeltaDecoration[]
    ): string[] => {
      for (const oldId of oldDecorations) {
        decorationRanges.delete(oldId)
        fileDecorations.delete(oldId)
      }
      return newDecorations.map((decoration) => {
        serial += 1
        const decorationId = `${id}-dec-${serial}`
        decorationRanges.set(decorationId, decoration.range)
        fileDecorations.set(decorationId, {
          id: decorationId,
          lineNumber: decoration.range.startLineNumber,
          content: decoration.options.before?.content ?? '',
          className: decoration.options.before?.inlineClassName ?? ''
        })
        return decorationId
      })
    },
    onDidChangeModelContent: (
      listener: (event: Monaco.editor.IModelContentChangedEvent) => void
    ) => {
      contentListeners.add(listener)
      return { dispose: () => contentListeners.delete(listener) }
    },
    onDidChangeCursorSelection: (
      listener: (event: Monaco.editor.ICursorSelectionChangedEvent) => void
    ) => {
      cursorListeners.add(listener)
      return { dispose: () => cursorListeners.delete(listener) }
    },
    onDidFocusEditorText: (listener: () => void) => {
      focusListeners.add(listener)
      return { dispose: () => focusListeners.delete(listener) }
    },
    focus: () => {}
  })
  const setContent = (next: string): void => {
    const previousText = text
    const previousLines = previousText.split('\n')
    model.setValue(next)
    const endColumn = (previousLines.at(-1)?.length ?? 0) + 1
    const event: Monaco.editor.IModelContentChangedEvent = {
      changes: [
        {
          range: {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: previousLines.length,
            endColumn
          },
          rangeOffset: 0,
          rangeLength: previousText.length,
          text: next
        }
      ],
      eol: '\n',
      versionId: versionId,
      isUndoing: false,
      isRedoing: false,
      isFlush: true,
      isEolChange: false,
      detailedReasonsChangeLengths: [1]
    }
    for (const listener of contentListeners) {
      listener(event)
    }
  }
  return {
    editor,
    container,
    collection,
    collectionSet,
    collectionClear,
    fileDecorations,
    setContent,
    setFocused: (next: boolean) => {
      focused = next
    },
    setCursorLine: (line: number) => {
      cursorLine = line
      const event: Monaco.editor.ICursorSelectionChangedEvent = {
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fake editor only supplies the selection fields read by the blame hook; no Selection methods are called.
        selection: {
          selectionStartLineNumber: line,
          selectionStartColumn: 1,
          positionLineNumber: line,
          positionColumn: 1
        } as Monaco.Selection,
        secondarySelections: [],
        modelVersionId: versionId,
        oldSelections: null,
        oldModelVersionId: versionId,
        source: 'mouse',
        reason: 3
      }
      for (const listener of cursorListeners) {
        listener(event)
      }
    },
    triggerFocus: () => {
      for (const listener of focusListeners) {
        listener()
      }
    }
  }
}

function Pane({
  editor,
  viewStateId
}: {
  editor: Monaco.editor.IStandaloneCodeEditor
  viewStateId: string
}): null {
  useMonacoGitBlame({
    mountedEditor: editor,
    fileId: file.id,
    viewStateId,
    passiveMirror: false,
    inlineEnabled: true,
    fileBlame: false
  })
  return null
}

function FileBlamePane({
  editor,
  viewStateId
}: {
  editor: Monaco.editor.IStandaloneCodeEditor
  viewStateId: string
}): JSX.Element {
  const annotated = useFileBlameAnnotated(file.id)
  useMonacoGitBlame({
    mountedEditor: editor,
    fileId: file.id,
    viewStateId,
    passiveMirror: false,
    inlineEnabled: false,
    fileBlame: annotated
  })
  return <EditorEditGitActions file={file} viewStateId={viewStateId} sourceView />
}

function inlineDecorationsFrom(call: unknown[]): InlineDecoration[] {
  const first = call[0]
  if (Array.isArray(first)) {
    return first.filter(
      (item): item is InlineDecoration =>
        typeof item === 'object' && item !== null && 'options' in item
    )
  }
  return []
}

beforeEach(async () => {
  await setRendererUiLanguage('en')
  mocks.getRuntimeGitBlame.mockReset()
  mocks.getRuntimeGitBlame.mockResolvedValue(READY_BLAME)
  useAppStore.setState({
    openFiles: [file],
    activeFileId: file.id,
    activeTabType: 'editor',
    statusBarVisible: false,
    statusBarItems: [],
    gitStatusByWorktree: {},
    gitStatusHeadByWorktree: {},
    keybindings: {}
  })
  useScmViewStore.setState({ scopeKey: null, repos: [] })
})

afterEach(async () => {
  cleanup()
  if (isFileBlameAnnotated(file.id)) {
    toggleFileBlame(file.id)
  }
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  document.head.querySelectorAll('style').forEach((style) => style.remove())
  document.body.innerHTML = ''
  await setRendererUiLanguage('en')
  vi.clearAllMocks()
})

describe('split pane inline blame ownership', () => {
  it('clears the old split annotation immediately on focus switch and draws blame in the newly focused split', async () => {
    const paneOne = createFakeEditor('pane-one', 'line one\nline two\nline three', true)
    const paneTwo = createFakeEditor('pane-two', 'line one\nline two\nline three', false)
    paneOne.setCursorLine(2)
    paneTwo.setCursorLine(2)

    render(
      <>
        <Pane editor={paneOne.editor} viewStateId="view-one" />
        <Pane editor={paneTwo.editor} viewStateId="view-two" />
      </>
    )

    await waitFor(() => {
      expect(paneOne.collectionSet).toHaveBeenCalled()
      expect(
        paneOne.collectionSet.mock.calls.some((call) =>
          inlineDecorationsFrom(call).some((decoration) =>
            decoration.options.afterContentClassName?.includes('orca-git-blame-inline')
          )
        )
      ).toBe(true)
    })
    const paneOneAnnotations = paneOne.collectionSet.mock.calls.flatMap((call) =>
      inlineDecorationsFrom(call)
    )
    expect(paneOneAnnotations.length).toBeGreaterThan(0)
    expect(paneTwo.collection.length).toBe(0)

    paneOne.setFocused(false)
    paneTwo.setFocused(true)
    act(() => {
      paneTwo.triggerFocus()
    })

    // The old pane clears its marks before the new pane's asynchronous blame read settles.
    expect(paneOne.collectionClear).toHaveBeenCalled()
    expect(paneOne.collection.length).toBe(0)

    await waitFor(() => {
      expect(
        paneTwo.collectionSet.mock.calls.some((call) =>
          inlineDecorationsFrom(call).some((decoration) =>
            decoration.options.afterContentClassName?.includes('orca-git-blame-inline')
          )
        )
      ).toBe(true)
    })
    const paneTwoAnnotations = paneTwo.collectionSet.mock.calls.at(-1)
    expect(paneTwoAnnotations).toBeDefined()
    const drawnOnTwo = inlineDecorationsFrom(paneTwoAnnotations ?? [])
    expect(
      drawnOnTwo.some((decoration) =>
        decoration.options.afterContentClassName?.includes('orca-git-blame-inline')
      )
    ).toBe(true)
    expect(paneOne.collection.length).toBe(0)
    await waitFor(() => {
      expect(getFocusedLineBlame()?.ownerId).toBe('pane-two')
    })
    expect(getFocusedLineBlame()?.line.kind).toBe('commit')
  })
})

describe('editor title whole-file blame toggle', () => {
  it('draws multi-line annotations with author avatars from the title button and removes them on the second click', async () => {
    const fake = createFakeEditor('file-blame-editor', 'line one\nline two\nline three', true)
    fake.setCursorLine(1)
    render(<FileBlamePane editor={fake.editor} viewStateId="view-file" />)

    const toggle = screen.getByRole('button', { name: 'Toggle File Blame' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(mocks.getRuntimeGitBlame).not.toHaveBeenCalled()
    expect(fake.fileDecorations.size).toBe(0)

    fireEvent.click(toggle)

    expect(toggle.getAttribute('aria-pressed')).toBe('true')
    expect(isFileBlameAnnotated(file.id)).toBe(true)
    await waitFor(() => {
      expect(fake.fileDecorations.size).toBe(3)
    })
    expect(mocks.getRuntimeGitBlame).toHaveBeenCalledWith(
      TARGET.git,
      'src/sample.ts',
      undefined,
      true,
      undefined
    )
    const byLine = new Map<number, FileDecorationRecord>()
    for (const decoration of fake.fileDecorations.values()) {
      byLine.set(decoration.lineNumber, decoration)
    }
    expect(byLine.get(1)?.content.replaceAll('\u00a0', ' ')).toContain('Ada Lovelace')
    expect(byLine.get(2)?.content).toBe(FILE_BLAME_BLANK)
    expect(byLine.get(3)?.content.replaceAll('\u00a0', ' ')).toContain('Grace Hopper')
    expect(byLine.get(1)?.className).toContain('orca-git-blame-file')
    expect(byLine.get(3)?.className).toContain('orca-git-blame-file')
    const style = document.head.querySelector('style')
    expect(style).not.toBeNull()
    const css = style?.textContent ?? ''
    const avatarRules = css.match(/--orca-git-blame-avatar: url\(/g) ?? []
    expect(avatarRules).toHaveLength(2)
    expect(css).toContain('--orca-git-blame-heat')

    fireEvent.click(toggle)

    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(isFileBlameAnnotated(file.id)).toBe(false)
    await waitFor(() => {
      expect(fake.fileDecorations.size).toBe(0)
    })
    expect(document.head.querySelector('style')?.textContent ?? '').not.toContain(
      '--orca-git-blame-avatar'
    )
  })
})
