// @vitest-environment happy-dom
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { act, cleanup, render, waitFor } from '@testing-library/react'
import type * as Monaco from 'monaco-editor'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { removeTree } from '../../../../../shared/file-write/windows-transient-lock-removal'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type * as GitBlameTargetModule from './git-blame-target'
import { useMonacoGitBlame } from './use-monaco-git-blame'
import {
  isFileBlameAnnotated,
  toggleFileBlame,
  useFileBlameAnnotated
} from './git-file-blame-toggle'
import { fileBlameHoverData } from './git-file-blame-decorations'
import { installRealWorkerThreadChildProcesses } from '../../../../../main/worker-thread-child-process/worker-thread-child-process-real.test-fixtures'
import { getBlame } from '../../../../../main/git/source-control/blame/git-blame-read'

installRealWorkerThreadChildProcesses()

vi.mock('@/lib/editor/monaco/monaco-setup', () => ({
  monaco: {
    editor: {
      CursorChangeReason: { Explicit: 3, NotSet: 0 }
    }
  }
}))

const WORKTREE_ID = 'wt-external-stage'
const WORKTREE_PATH_PLACEHOLDER = '__REPO__'
const TARGET = {
  git: {
    target: { kind: 'local' as const },
    worktreeId: WORKTREE_ID,
    worktreePath: WORKTREE_PATH_PLACEHOLDER
  },
  relativePath: 'sample.ts'
}

let repo: string | undefined
let file: OpenFile

vi.mock('./git-blame-target', async (importOriginal) => {
  const actual = await importOriginal<typeof GitBlameTargetModule>()
  return {
    ...actual,
    resolveGitBlameTarget: (): GitBlameTargetModule.GitBlameTarget => ({
      git: {
        target: { kind: 'local' },
        worktreeId: WORKTREE_ID,
        worktreePath: repo ?? TARGET.git.worktreePath
      },
      relativePath: 'sample.ts'
    }),
    loadUnpublishedFolderBlameTarget: () => null
  }
})

type BlameIpcRequest = {
  worktreePath: string
  filePath: string
  knownHeadOid?: string
  includeWorkingTree?: boolean
  revision?: string
}

const blameRequests: BlameIpcRequest[] = []

function git(args: string[]): string {
  if (!repo) {
    throw new Error('expected a repository')
  }
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(repo) }
  }).trim()
}

type FileDecorationRecord = {
  lineNumber: number
  content: string
  className: string
}

