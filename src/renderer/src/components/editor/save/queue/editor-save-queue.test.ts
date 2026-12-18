import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { captureEditorFileOperationProvenance } from '@/lib/editor/file-operations/editor-file-operation-provenance'
import {
  beginEditorPathMove,
  settleEditorPathMove
} from '../../file-ownership/editor-path-move-inflight'
import { getWrittenContentDiskSignature } from '../../../../../../shared/file-write/disk-baseline-signature'
import { ORCA_EDITOR_FILE_CACHE_STALE_EVENT } from '../../autosave/editor-autosave'
import { createEditorSaveQueue } from './editor-save-queue'
import type { EditorSaveQueue } from './editor-save-queue-contract'
import { __clearSelfWriteRegistryForTests } from '../../external-changes/editor-self-write-registry'
import {
  createEditorStore,
  createFakeEditorDisk,
  stubEditorWindowWithDisk,
  withLoadedBaselines,
  type FakeEditorDisk
} from '../../autosave/editor-autosave-controller-test-fixture'
import { useAppStore } from '@/store'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { drawTabsFromMain } from '@/store/slices/tabs/tabs-drawn-from-main.test-fixture'
import { layoutApplyTestTransport } from '@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture'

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

const PATH = '/repo/a.ts'

function tab(id: string, patch: Partial<OpenFile> = {}): OpenFile {
  return {
    id,
    filePath: PATH,
    relativePath: 'a.ts',
    worktreeId: 'wt-1',
    language: 'typescript',
    isDirty: false,
    mode: 'edit',
    ...patch
  }
}

