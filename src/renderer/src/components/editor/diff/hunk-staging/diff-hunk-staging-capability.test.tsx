// @vitest-environment happy-dom
import { createRef } from 'react'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import type * as Monaco from 'monaco-editor'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeStatus } from '../../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { DiffContent } from '../../loading/editor-panel-content-types'
import type { useMarkdownDocuments } from '../../markdown/documents/useMarkdownDocuments'
import type { ScmRepo } from '@/components/right-sidebar/source-control/scm/repos/scm-repo-types'
import type * as GitIndexContentWrite from './git-index-content-write'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import {
  clearRuntimeCompatibilityCache,
  compatibilityEntry,
  runtimeCompatibilityChecks
} from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { GIT_STAGE_CONTENT_RUNTIME_CAPABILITY } from '../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { EditorDiffFileSurface } from '../../panel/EditorDiffFileSurface'
import { useDiffHunkIndexWriter, useDiffHunkStaging } from './use-diff-hunk-staging'

type CapturedViewerProps = {
  originalContent: string
  modifiedContent: string
  editable: boolean
  disableRevert?: boolean
  hunkStaging?: {
    mode: 'unstaged' | 'staged'
    write: (path: string, content: string, operation: 'stage' | 'unstage') => Promise<boolean>
    isRename?: boolean
    oldPath?: string
    originalMissing?: boolean
  } | null
  onSave?: (content: string) => Promise<boolean>
  onContentChange?: (content: string) => void
}

const viewer = vi.hoisted(() => {
  const state: { props: CapturedViewerProps | null } = { props: null }
  return {
    state,
    DiffViewer: (props: CapturedViewerProps) => {
      state.props = props
      return null
    }
  }
})

const mocks = vi.hoisted(() => ({
  writeGitIndexContent: vi.fn(),
  verifyGitIndexBaseline: vi.fn(),
  registerHunkStageGutter: vi.fn()
}))

vi.mock('@/components/editor/editor-lazy-views', () => ({
  DiffViewer: viewer.DiffViewer,
  ImageDiffViewer: () => null,
  MarkdownPreview: () => null
}))
vi.mock('./git-index-content-write', async (importOriginal) => {
  const actual = await importOriginal<typeof GitIndexContentWrite>()
  return {
    ...actual,
    writeGitIndexContent: mocks.writeGitIndexContent,
    verifyGitIndexBaseline: mocks.verifyGitIndexBaseline,
    isGitIndexWriteInFlight: () => false
  }
})
vi.mock('./diff-hunk-gutter-menu', () => ({
  registerHunkStageGutter: mocks.registerHunkStageGutter
}))

const WORKTREE_ID = 'repo-1::/work'
const WORKTREE_PATH = '/work'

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

function makeScmRepo(environmentId: string): ScmRepo {
  return {
    key: `runtime:${environmentId}::${WORKTREE_ID}`,
    origin: 'workspace',
    kind: 'worktree',
    scope: null,
    worktreeId: WORKTREE_ID,
    worktreePath: WORKTREE_PATH,
    executionHostId: `runtime:${environmentId}`,
    connectionId: null,
    target: { kind: 'environment', environmentId },
    name: 'Repo',
    pathLabel: WORKTREE_PATH,
    hostLabel: null,
    parentKey: null,
    discoveryIndex: 0,
    supportsHostedReview: false,
    nested: null,
    initialBranch: 'main'
  }
}

function seedDiffHost(args: { environmentId: string; stageContentSupported: boolean }): OpenFile {
  const capabilities: RuntimeStatus['capabilities'] = args.stageContentSupported
    ? [GIT_STAGE_CONTENT_RUNTIME_CAPABILITY]
    : []
  runtimeCompatibilityChecks.set(
    args.environmentId,
    compatibilityEntry(runtimeStatus(args.environmentId, capabilities))
  )
  useScmViewStore.setState({
    scopeKey: null,
    persistKey: null,
    repos: [makeScmRepo(args.environmentId)]
  })
  const statusEntry: GitStatusEntry = {
    path: 'src/a.ts',
    status: 'modified',
    area: 'unstaged'
  }
  useAppStore.setState({
    gitStatusByWorktree: { [WORKTREE_ID]: [statusEntry] },
    gitStatusHugeByWorktree: {}
  })
  return {
    id: 'wt::diff::unstaged::src/a.ts',
    filePath: '/work/src/a.ts',
    relativePath: 'src/a.ts',
    worktreeId: WORKTREE_ID,
    language: 'typescript',
    mode: 'diff',
    diffSource: 'unstaged',
    isDirty: false,
    runtimeEnvironmentId: args.environmentId
  }
}

