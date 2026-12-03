// @vitest-environment happy-dom
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { GitRefWorkingTreeDiffResult } from '../../../../../shared/git/diff/git-diff-compare-types'
import type { useMarkdownDocuments } from '../markdown/documents/useMarkdownDocuments'
import { EditorDiffFileSurface } from './EditorDiffFileSurface'

type ViewerProps = {
  editable: boolean
  originalConversionFailed?: boolean
  onSave?: unknown
  onContentChange?: unknown
}
const viewer = vi.hoisted((): { props: ViewerProps | null } => ({ props: null }))
vi.mock('../editor-lazy-views', () => ({
  DiffViewer: (props: ViewerProps) => {
    viewer.props = props
    return null
  },
  ImageDiffViewer: () => null,
  MarkdownPreview: () => null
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

function renderDiff(
  workingTreeEditable: boolean,
  originalConversionFailed?: boolean
): ViewerProps | null {
  viewer.props = null
  const diff: GitRefWorkingTreeDiffResult = {
    kind: 'text',
    originalContent: 'at ref\n',
    modifiedContent: workingTreeEditable ? 'on disk\n' : '',
    originalIsBinary: false,
    modifiedIsBinary: false,
    workingTreeEditable,
    ...(originalConversionFailed ? { originalConversionFailed: true } : {})
  }
  render(
    <EditorDiffFileSurface
      activeFile={file}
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
