import { describe, expect, it } from 'vitest'
import { createEditorTabsStore } from '../editor-slice-test-harness'
import { buildEditorSessionData } from '@/lib/workspace/persistence/workspace-session'

const OID = '34dc2d12519b4440cb6ecf27096b0a97d64ebb56'
const FILE = '/repo/src/a.ts'
const revision = {
  oid: OID,
  path: 'src/a.ts',
  git: { target: { kind: 'local' as const }, worktreeId: 'wt-1', worktreePath: '/repo' }
}

function openWorkingFile(store: ReturnType<typeof createEditorTabsStore>): string {
  const opened = store.getState().openFile({
    filePath: FILE,
    relativePath: 'src/a.ts',
    worktreeId: 'wt-1',
    language: 'typescript',
    mode: 'edit'
  })
  if (typeof opened !== 'string') {
    throw new Error('Expected synchronous openFile id')
  }
  return opened
}

describe('openFileRevision', () => {
  it('opens a read-only tab of its own beside the working file and reuses it', () => {
    const store = createEditorTabsStore()
    const workingId = openWorkingFile(store)

    const opened = store
      .getState()
      .openFileRevision('wt-1', FILE, 'src/a.ts', revision, 'typescript')
    expect(opened?.fileId).not.toBe(workingId)
    expect(store.getState().activeFileId).toBe(opened?.fileId)
    expect(store.getState().openFiles.find((file) => file.id === opened?.fileId)).toMatchObject({
      filePath: FILE,
      mode: 'edit',
      readOnly: true,
      gitRevision: revision
    })

    const again = store
      .getState()
      .openFileRevision('wt-1', FILE, 'src/a.ts', revision, 'typescript')
    expect(again?.fileId).toBe(opened?.fileId)
    expect(store.getState().openFiles).toHaveLength(2)
  })

  it('never takes the working file open, and is not persisted', () => {
    const store = createEditorTabsStore()
    store.getState().openFileRevision('wt-1', FILE, 'src/a.ts', revision, 'typescript')

    const workingId = openWorkingFile(store)
    const working = store.getState().openFiles.find((file) => file.id === workingId)
    expect(working?.gitRevision).toBeUndefined()
    expect(store.getState().activeFileId).toBe(workingId)

    const { openFiles, editorDrafts } = store.getState()
    const session = buildEditorSessionData(openFiles, editorDrafts, {}, {}, {})
    const persisted = session.openFilesByWorktree?.['wt-1']
    expect(persisted).toEqual([expect.objectContaining({ filePath: FILE })])
    expect(persisted?.[0]).not.toHaveProperty('readOnly')
  })
})