const okDiff: DiffContent = {
  kind: 'text',
  originalContent: 'old\n',
  modifiedContent: 'new\n',
  originalIsBinary: false,
  modifiedIsBinary: false
}

const openDocument = async (): Promise<void> => {}
const markdownDocuments: ReturnType<typeof useMarkdownDocuments> = {
  markdownDocuments: [],
  openMarkdownDocument: openDocument,
  onOpenDocLink: () => {},
  previewProps: { markdownDocuments: [], onOpenDocument: openDocument },
  mdSave: async () => true
}

function renderSurface(
  file: OpenFile,
  callbacks?: {
    onContentChange?: (content: string) => void
    onSave?: (content: string) => Promise<boolean>
  }
): CapturedViewerProps | null {
  viewer.state.props = null
  render(
    <EditorDiffFileSurface
      activeFile={file}
      diffContent={okDiff}
      editBuffer={undefined}
      resolvedLanguage="typescript"
      sideBySide
      viewStateScopeId="scope"
      diffViewStateKey="key"
      mdViewMode="source"
      isMarkdown={false}
      showMarkdownTableOfContents={false}
      onCloseMarkdownTableOfContents={() => {}}
      markdownAnnotationsEnabled={false}
      markdownDocuments={markdownDocuments}
      onContentChange={callbacks?.onContentChange ?? (() => {})}
      onSave={callbacks?.onSave ?? (async () => true)}
      reloadContent={() => {}}
    />
  )
  return viewer.state.props
}

function fakeEditorCallbacks() {
  return {
    modifiedEditor: (actions: string[]) => {
      const editor: Monaco.editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
        onDidChangeModelContent: () => ({ dispose: () => {} }),
        addAction: (descriptor: { id: string }) => {
          actions.push(descriptor.id)
          return { dispose: () => {} }
        },
        getSelections: () => [],
        pushUndoStop: () => {},
        executeEdits: () => {},
        setSelections: () => {}
      })
      return editor
    },
    diffEditor: (modified: Monaco.editor.IStandaloneCodeEditor) => {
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
      return diff
    }
  }
}

beforeEach(() => {
  mocks.writeGitIndexContent.mockReset()
  mocks.writeGitIndexContent.mockResolvedValue(true)
  mocks.verifyGitIndexBaseline.mockReset()
  mocks.registerHunkStageGutter.mockReset()
  mocks.registerHunkStageGutter.mockReturnValue({ dispose: () => {} })
})