function holdNextWrite(disk: FakeEditorDisk): () => void {
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  // The first held write has no prior write to conflict with.
  disk.fs.writeFile.mockImplementationOnce(
    async ({ filePath, content }: { filePath: string; content: string }) => {
      await gate
      disk.files.set(filePath, content)
      return { ok: true }
    }
  )
  return release
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('editor save queue: one running and one queued save per record', () => {
  let disk: FakeEditorDisk
  let store: ReturnType<typeof createEditorStore>
  let queue: EditorSaveQueue
  let main: Awaited<ReturnType<typeof drawTabsFromMain>> | undefined

  const edit = (id: string, text: string): void => {
    store.getState().setEditorDraft(id, text)
    store.getState().markFileDirty(id, true)
  }
  const file = (id: string): OpenFile => {
    const found = store.getState().openFiles.find((openFile) => openFile.id === id)
    if (!found) {
      throw new Error(`no tab ${id}`)
    }
    return found
  }
  const writtenContents = (): string[] => disk.fs.writeFile.mock.calls.map(([args]) => args.content)

  beforeEach(() => {
    disk = stubEditorWindowWithDisk(createFakeEditorDisk({ [PATH]: '' }))
    store = createEditorStore()
    store.setState({ openFiles: [tab('a')] })
    withLoadedBaselines(store, disk)
    queue = createEditorSaveQueue(store)
  })

  afterEach(() => {
    if (main) {
      main.close()
      useAppStore.setState(useAppStore.getInitialState(), true)
      main = undefined
    }
    queue.dispose()
    __clearSelfWriteRegistryForTests()
    vi.unstubAllGlobals()
  })

  it('coalesces requests behind a running save into one save of the latest text', async () => {
    edit('a', 'a')
    const release = holdNextWrite(disk)
    const first = queue.queueSave(file('a'), 'a')
    await flush()
    edit('a', 'ab')
    const second = queue.queueSave(file('a'), 'ab', 'autosave')
    edit('a', 'abc')
    const third = queue.queueSave(file('a'), 'abc')
    expect(third).toBe(second)

    release()
    expect(await Promise.all([first, second, third])).toEqual(['written', 'written', 'written'])
    expect(writtenContents()).toEqual(['a', 'abc'])
    expect(disk.files.get(PATH)).toBe('abc')
    expect(file('a').isDirty).toBe(false)
  })

  it('serializes two tabs writing one file (edit + unstaged diff)', async () => {
    store.setState({
      openFiles: [
        ...store.getState().openFiles,
        tab('diff', { mode: 'diff', diffSource: 'unstaged' })
      ]
    })
    withLoadedBaselines(store, disk)
    edit('a', 'from edit')
    edit('diff', 'from diff')
    const release = holdNextWrite(disk)
    const editSave = queue.queueSave(file('a'), 'from edit')
    await flush()
    const diffSave = queue.queueSave(file('diff'), 'from diff')
    await flush()
    expect(disk.fs.writeFile).toHaveBeenCalledTimes(1)

    release()
    expect(await editSave).toBe('written')
    expect(await diffSave).toBe('blocked-stale')
    expect(disk.files.get(PATH)).toBe('from edit')
  })

  it('settle (rename, delete, hot exit) drains the running and queued saves, cancelling neither', async () => {
    edit('a', 'a')
    const release = holdNextWrite(disk)
    const first = queue.queueSave(file('a'), 'a')
    await flush()
    edit('a', 'ab')
    const queued = queue.queueSave(file('a'), 'ab')
    let settled = false
    const settle = queue.settleFileSaves('a').then(() => {
      settled = true
    })
    await flush()
    expect(settled).toBe(false)

    release()
    await settle
    expect(await first).toBe('written')
    expect(await queued).toBe('written')
    expect(disk.files.get(PATH)).toBe('ab')
    expect(file('a').isDirty).toBe(false)
  })

  it('keeps a comparison draft off a replacement at the old path and saves at the confirmed new path', async () => {
    const movedPath = '/repo/moved.ts'
    const rightPath = '/repo/right.ts'
    disk.files.set(PATH, 'left baseline')
    disk.files.set(rightPath, 'right baseline')
    queue.dispose()
    store = useAppStore
    store.setState(useAppStore.getInitialState(), true)
    store.setState({
      activeWorktreeId: 'wt-1',
      worktreesByRepo: {
        'repo-1': [makeWorktree({ id: 'wt-1', repoId: 'repo-1', path: '/repo', hostId: 'local' })]
      }
    })
    queue = createEditorSaveQueue(store)
    main = await drawTabsFromMain(store)
    const state = store.getState()
    const operationProvenance = captureEditorFileOperationProvenance(state, 'wt-1', null, true)
    const left = { ...tab('unused'), runtimeEnvironmentId: null, operationProvenance }
    const ordinary = state.openFile(left)
    if (typeof ordinary !== 'string') {
      throw new Error('Expected synchronous openFile id')
    }
    const right = { ...left, filePath: rightPath, relativePath: 'right.ts' }
    const comparisonId = state.openFile({ ...right, mode: 'diff', fileComparison: { left, right } })
    if (typeof comparisonId !== 'string') {
      throw new Error('Expected synchronous openFile id')
    }
    await main.settle()
    const view = store
      .getState()
      .openFiles.find(
        (f) => f.comparisonView?.comparisonId === comparisonId && f.comparisonView.side === 'left'
      )!
    state.setLastKnownDiskSignature(view.id, getWrittenContentDiskSignature('left baseline'))
    edit(view.id, 'left draft')
    expect(store.getState().editorDrafts[ordinary]).toBe('left draft')

    beginEditorPathMove({
      operationId: 'test-compare-move',
      worktreeId: 'wt-1',
      runtimeEnvironmentId: null,
      sourcePaths: [PATH]
    })
    try {
      disk.files.set(movedPath, 'left baseline')
      // Even a replacement with identical bytes is the wrong write target during a move.
      expect(await queue.queueSave(file(view.id), 'left draft')).toBe('blocked-stale')
      expect(disk.files.get(PATH)).toBe('left baseline')
      const rekeys = [view.id, ordinary].map((oldFileId) => ({
        oldFileId,
        newFileId: oldFileId === view.id ? view.id : movedPath,
        oldFilePath: PATH,
        newFilePath: movedPath,
        newRelativePath: 'moved.ts'
      }))
      expect(state.rekeyOpenFilesForPathChange({ rekeys })).toEqual({ ok: true })
      await main.settle()
      const workspace = layoutApplyTestTransport.mainModel?.workspaces['wt-1']
      const tabId = workspace?.tabs.find((row) => row.entityId === comparisonId)?.id
      expect(tabId && workspace?.editorViews?.[tabId]?.view).toMatchObject({
        mode: 'diff',
        fileComparison: { left: { filePath: movedPath }, right: { filePath: rightPath } }
      })
    } finally {
      settleEditorPathMove('test-compare-move')
    }
    expect(await queue.queueSave(file(view.id), 'left draft')).toBe('written')
    expect(disk.files.get(PATH)).toBe('left baseline')
    expect(disk.files.get(movedPath)).toBe('left draft')
    expect(disk.files.get(rightPath)).toBe('right baseline')
  })

  it('refreshes a clean edit peer when an unstaged diff tab saves the same file', async () => {
    store.setState({
      openFiles: [
        ...store.getState().openFiles,
        tab('diff', { mode: 'diff', diffSource: 'unstaged' })
      ]
    })
    withLoadedBaselines(store, disk)
    const staleIds: string[] = []
    const onStale = (event: Event): void => {
      if (event instanceof CustomEvent && typeof event.detail?.fileId === 'string') {
        staleIds.push(event.detail.fileId)
      }
    }
    window.addEventListener(ORCA_EDITOR_FILE_CACHE_STALE_EVENT, onStale)
    try {
      edit('diff', 'saved from diff')
      expect(await queue.queueSave(file('diff'), 'saved from diff')).toBe('written')
    } finally {
      window.removeEventListener(ORCA_EDITOR_FILE_CACHE_STALE_EVENT, onStale)
    }

    expect(file('a').lastKnownDiskSignature).toBe(getWrittenContentDiskSignature('saved from diff'))
    expect(file('a').externalMutation).toBeUndefined()
    expect(staleIds).toEqual(['a'])
  })

  it('refreshes a clean unstaged diff peer and ignores staged/revision tabs when an edit tab saves', async () => {
    store.setState({
      openFiles: [
        ...store.getState().openFiles,
        tab('diff-unstaged', { mode: 'diff', diffSource: 'unstaged' }),
        tab('diff-staged', { mode: 'diff', diffSource: 'staged' }),
        tab('rev', {
          mode: 'edit',
          readOnly: true,
          gitRevision: {
            oid: 'deadbeef',
            path: 'a.ts',
            git: { target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' }
          }
        })
      ]
    })
    withLoadedBaselines(store, disk)
    const initialSignature = file('diff-staged').lastKnownDiskSignature
    const staleIds: string[] = []
    const onStale = (event: Event): void => {
      if (event instanceof CustomEvent && typeof event.detail?.fileId === 'string') {
        staleIds.push(event.detail.fileId)
      }
    }
    window.addEventListener(ORCA_EDITOR_FILE_CACHE_STALE_EVENT, onStale)
    try {
      edit('a', 'saved from edit')
      expect(await queue.queueSave(file('a'), 'saved from edit')).toBe('written')
    } finally {
      window.removeEventListener(ORCA_EDITOR_FILE_CACHE_STALE_EVENT, onStale)
    }

    expect(file('diff-unstaged').lastKnownDiskSignature).toBe(
      getWrittenContentDiskSignature('saved from edit')
    )
    expect(file('diff-staged').lastKnownDiskSignature).toBe(initialSignature)
    expect(staleIds).toEqual(['diff-unstaged'])
  })

  it('marks a dirty cross-mode peer as externally changed without advancing its baseline', async () => {
    store.setState({
      openFiles: [
        ...store.getState().openFiles,
        tab('diff', { mode: 'diff', diffSource: 'unstaged' })
      ]
    })
    withLoadedBaselines(store, disk)
    const initialSignature = file('a').lastKnownDiskSignature
    edit('a', 'unsaved edit draft')
    edit('diff', 'saved from diff')

    expect(await queue.queueSave(file('diff'), 'saved from diff')).toBe('written')
    expect(file('a').externalMutation).toBe('changed')
    expect(file('a').isDirty).toBe(true)
    expect(file('a').lastKnownDiskSignature).toBe(initialSignature)
    expect(store.getState().editorDrafts['a']).toBe('unsaved edit draft')
  })

  it('marks a dirty unstaged diff peer as externally changed when the edit tab saves', async () => {
    store.setState({
      openFiles: [
        ...store.getState().openFiles,
        tab('diff', { mode: 'diff', diffSource: 'unstaged' })
      ]
    })
    withLoadedBaselines(store, disk)
    const initialSignature = file('diff').lastKnownDiskSignature
    edit('a', 'saved from edit')
    edit('diff', 'unsaved diff draft')

    expect(await queue.queueSave(file('a'), 'saved from edit')).toBe('written')
    expect(file('diff').externalMutation).toBe('changed')
    expect(file('diff').isDirty).toBe(true)
    expect(file('diff').lastKnownDiskSignature).toBe(initialSignature)
    expect(store.getState().editorDrafts['diff']).toBe('unsaved diff draft')
  })

  it('isolates staged/branch/commit diffs and routes ref-worktree peers when saving an unstaged diff', async () => {
    store.setState({
      openFiles: [
        tab('diff-unstaged', { mode: 'diff', diffSource: 'unstaged' }),
        tab('diff-staged', { mode: 'diff', diffSource: 'staged' }),
        tab('diff-branch', { mode: 'diff', diffSource: 'branch' }),
        tab('diff-commit', { mode: 'diff', diffSource: 'commit' }),
        tab('diff-ref-clean', { mode: 'diff', diffSource: 'ref-worktree' }),
        tab('diff-ref-dirty', { mode: 'diff', diffSource: 'ref-worktree' })
      ]
    })
    withLoadedBaselines(store, disk)
    const stagedSig = file('diff-staged').lastKnownDiskSignature
    const branchSig = file('diff-branch').lastKnownDiskSignature
    const commitSig = file('diff-commit').lastKnownDiskSignature
    const refDirtySig = file('diff-ref-dirty').lastKnownDiskSignature
    edit('diff-ref-dirty', 'unsaved ref-worktree draft')
    edit('diff-unstaged', 'saved from unstaged diff')

    const staleIds: string[] = []
    const onStale = (event: Event): void => {
      if (event instanceof CustomEvent && typeof event.detail?.fileId === 'string') {
        staleIds.push(event.detail.fileId)
      }
    }
    window.addEventListener(ORCA_EDITOR_FILE_CACHE_STALE_EVENT, onStale)
    try {
      expect(await queue.queueSave(file('diff-unstaged'), 'saved from unstaged diff')).toBe(
        'written'
      )
    } finally {
      window.removeEventListener(ORCA_EDITOR_FILE_CACHE_STALE_EVENT, onStale)
    }

    const expectedSig = getWrittenContentDiskSignature('saved from unstaged diff')
    expect(file('diff-unstaged').lastKnownDiskSignature).toBe(expectedSig)
    expect(file('diff-staged').lastKnownDiskSignature).toBe(stagedSig)
    expect(file('diff-branch').lastKnownDiskSignature).toBe(branchSig)
    expect(file('diff-commit').lastKnownDiskSignature).toBe(commitSig)
    expect(file('diff-ref-clean').lastKnownDiskSignature).toBe(expectedSig)
    expect(file('diff-ref-dirty').externalMutation).toBe('changed')
    expect(file('diff-ref-dirty').lastKnownDiskSignature).toBe(refDirtySig)
    expect(store.getState().editorDrafts['diff-ref-dirty']).toBe('unsaved ref-worktree draft')
    expect(staleIds).toEqual(['diff-ref-clean'])
  })

  it('advances a bound markdown-preview baseline without emitting cache-stale when its source edit tab saves', async () => {
    store.setState({
      openFiles: [
        tab('md-edit', { filePath: '/repo/doc.md', relativePath: 'doc.md', language: 'markdown' }),
        tab('md-preview', {
          filePath: '/repo/doc.md',
          relativePath: 'doc.md',
          language: 'markdown',
          mode: 'markdown-preview',
          markdownPreviewSourceFileId: 'md-edit'
        }),
        tab('md-diff', {
          filePath: '/repo/doc.md',
          relativePath: 'doc.md',
          language: 'markdown',
          mode: 'diff',
          diffSource: 'unstaged'
        })
      ]
    })
    disk.files.set('/repo/doc.md', '# before')
    withLoadedBaselines(store, disk)

    const staleIds: string[] = []
    const onStale = (event: Event): void => {
      if (event instanceof CustomEvent && typeof event.detail?.fileId === 'string') {
        staleIds.push(event.detail.fileId)
      }
    }
    window.addEventListener(ORCA_EDITOR_FILE_CACHE_STALE_EVENT, onStale)
    try {
      edit('md-edit', '# after')
      expect(await queue.queueSave(file('md-edit'), '# after')).toBe('written')
    } finally {
      window.removeEventListener(ORCA_EDITOR_FILE_CACHE_STALE_EVENT, onStale)
    }

    expect(file('md-preview').lastKnownDiskSignature).toBe(
      getWrittenContentDiskSignature('# after')
    )
    expect(staleIds).toEqual(['md-diff'])
  })
})