function createFakeEditor(initialText: string) {
  let text = initialText
  let versionId = 1
  let alternativeVersionId = 1
  const container = document.createElement('div')
  document.body.appendChild(container)
  const contentListeners = new Set<(event: Monaco.editor.IModelContentChangedEvent) => void>()
  const decorationRanges = new Map<
    string,
    { startLineNumber: number; startColumn: number; endLineNumber: number; endColumn: number }
  >()
  const fileDecorations = new Map<string, FileDecorationRecord>()
  let serial = 0
  const lines = () => text.split('\n')
  const model: Monaco.editor.ITextModel = Object.assign(Object.create(null), {
    id: 'model-external-stage',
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
  const collection = {
    length: 0,
    set: () => {},
    clear: () => {},
    getRange: () => null
  }
  const editor: Monaco.editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
    getId: () => 'file-blame-external-stage-editor',
    hasTextFocus: () => true,
    getModel: () => model,
    getPosition: () => ({ lineNumber: 1, column: 1 }),
    getSelections: () => [
      {
        selectionStartLineNumber: 1,
        selectionStartColumn: 1,
        positionLineNumber: 1,
        positionColumn: 1
      }
    ],
    getContainerDomNode: () => container,
    createDecorationsCollection: () => collection,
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
        const decorationId = `external-dec-${serial}`
        decorationRanges.set(decorationId, decoration.range)
        fileDecorations.set(decorationId, {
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
    onDidChangeCursorSelection: () => ({ dispose: () => {} }),
    onDidFocusEditorText: () => ({ dispose: () => {} }),
    focus: () => {}
  })
  const setContent = (next: string): void => {
    const previousText = text
    const previousLines = previousText.split('\n')
    model.setValue(next)
    const event: Monaco.editor.IModelContentChangedEvent = {
      changes: [
        {
          range: {
            startLineNumber: 1,
            startColumn: 1,
            endLineNumber: previousLines.length,
            endColumn: (previousLines.at(-1)?.length ?? 0) + 1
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
    fileDecorations,
    setContent
  }
}

function AnnotatedFileBlame({ editor }: { editor: Monaco.editor.IStandaloneCodeEditor }): null {
  const annotated = useFileBlameAnnotated(file.id)
  useMonacoGitBlame({
    mountedEditor: editor,
    fileId: file.id,
    viewStateId: 'view-external-stage',
    passiveMirror: false,
    inlineEnabled: false,
    fileBlame: annotated
  })
  return null
}

function decorationOnLine(
  decorations: Map<string, FileDecorationRecord>,
  lineNumber: number
): FileDecorationRecord | undefined {
  for (const decoration of decorations.values()) {
    if (decoration.lineNumber === lineNumber) {
      return decoration
    }
  }
  return undefined
}

function hoverOnLine(
  decorations: Map<string, FileDecorationRecord>,
  lineNumber: number
): ReturnType<typeof fileBlameHoverData> {
  const decoration = decorationOnLine(decorations, lineNumber)
  if (!decoration) {
    return undefined
  }
  const span = document.createElement('span')
  span.className = decoration.className
  return fileBlameHoverData(span, lineNumber)
}

beforeEach(async () => {
  await setRendererUiLanguage('en')
  blameRequests.length = 0
  repo = mkdtempSync(path.join(tmpdir(), 'orca-file-blame-stage-'))
  git(['init', '-q', '-b', 'main'])
  git(['config', 'user.name', 'Orca Tester'])
  git(['config', 'user.email', 'tester@example.com'])
  git(['config', 'core.autocrlf', 'false'])
  git(['config', 'commit.gpgsign', 'false'])
  git(['config', 'core.hooksPath', '.git/hooks'])
  writeFileSync(path.join(repo, 'sample.ts'), 'line one\nline two')
  git(['add', 'sample.ts'])
  git(['commit', '-q', '--author=Ada Lovelace <ada@example.com>', '-m', 'Initial sample'])
  const headOid = git(['rev-parse', 'HEAD'])
  file = {
    id: 'file-external-stage',
    filePath: path.join(repo, 'sample.ts'),
    relativePath: 'sample.ts',
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    mode: 'edit',
    isDirty: false,
    runtimeEnvironmentId: null
  }
  vi.stubGlobal('api', {
    git: {
      blame: (request: BlameIpcRequest) => {
        blameRequests.push(request)
        return getBlame(
          request.worktreePath,
          request.filePath,
          {},
          request.knownHeadOid,
          request.includeWorkingTree,
          request.revision
        )
      }
    }
  })
  useAppStore.setState({
    openFiles: [file],
    activeFileId: file.id,
    activeTabType: 'editor',
    statusBarVisible: false,
    statusBarItems: [],
    gitStatusByWorktree: { [WORKTREE_ID]: [] },
    gitStatusHeadByWorktree: { [WORKTREE_ID]: headOid },
    keybindings: {}
  })
  useScmViewStore.setState({ scopeKey: null, repos: [] })
  toggleFileBlame(file.id)
})

afterEach(async () => {
  cleanup()
  if (isFileBlameAnnotated(file.id)) {
    toggleFileBlame(file.id)
  }
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  vi.unstubAllGlobals()
  document.head.querySelectorAll('style').forEach((style) => style.remove())
  document.body.innerHTML = ''
  await setRendererUiLanguage('en')
  vi.clearAllMocks()
  if (repo) {
    await removeTree(repo)
    repo = undefined
  }
})

describe('whole-file blame external write and index updates', () => {
  it('recalculates the annotated file layer after an external disk rewrite and a real staged index change, distinguishing staged and re-edited lines', async () => {
    const fake = createFakeEditor('line one\nline two')
    render(<AnnotatedFileBlame editor={fake.editor} />)

    await waitFor(() => {
      expect(fake.fileDecorations.size).toBe(2)
      expect(
        decorationOnLine(fake.fileDecorations, 1)?.content.replaceAll('\u00a0', ' ')
      ).toContain('Ada Lovelace')
    })
    expect(blameRequests.at(-1)?.includeWorkingTree).toBe(true)

    // An external process appends a line; the editor reloads its buffer from disk outside typing.
    writeFileSync(path.join(repo ?? '', 'sample.ts'), 'line one\nline two\nline three')
    act(() => {
      fake.setContent('line one\nline two\nline three')
    })

    await waitFor(() => {
      expect(fake.fileDecorations.size).toBe(3)
    })
    expect(decorationOnLine(fake.fileDecorations, 1)?.content.replaceAll('\u00a0', ' ')).toContain(
      'Ada Lovelace'
    )
    expect(hoverOnLine(fake.fileDecorations, 3)?.workingLine).toBe('uncommitted')
    expect(hoverOnLine(fake.fileDecorations, 2)?.line.kind).toBe('commit')

    // The same external process stages the file; the real index blob moves while HEAD stays put.
    git(['add', 'sample.ts'])
    const indexOid = git(['rev-parse', ':sample.ts'])
    act(() => {
      useAppStore.setState({
        gitStatusByWorktree: {
          [WORKTREE_ID]: [{ path: 'sample.ts', status: 'modified', area: 'staged', indexOid }]
        }
      })
    })

    await waitFor(() => {
      expect(hoverOnLine(fake.fileDecorations, 3)?.workingLine).toBe('staged')
    })
    expect(fake.fileDecorations.size).toBe(3)
    expect(hoverOnLine(fake.fileDecorations, 2)?.line.kind).toBe('commit')
    expect(blameRequests.some((request) => request.includeWorkingTree === true)).toBe(true)

    // Editing the staged line again moves it back to uncommitted, as inline blame does.
    act(() => {
      fake.setContent('line one\nline two\nline three edited')
    })
    await waitFor(() => {
      expect(hoverOnLine(fake.fileDecorations, 3)?.workingLine).toBe('uncommitted')
    })
    expect(hoverOnLine(fake.fileDecorations, 1)?.line.kind).toBe('commit')
  })
})
