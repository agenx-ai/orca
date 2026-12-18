import { expect, it } from 'vitest'
import { captureEditorFileOperationProvenance } from '@/lib/editor/file-operations/editor-file-operation-provenance'
import { comparisonViews } from '../buffers/editor-comparison-views'
import { createEditorTabsStore } from '../editor-slice-test-harness'
import { rekeyOpenFilesPatch } from '../file-ids/rekey-open-files-action'
import { applyOpenFileToState, type OpenFileApplyScratch } from './open-file-apply'

it('drops a heading anchor armed by an earlier link open so a later open does not jump', () => {
  const store = createEditorTabsStore()
  store.setState({ pendingMarkdownAnchor: { fileId: '/repo/docs/guide.md', anchor: 'install' } })

  store.getState().openFile({
    filePath: '/repo/docs/guide.md',
    relativePath: 'docs/guide.md',
    worktreeId: 'wt-1',
    language: 'markdown',
    mode: 'edit'
  })

  expect(store.getState().openFiles.map((file) => file.filePath)).toEqual(['/repo/docs/guide.md'])
  expect(store.getState().pendingMarkdownAnchor).toBeNull()
})

it('reuses a reordered comparison after rename without changing its sides or drafts', () => {
  const { getState, setState } = createEditorTabsStore()
  const worktreeId = 'wt-1'
  const operationProvenance = captureEditorFileOperationProvenance(
    getState(),
    worktreeId,
    null,
    true
  )
  const side = (relativePath: string) => ({
    filePath: `/repo/${relativePath}`,
    relativePath,
    worktreeId,
    language: 'plaintext',
    runtimeEnvironmentId: null,
    operationProvenance
  })
  const a = side('a.txt')
  const b = side('b.txt')
  const z = side('z.txt')
  const compare = (left: typeof a, right: typeof a) => {
    const scratch: OpenFileApplyScratch = {
      editorItemFileId: right.filePath,
      editorItemTargetGroupId: undefined,
      editorItemIsPreview: false,
      refused: false
    }
    setState((state) =>
      applyOpenFileToState(
        state,
        { ...right, mode: 'diff', readOnly: true, fileComparison: { left, right } },
        undefined,
        scratch
      )
    )
    return scratch.editorItemFileId
  }

  const id = compare(a, b)
  const [left, right] = comparisonViews(getState().openFiles, id)
  getState().setEditorDraft(left.id, 'draft from a.txt')
  getState().setEditorDraft(right.id, 'draft from b.txt')
  const renamed = rekeyOpenFilesPatch(
    getState(),
    [
      {
        oldFileId: left.id,
        newFileId: left.id,
        oldFilePath: a.filePath,
        newFilePath: z.filePath,
        newRelativePath: z.relativePath
      }
    ],
    undefined
  )
  if (!renamed.ok) {
    throw new Error(`Could not rekey comparison side: ${renamed.reason}`)
  }
  setState(renamed.patch)

  expect(compare(b, z)).toBe(id)
  const { openFiles, editorDrafts } = getState()
  expect(openFiles.filter((file) => file.fileComparison)).toMatchObject([
    { id, filePath: '/repo/b.txt', relativePath: 'b.txt', fileComparison: { left: z, right: b } }
  ])
  expect(
    comparisonViews(openFiles, id).map((view) => ({
      id: view.id,
      side: view.comparisonView?.side,
      path: view.filePath,
      draft: editorDrafts[view.id]
    }))
  ).toEqual([
    { id: left.id, side: 'left', path: '/repo/z.txt', draft: 'draft from a.txt' },
    { id: right.id, side: 'right', path: '/repo/b.txt', draft: 'draft from b.txt' }
  ])
})