afterEach(() => {
  cleanup()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useScmViewStore.setState(useScmViewStore.getInitialState(), true)
  clearRuntimeCompatibilityCache()
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

describe('diff hunk staging host capability', () => {
  it('hides the index writer when the host lacks git.stageContent.v1 and allows it when supported', async () => {
    const oldFile = seedDiffHost({ environmentId: 'env-stage-old', stageContentSupported: false })
    const oldHook = renderHook(() => useDiffHunkIndexWriter(oldFile, true))
    await act(async () => {
      await Promise.resolve()
    })
    expect(oldHook.result.current).toBeNull()
    expect(mocks.writeGitIndexContent).not.toHaveBeenCalled()
    oldHook.unmount()

    const newFile = seedDiffHost({ environmentId: 'env-stage-new', stageContentSupported: true })
    const newHook = renderHook(() => useDiffHunkIndexWriter(newFile, true))
    await act(async () => {
      await Promise.resolve()
    })
    const writer = newHook.result.current
    expect(writer).not.toBeNull()
    expect(writer?.writing('src/a.ts')).toBe(false)
    const wrote = await writer!('src/a.ts', 'new\n', 'stage')
    expect(wrote).toBe(true)
    expect(mocks.writeGitIndexContent).toHaveBeenCalledWith(
      expect.objectContaining({
        relativePath: 'src/a.ts',
        content: 'new\n',
        operation: 'stage',
        git: expect.objectContaining({
          target: { kind: 'environment', environmentId: 'env-stage-new' },
          worktreeId: WORKTREE_ID,
          worktreePath: WORKTREE_PATH
        })
      })
    )
    newHook.unmount()
  })

  it('passes no hunk staging to the diff viewer when unsupported while keeping diff viewing and editing available', async () => {
    const file = seedDiffHost({
      environmentId: 'env-stage-surface-old',
      stageContentSupported: false
    })
    const onContentChange = vi.fn()
    const onSave = vi.fn(async (_content: string) => true)
    const props = renderSurface(file, { onContentChange, onSave })
    await act(async () => {
      await Promise.resolve()
    })
    expect(props?.originalContent).toBe('old\n')
    expect(props?.modifiedContent).toBe('new\n')
    expect(props?.editable).toBe(true)
    expect(props?.hunkStaging).toBeNull()
    props?.onContentChange?.('edited\n')
    expect(onContentChange).toHaveBeenCalledWith('edited\n')
    await expect(props?.onSave?.('edited\n')).resolves.toBe(true)
    expect(onSave).toHaveBeenCalledWith('edited\n')
    expect(mocks.writeGitIndexContent).not.toHaveBeenCalled()
  })

  it('offers hunk staging to the diff viewer and executes a stage write when supported', async () => {
    const file = seedDiffHost({
      environmentId: 'env-stage-surface-new',
      stageContentSupported: true
    })
    const onContentChange = vi.fn()
    const onSave = vi.fn(async (_content: string) => true)
    const props = renderSurface(file, { onContentChange, onSave })
    await act(async () => {
      await Promise.resolve()
    })
    expect(props?.originalContent).toBe('old\n')
    expect(props?.modifiedContent).toBe('new\n')
    expect(props?.editable).toBe(true)
    props?.onContentChange?.('edited-supported\n')
    expect(onContentChange).toHaveBeenCalledWith('edited-supported\n')
    await expect(props?.onSave?.('edited-supported\n')).resolves.toBe(true)
    expect(onSave).toHaveBeenCalledWith('edited-supported\n')
    expect(props?.hunkStaging).not.toBeNull()
    expect(props?.hunkStaging?.mode).toBe('unstaged')
    expect(props?.hunkStaging?.isRename).toBe(false)
    if (!props?.hunkStaging) {
      throw new Error('expected hunk staging to be offered')
    }
    await props.hunkStaging.write('src/a.ts', 'new\n', 'stage')
    expect(mocks.writeGitIndexContent).toHaveBeenCalledWith(
      expect.objectContaining({
        relativePath: 'src/a.ts',
        content: 'new\n',
        operation: 'stage'
      })
    )
  })

  it('does not install hunk gutter or selected-range actions when the host capability is absent, and installs them when supported', async () => {
    const actions: string[] = []
    const { diffEditor, modifiedEditor } = fakeEditorCallbacks()
    const modified = modifiedEditor(actions)
    const diff = diffEditor(modified)
    const diffEditorRef = createRef<Monaco.editor.IStandaloneDiffEditor | null>()
    diffEditorRef.current = diff
    const save = vi.fn()

    const oldFile = seedDiffHost({
      environmentId: 'env-stage-hook-old',
      stageContentSupported: false
    })
    const hidden = renderHook(() => {
      const writer = useDiffHunkIndexWriter(oldFile, true)
      useDiffHunkStaging(diffEditorRef, modified, {
        mode: writer ? 'unstaged' : null,
        relativePath: oldFile.relativePath,
        write: writer,
        canRevert: true,
        save
      })
      return writer
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(hidden.result.current).toBeNull()
    expect(actions).toEqual([])
    expect(mocks.registerHunkStageGutter).not.toHaveBeenCalled()
    hidden.unmount()

    const newFile = seedDiffHost({
      environmentId: 'env-stage-hook-new',
      stageContentSupported: true
    })
    const shown = renderHook(() => {
      const writer = useDiffHunkIndexWriter(newFile, true)
      useDiffHunkStaging(diffEditorRef, modified, {
        mode: writer ? 'unstaged' : null,
        relativePath: newFile.relativePath,
        write: writer,
        canRevert: true,
        save
      })
      return writer
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(shown.result.current).not.toBeNull()
    expect(mocks.registerHunkStageGutter).toHaveBeenCalledWith(diff, expect.any(Function))
    expect(actions).toContain('orca.diff.stageSelectedRanges')
    expect(actions).toContain('orca.diff.revertSelectedRanges')
    shown.unmount()
  })
})
