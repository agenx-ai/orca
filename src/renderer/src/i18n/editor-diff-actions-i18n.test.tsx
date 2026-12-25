// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type * as Monaco from 'monaco-editor'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { GitStatusEntry } from '../../../shared/git/status/git-status-types'
import type { RuntimeStatus } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { GIT_STAGE_CONTENT_RUNTIME_CAPABILITY } from '../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { toRuntimeExecutionHostId } from '../../../shared/execution-host/execution-host'
import type * as RuntimeGitWorkingTreeClient from '@/runtime/source-control/git/runtime-git-working-tree-client'
import type * as ScmRepoStatusRead from '@/components/right-sidebar/source-control/scm/repos/scm-repo-status-read'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import {
  clearRuntimeCompatibilityCache,
  compatibilityEntry,
  runtimeCompatibilityChecks
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { i18n, setRendererUiLanguage } from '@/i18n/i18n'
import { TranslationScopeProvider } from '@/i18n/translation-scope-provider'
import {
  EditorDiffGitActions,
  EditorOpenChangesButton
} from '@/components/editor/git-actions/EditorHeaderGitActions'
import { EditorGitEntryButtons } from '@/components/editor/git-actions/EditorGitEntryButtons'
import { EditorPanelHeaderPath } from '@/components/editor/panel/header/EditorPanelHeaderPath'
import { installDiffHunkStaging } from '@/components/editor/diff/hunk-staging/diff-hunk-staging'
import {
  trackConflictCodeLensEditor,
  installMergeConflictCodeLens
} from '@/components/editor/monaco/monaco-conflict-codelens'
import { MonacoQuickDiff } from '@/components/editor/quick-diff/MonacoQuickDiff'
import type { QuickDiffChange } from '@/components/editor/quick-diff/quick-diff-changes'
import type { GitBlameTarget } from '@/components/editor/blame/git-blame-target'

const mocks = vi.hoisted(() => ({
  useDiffTabGitActions: vi.fn(),
  createQuickDiffPeekWidget: vi.fn(),
  readRuntimeDirectory: vi.fn(),
  getRuntimeGitDiff: vi.fn(),
  stageRuntimeGitContent: vi.fn(),
  unstageRuntimeGitPath: vi.fn(),
  readScmRepoStatus: vi.fn()
}))

vi.mock('@/components/editor/git-actions/use-editor-git-entry-actions', () => ({
  useDiffTabGitActions: (...args: unknown[]) => mocks.useDiffTabGitActions(...args),
  useEditorGitEntryActions: vi.fn()
}))
vi.mock('@/components/editor/diff/hunk-staging/diff-hunk-gutter-menu', () => ({
  registerHunkStageGutter: () => ({ dispose: () => {} })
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

const WORKTREE_ID = 'repo-1::/work'
const WORKTREE_PATH = '/work'
const REPO_ID = 'repo-1'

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

function seedQuickDiffWorkspace(args: {
  environmentId: string
  baselineText: string
  modifiedText: string
}): OpenFile {
  runtimeCompatibilityChecks.set(
    args.environmentId,
    compatibilityEntry(runtimeStatus(args.environmentId, [GIT_STAGE_CONTENT_RUNTIME_CAPABILITY]))
  )
  const hostId = toRuntimeExecutionHostId(args.environmentId)
  const file: OpenFile = {
    id: `${WORKTREE_PATH}/src/a.ts`,
    filePath: `${WORKTREE_PATH}/src/a.ts`,
    relativePath: 'src/a.ts',
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    mode: 'edit',
    isDirty: false,
    runtimeEnvironmentId: args.environmentId
  }
  useScmViewStore.setState({
    scopeKey: null,
    persistKey: null,
    repos: [
      {
        key: `runtime:${args.environmentId}::${WORKTREE_ID}`,
        origin: 'workspace',
        kind: 'worktree',
        scope: null,
        worktreeId: WORKTREE_ID,
        worktreePath: WORKTREE_PATH,
        executionHostId: hostId,
        connectionId: null,
        target: { kind: 'environment', environmentId: args.environmentId },
        name: 'Repo',
        pathLabel: WORKTREE_PATH,
        hostLabel: null,
        parentKey: null,
        discoveryIndex: 0,
        supportsHostedReview: false,
        nested: null,
        initialBranch: 'main'
      }
    ]
  })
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
      [REPO_ID]: [makeWorktree({ id: WORKTREE_ID, repoId: REPO_ID, path: WORKTREE_PATH, hostId })]
    },
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: hostId,
    openFiles: [file],
    gitStatusByWorktree: {
      [WORKTREE_ID]: [{ path: 'src/a.ts', status: 'modified', area: 'unstaged' }]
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

type LensProvider = {
  provideCodeLenses: (model: unknown) => {
    lenses: { command?: { title?: string } }[]
  }
}

beforeEach(async () => {
  await setRendererUiLanguage('en')
  mocks.useDiffTabGitActions.mockReset()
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
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  clearRuntimeCompatibilityCache()
})

afterEach(async () => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  clearRuntimeCompatibilityCache()
  vi.clearAllMocks()
  document.body.innerHTML = ''
  await act(async () => {
    await setRendererUiLanguage('en')
  })
  expect(i18n.language).toBe('en')
})

const noop = (): void => {}

function entryActions(blockedReason: string | null = null) {
  return {
    blockedReason,
    stage: noop,
    unstage: noop,
    requestDiscard: noop,
    dialog: <span data-testid="discard-dialog" />
  }
}

describe('editor quick diff, staging, conflict, Git actions and path bar', () => {
  it('switches editor diff-page Git action labels between English and Chinese', async () => {
    const entry: GitStatusEntry = { path: 'src/a.ts', status: 'modified', area: 'unstaged' }
    mocks.useDiffTabGitActions.mockReturnValue({ entries: [entry], actions: entryActions() })
    render(
      <TranslationScopeProvider>
        <EditorDiffGitActions
          file={{
            id: 'file-1',
            filePath: '/work/src/a.ts',
            relativePath: 'src/a.ts',
            worktreeId: WORKTREE_ID,
            language: 'typescript',
            mode: 'diff',
            diffSource: 'unstaged',
            isDirty: false
          }}
        />
      </TranslationScopeProvider>
    )

    expect(screen.getByRole('button', { name: 'Discard changes' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Stage' })).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByRole('button', { name: '放弃更改' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '暂存' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Stage' })).toBeNull()
  })

  it('switches editor-page Open Changes action label and blocks the action when the host is disconnected', async () => {
    const file: OpenFile = {
      id: 'file-1',
      filePath: '/work/src/a.ts',
      relativePath: 'src/a.ts',
      worktreeId: WORKTREE_ID,
      language: 'typescript',
      mode: 'edit',
      isDirty: false
    }
    useAppStore.setState({
      gitStatusByWorktree: {
        [WORKTREE_ID]: [{ path: 'src/a.ts', status: 'modified', area: 'unstaged' }]
      }
    })
    const target: GitBlameTarget = {
      git: {
        target: { kind: 'local' },
        worktreeId: WORKTREE_ID,
        worktreePath: WORKTREE_PATH
      },
      relativePath: 'src/a.ts'
    }
    const view = render(
      <TranslationScopeProvider>
        <EditorOpenChangesButton file={file} viewStateId="editor" target={target} />
      </TranslationScopeProvider>
    )
    expect(screen.getByRole('button', { name: 'Open Changes' })).toBeTruthy()
    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(screen.getByRole('button', { name: '打开更改' })).toBeTruthy()
    view.unmount()

    const entry: GitStatusEntry = { path: 'src/a.ts', status: 'modified', area: 'unstaged' }
    const blocked = await (async () => {
      const reason = 'The host is disconnected. Reconnect to manage repositories.'
      return reason
    })()
    render(
      <TranslationScopeProvider>
        <EditorGitEntryButtons entry={entry} actions={entryActions(blocked)} variant="header" />
      </TranslationScopeProvider>
    )
    expect(screen.getByRole('button', { name: '放弃更改' }).getAttribute('aria-disabled')).toBe(
      'true'
    )
    expect(screen.getByRole('button', { name: '暂存' }).getAttribute('aria-disabled')).toBe('true')
  })

  it('switches quick diff change counts, stage action and navigation labels between English and Chinese', async () => {
    const widget = fakePeekWidget()
    mocks.createQuickDiffPeekWidget.mockReturnValue(widget)
    const baselineText = 'old-1\nkeep\nold-2\n'
    const modifiedText = 'new-1\nkeep\nnew-2\n'
    const file = seedQuickDiffWorkspace({
      environmentId: 'env-lang005',
      baselineText,
      modifiedText
    })
    const { editor, container, gutterDecorations } = fakeControllerEditor(
      createMutableTextModel(modifiedText)
    )
    render(
      <TranslationScopeProvider>
        <MonacoQuickDiff
          mountedEditor={editor}
          fileId={file.id}
          filePath={file.filePath}
          enabled
          readOnly={false}
          onSave={() => {}}
        />
      </TranslationScopeProvider>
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
    expect(screen.getByRole('button', { name: 'Stage Change' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show Next Change' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show Previous Change' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(await screen.findByText('第 1 个更改，共 2 个')).toBeTruthy()
    expect(screen.getByRole('button', { name: '暂存更改' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '显示下一个更改' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '显示上一个更改' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '关闭' })).toBeTruthy()
  })

  it('switches selected-range hunk staging action labels between English and Chinese', async () => {
    const actions: { id: string; label: string }[] = []
    const modified: Monaco.editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
      onDidChangeModelContent: () => ({ dispose: () => {} }),
      addAction: (descriptor: { id: string; label: string }) => {
        actions.push({ id: descriptor.id, label: descriptor.label })
        return { dispose: () => {} }
      },
      getSelections: () => [],
      pushUndoStop: () => {},
      executeEdits: () => {},
      setSelections: () => {}
    })
    const original: Monaco.editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
      onDidChangeModelContent: () => ({ dispose: () => {} })
    })
    const diff: Monaco.editor.IStandaloneDiffEditor = Object.assign(Object.create(null), {
      getModifiedEditor: () => modified,
      getOriginalEditor: () => original,
      onDidChangeModel: () => ({ dispose: () => {} }),
      onDidUpdateDiff: () => ({ dispose: () => {} }),
      getModel: () => null,
      getLineChanges: () => []
    })
    const install = (mode: 'unstaged' | 'staged') =>
      installDiffHunkStaging(diff, {
        mode,
        relativePath: 'src/a.ts',
        write: Object.assign(async () => true, { writing: () => false }),
        canRevert: true,
        save: () => {}
      })

    const unstaged = install('unstaged')
    expect(actions.map((action) => action.label)).toEqual(
      expect.arrayContaining(['Stage Selected Ranges', 'Revert Selected Ranges'])
    )
    unstaged.dispose()
    actions.length = 0

    const staged = install('staged')
    expect(actions.map((action) => action.label)).toContain('Unstage Selected Ranges')
    staged.dispose()
    actions.length = 0

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    const unstagedZh = install('unstaged')
    expect(actions.map((action) => action.label)).toEqual(
      expect.arrayContaining(['暂存所选范围', '还原所选范围'])
    )
    unstagedZh.dispose()
    actions.length = 0

    const stagedZh = install('staged')
    expect(actions.map((action) => action.label)).toContain('取消暂存所选范围')
    stagedZh.dispose()
  })

  it('switches merge-conflict Accept code lens titles between English and Chinese', async () => {
    const conflictText = '<<<<<<< HEAD\ncurrent\n=======\nincoming\n>>>>>>> other\n'
    const providers: LensProvider[] = []
    const model = {
      getValue: () => conflictText,
      getVersionId: () => 1,
      uri: { toString: () => 'file:///conflict.ts' }
    }
    const editor = {
      getModel: () => model,
      getRawOptions: () => ({ readOnly: false }),
      hasTextFocus: () => true
    }
    const monacoFake = {
      Range: class Range {
        constructor(
          public startLineNumber: number,
          public startColumn: number,
          public endLineNumber: number,
          public endColumn: number
        ) {}
      },
      editor: { registerCommand: vi.fn(), getModel: vi.fn() },
      languages: {
        registerCodeLensProvider: (_selector: unknown, provider: LensProvider) => {
          providers.push(provider)
        }
      }
    }
    const tracked = Reflect.apply(trackConflictCodeLensEditor, null, [editor])
    Reflect.apply(installMergeConflictCodeLens, null, [monacoFake])
    const provider = providers[0]
    if (!provider) {
      throw new Error('expected a registered code lens provider')
    }
    const titles = () =>
      provider
        .provideCodeLenses(model)
        .lenses.map((lens) => lens.command?.title)
        .filter((title): title is string => title !== undefined)

    expect(titles()).toEqual([
      'Accept Current Change',
      'Accept Incoming Change',
      'Accept Both Changes'
    ])

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    expect(titles()).toEqual(['采用当前更改', '采用传入的更改', '保留双方更改'])
    Reflect.apply(tracked.dispose, tracked, [])
  })

  it('switches editor path bar copy toast, title and menu labels between English and Chinese', async () => {
    const editFile: OpenFile = {
      id: 'file-edit',
      filePath: '/repo/src/app.ts',
      relativePath: 'src/app.ts',
      worktreeId: 'wt-1',
      language: 'typescript',
      mode: 'edit',
      isDirty: false
    }
    const conflictFile: OpenFile = {
      ...editFile,
      id: 'file-conflict',
      mode: 'conflict-review',
      filePath: '/repo',
      relativePath: ''
    }
    const first = render(
      <TranslationScopeProvider>
        <EditorPanelHeaderPath
          activeFile={editFile}
          copiedPathVisible={false}
          canShowMarkdownPreview
          onCopyPath={vi.fn()}
          onOpenMarkdownPreview={vi.fn()}
        />
      </TranslationScopeProvider>
    )
    expect(screen.getByText('File path copied')).toBeTruthy()
    fireEvent.contextMenu(first.container.querySelector('.editor-header-path-row')!)
    expect(await screen.findByText('Rename')).toBeTruthy()
    expect(screen.getByText('Copy Path')).toBeTruthy()
    expect(screen.getByText('Copy Relative Path')).toBeTruthy()
    expect(screen.getByText('Open Markdown Preview')).toBeTruthy()
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    first.unmount()

    await act(async () => {
      await setRendererUiLanguage('zh')
    })
    const conflict = render(
      <TranslationScopeProvider>
        <EditorPanelHeaderPath
          activeFile={conflictFile}
          copiedPathVisible={false}
          canShowMarkdownPreview={false}
          onCopyPath={vi.fn()}
          onOpenMarkdownPreview={vi.fn()}
        />
      </TranslationScopeProvider>
    )
    expect(screen.getByText('冲突审查')).toBeTruthy()
    expect(screen.getByText('已复制工作树路径')).toBeTruthy()
    fireEvent.contextMenu(conflict.container.querySelector('.editor-header-path-row')!)
    expect(await screen.findByText('重命名')).toBeTruthy()
    expect(await screen.findByText('复制路径')).toBeTruthy()
    expect(screen.getByText('复制相对路径')).toBeTruthy()
  })
})
