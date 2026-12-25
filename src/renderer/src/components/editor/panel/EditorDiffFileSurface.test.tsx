// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { DiffContent } from '../loading/editor-panel-content-types'
import type { useMarkdownDocuments } from '../markdown/documents/useMarkdownDocuments'
import { EditorDiffFileSurface } from './EditorDiffFileSurface'

type ViewerProps = {
  editable: boolean
  originalConversionFailed?: boolean
  disableRevert?: boolean
  hunkStaging?: unknown
  onSave?: unknown
  onContentChange?: unknown
}
const viewer = vi.hoisted(
  (): { props: ViewerProps | null; writerEnabled: boolean[]; liveStatusEntry: boolean } => ({
    props: null,
    writerEnabled: [],
    liveStatusEntry: true
  })
)
vi.mock('../editor-lazy-views', () => ({
  DiffViewer: (props: ViewerProps) => {
    viewer.props = props
    return null
  },
  ImageDiffViewer: () => null,
  MarkdownPreview: () => null
}))
vi.mock('../diff/hunk-staging/use-diff-hunk-staging', () => ({
  useDiffHunkIndexWriter: (_file: OpenFile, enabled: boolean) => {
    viewer.writerEnabled.push(enabled)
    return enabled && viewer.liveStatusEntry
      ? Object.assign(async () => true, { writing: () => false })
      : null
  },
  useDiffTabLiveStatusEntry: (_file: OpenFile, enabled: boolean) =>
    enabled ? viewer.liveStatusEntry : true
}))

const file: OpenFile = {
  id: 'wt::diff::ref-worktree::c::a.txt',
  filePath: '/repo/a.txt',
  relativePath: 'a.txt',
  worktreeId: 'wt',
  language: 'plaintext',
  mode: 'diff',
  diffSource: 'ref-worktree',
  isDirty: false,
  runtimeEnvironmentId: null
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
  activeFile: OpenFile,
  diff: DiffContent,
  liveStatusEntry = true
): ViewerProps | null {
  viewer.props = null
  viewer.writerEnabled = []
  viewer.liveStatusEntry = liveStatusEntry
  render(
    <EditorDiffFileSurface
      activeFile={activeFile}
      diffContent={diff}
      editBuffer={undefined}
      resolvedLanguage="plaintext"
      sideBySide
      viewStateScopeId="scope"
      diffViewStateKey="key"
      mdViewMode="source"
      isMarkdown={false}
      showMarkdownTableOfContents={false}
      onCloseMarkdownTableOfContents={() => {}}
      markdownAnnotationsEnabled={false}
      markdownDocuments={markdownDocuments}
      onContentChange={() => {}}
      onSave={async () => true}
      reloadContent={() => {}}
    />
  )
  return viewer.props
}

function renderDiff(
  workingTreeEditable: boolean,
  originalConversionFailed?: boolean
): ViewerProps | null {
  const diff: DiffContent = {
    kind: 'text',
    originalContent: 'at ref\n',
    modifiedContent: workingTreeEditable ? 'on disk\n' : '',
    originalIsBinary: false,
    modifiedIsBinary: false,
    workingTreeEditable,
    ...(originalConversionFailed ? { originalConversionFailed: true } : {})
  }
  return renderSurface(file, diff)
}

afterEach(cleanup)

describe('ref ↔ working tree file diff', () => {
  it('edits and saves the working-tree side when the host reports it editable', () => {
    const props = renderDiff(true)
    expect(props?.editable).toBe(true)
    expect(props?.onSave).toBeTypeOf('function')
    expect(props?.onContentChange).toBeTypeOf('function')
  })

  it('offers no edit or save for a side the host reports read-only, such as a deleted file', () => {
    const props = renderDiff(false)
    expect(props?.editable).toBe(false)
    expect(props?.onSave).toBeUndefined()
    expect(props?.onContentChange).toBeUndefined()
  })

  it('forwards checkout conversion failure to disable reverts while keeping the working side editable', () => {
    const props = renderDiff(true, true)
    expect(props?.editable).toBe(true)
    expect(props?.originalConversionFailed).toBe(true)
  })
})

describe('diff load error guard', () => {
  const unstagedFile: OpenFile = {
    ...file,
    id: 'wt::diff::unstaged::a.txt',
    diffSource: 'unstaged'
  }
  const stagedFile: OpenFile = { ...file, id: 'wt::diff::staged::a.txt', diffSource: 'staged' }

  it('disables hunk staging and modified-side editing when diff loading failed', () => {
    const errorDiff: DiffContent = {
      kind: 'text',
      originalContent: '',
      modifiedContent: 'Error loading diff: boom',
      originalIsBinary: false,
      modifiedIsBinary: false,
      loadError: 'Error loading diff: boom'
    }
    const unstagedProps = renderSurface(unstagedFile, errorDiff)
    expect(unstagedProps?.editable).toBe(false)
    expect(unstagedProps?.onSave).toBeUndefined()
    expect(unstagedProps?.onContentChange).toBeUndefined()
    expect(unstagedProps?.hunkStaging).toBeNull()
    expect(viewer.writerEnabled).toEqual([false])

    const stagedProps = renderSurface(stagedFile, errorDiff)
    expect(stagedProps?.editable).toBe(false)
    expect(stagedProps?.hunkStaging).toBeNull()
    expect(viewer.writerEnabled).toEqual([false])
  })

  it('keeps hunk staging and editing enabled on a loaded unstaged diff', () => {
    const okDiff: DiffContent = {
      kind: 'text',
      originalContent: 'old\n',
      modifiedContent: 'new\n',
      originalIsBinary: false,
      modifiedIsBinary: false
    }
    const props = renderSurface(unstagedFile, okDiff)
    expect(props?.editable).toBe(true)
    expect(props?.disableRevert).toBe(false)
    expect(props?.onSave).toBeTypeOf('function')
    expect(props?.hunkStaging).not.toBeNull()
    expect(viewer.writerEnabled).toEqual([true])
  })

  it('disables hunk staging and revert when the host decoded a side from another encoding', () => {
    const decodedDiff: DiffContent = {
      kind: 'text',
      originalContent: 'old\n',
      modifiedContent: 'new\n',
      originalIsBinary: false,
      modifiedIsBinary: false,
      modifiedUtf8DiskSignature: 'utf8-baseline'
    }
    const unstagedProps = renderSurface(unstagedFile, decodedDiff)
    expect(unstagedProps?.hunkStaging).toBeNull()
    expect(unstagedProps?.disableRevert).toBe(true)
    expect(viewer.writerEnabled).toEqual([false])

    const stagedProps = renderSurface(stagedFile, decodedDiff)
    expect(stagedProps?.hunkStaging).toBeNull()
    expect(stagedProps?.disableRevert).toBe(true)
    expect(viewer.writerEnabled).toEqual([false])
  })

  it('disables built-in revert controls when an unstaged diff tab loses its live status entry', () => {
    const okDiff: DiffContent = {
      kind: 'text',
      originalContent: 'old\n',
      modifiedContent: 'new\n',
      originalIsBinary: false,
      modifiedIsBinary: false
    }
    const props = renderSurface(unstagedFile, okDiff, false)
    expect(props?.hunkStaging).toBeNull()
    expect(props?.disableRevert).toBe(true)
  })
})
