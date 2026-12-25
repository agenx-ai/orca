import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { assertEditorBufferInvariant } from './editor-buffer-record-lifecycle'
import { makeWorktree } from '../../worktrees/worktree.test-fixture'
import type { OpenFile } from '../types/open-file'
import { isDetachedEditorBufferId } from './editor-buffer-views'
import './editor-buffer-rejoin'
import { getEditorModelOwnerKey } from '@/components/editor/model-lifetime/identity/editor-model-owner'
import { captureEditorFileOperationProvenance } from '@/lib/editor/file-operations/editor-file-operation-provenance'
import { buildEditorExternalWatchEventHandler } from '@/components/editor/external-changes/watching/editor-external-watch-event-reconciliation'
import { verifyLatchedEditorMoveDestinations } from '@/components/editor/external-changes/watching/editor-external-watch-disk-verification'
import { createEditorSaveQueue } from '@/components/editor/save/queue/editor-save-queue'
import { withEditorFileWriteLock } from '@/components/editor/save/queue/editor-file-write-lock'
import { editorPhysicalFileKey } from '@/components/editor/model-lifetime/identity/editor-physical-file-key'
import {
  createFakeEditorDisk,
  stubEditorWindowWithDisk
} from '@/components/editor/autosave/editor-autosave-controller-test-fixture'
import { getDiskBaselineSignature } from '../../../../../../shared/file-write/disk-baseline-signature'
import {
  drawTabsFromMain,
  type TabsDrawnFromMain
} from '../../tabs/tabs-drawn-from-main.test-fixture'

// Switch on, main renames the files and its answer rekeys the content.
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

function tab(id: string, worktreeId: string, patch: Partial<OpenFile> = {}): OpenFile {
  return {
    id,
    filePath: '/repo/a.ts',
    relativePath: 'a.ts',
    worktreeId,
    language: 'typescript',
    isDirty: false,
    mode: 'edit',
    lastKnownDiskSignature: 'sig-base',
    ...patch
  }
}

const state = () => useAppStore.getState()
const view = (id: string) => state().openFiles.find((file) => file.id === id)
const recordOf = (id: string) => state().editorBufferIdOf[id]
// Why: a rejoin runs on the next microtask, after the caller finishes settling the record.
const settled = () => Promise.resolve()

let main: TabsDrawnFromMain

beforeEach(async () => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    worktreesByRepo: {
      'repo-1': [
        makeWorktree({ id: 'wt-1', repoId: 'repo-1', path: '/repo', hostId: 'local' }),
        makeWorktree({ id: 'wt-2', repoId: 'repo-1', path: '/repo', hostId: 'local' })
      ]
    }
  })
  main = await drawTabsFromMain(useAppStore)
})

afterEach(() => main.close())

/** A restored divergent pair: `a` holds "abc", `b` holds "abcd" and is detached. */
function divergentPair(bPatch: Partial<OpenFile> = {}): void {
  useAppStore.setState({
    openFiles: [
      tab('a', 'wt-1', { isDirty: true }),
      tab('b', 'wt-2', { isDirty: true, ...bPatch })
    ],
    editorDrafts: { a: 'abc', b: 'abcd' }
  })
  expect(isDetachedEditorBufferId(recordOf('b'))).toBe(true)
}

describe('detached records rejoin once one side is clean', () => {
  it('stay apart while both sides hold unsaved edits', async () => {
    divergentPair()
    state().setEditorDraft('a', 'abcX')
    await settled()
    expect(recordOf('b')).not.toBe(recordOf('a'))
    expect(state().editorDrafts.b).toBe('abcd')
  })

  it('the partner saving rejoins: the dirty side wins with its own draft and old baseline', async () => {
    divergentPair()
    // As a written save settles: new baseline, clean, draft cleared.
    state().setLastKnownDiskSignature('a', 'sig-abc')
    state().markFileDirty('a', false)
    state().clearEditorDraft('a')
    expect(recordOf('b')).not.toBe(recordOf('a'))
    await settled()

    expect(recordOf('b')).toBe(recordOf('a'))
    expect(state().editorBufferDetached).toEqual({})
    for (const id of ['a', 'b']) {
      expect(state().editorDrafts[id]).toBe('abcd')
      expect(view(id)?.isDirty).toBe(true)
      // Why the old baseline: the next save is refused and raises the banner on every view.
      expect(view(id)?.lastKnownDiskSignature).toBe('sig-base')
    }
    expect(() => assertEditorBufferInvariant(state())).not.toThrow()
  })

  it('the detached side discarding rejoins as a clean view of the partner', async () => {
    divergentPair()
    state().markFileDirty('b', false)
    state().clearEditorDraft('b')
    await settled()

    expect(recordOf('b')).toBe(recordOf('a'))
    expect(state().editorDrafts.b).toBe('abc')
    expect(view('b')?.isDirty).toBe(true)
  })
})

describe('a dirty record whose last view closed without a prompt', () => {
  function closeWithoutPrompt(ids: string[], notice = 1): void {
    useAppStore.setState((s) => ({
      openFiles: s.openFiles.filter((file) => !ids.includes(file.id)),
      editorBufferKeepRequest: { viewIds: new Set(ids), notice }
    }))
  }

  it('is kept, and reopening the file joins it: draft, dirty flag and baseline', () => {
    useAppStore.setState({
      openFiles: [tab('a', 'wt-1', { isDirty: true, lastKnownDiskSignature: 'sig-old' })],
      editorDrafts: { a: 'kept edits' }
    })
    const recordId = recordOf('a')
    closeWithoutPrompt(['a'])
    expect(Object.keys(state().editorBuffers)).toEqual([])
    expect(state().editorBufferKept[recordId]?.draft).toBe('kept edits')

    useAppStore.setState((s) => ({ openFiles: [...s.openFiles, tab('b', 'wt-2')] }))
    expect(recordOf('b')).toBe(recordId)
    expect(state().editorDrafts.b).toBe('kept edits')
    expect(view('b')?.isDirty).toBe(true)
    expect(view('b')?.lastKnownDiskSignature).toBe('sig-old')
    expect(state().editorBufferKept).toEqual({})
  })

  it('a divergent dirty view reopening it stays detached, on its own model, until one side is clean', async () => {
    useAppStore.setState({
      openFiles: [tab('a', 'wt-1', { isDirty: true })],
      editorDrafts: { a: 'kept edits' }
    })
    const recordId = recordOf('a')
    const keptOwner = getEditorModelOwnerKey(view('a')!, state())
    closeWithoutPrompt(['a'])
    useAppStore.setState((s) => ({
      openFiles: [...s.openFiles, tab('b', 'wt-2', { isDirty: true })],
      editorDrafts: { ...s.editorDrafts, b: 'other edits' }
    }))
    await settled()
    expect(state().editorDrafts.b).toBe('other edits')
    expect(state().editorBufferKept[recordId]?.draft).toBe('kept edits')
    // Not the kept record's id, so not its model address either.
    expect(isDetachedEditorBufferId(recordOf('b'))).toBe(true)
    expect(getEditorModelOwnerKey(view('b')!, state())).not.toBe(keptOwner)

    state().markFileDirty('b', false)
    state().clearEditorDraft('b')
    await settled()
    // Clean, it rejoins: the kept edits win.
    expect(recordOf('b')).toBe(recordId)
    expect(state().editorDrafts.b).toBe('kept edits')
    expect(state().editorBufferKept).toEqual({})
  })

  it('is dropped when a rename moves another file onto its path', async () => {
    useAppStore.setState({
      openFiles: [tab('a', 'wt-1', { isDirty: true })],
      editorDrafts: { a: 'kept edits' }
    })
    const recordId = recordOf('a')
    closeWithoutPrompt(['a'])
    state().openFile({
      filePath: '/repo/z.ts',
      relativePath: 'z.ts',
      worktreeId: 'wt-1',
      language: 'typescript',
      mode: 'edit'
    })
    await main.settle()
    expect(view('/repo/z.ts')).toBeDefined()
    state().rekeyOpenFilesForPathChange({
      rekeys: [
        {
          oldFileId: '/repo/z.ts',
          newFileId: '/repo/a.ts',
          oldFilePath: '/repo/z.ts',
          newFilePath: '/repo/a.ts',
          newRelativePath: 'a.ts'
        }
      ]
    })
    await main.settle()
    expect(recordOf('/repo/a.ts')).toBe(recordId)
    expect(state().editorDrafts['/repo/a.ts']).toBeUndefined()
    expect(view('/repo/a.ts')?.isDirty).toBe(false)
    expect(state().editorBufferKept).toEqual({})
  })

  it('is dropped when its own removal notice goes away, not when an older one does', () => {
    useAppStore.setState({
      openFiles: [tab('a', 'wt-1', { isDirty: true })],
      editorDrafts: { a: 'kept edits' }
    })
    closeWithoutPrompt(['a'], 2)
    state().releaseKeptEditorBuffers(1)
    expect(Object.keys(state().editorBufferKept)).toHaveLength(1)
    state().releaseKeptEditorBuffers(2)
    expect(state().editorBufferKept).toEqual({})
  })
})

describe('comparison buffer ownership', () => {
  const path = '/repo/a.ts'
  const movedPath = '/repo/moved.ts'
  const base = 'same bytes'
  const signature = getDiskBaselineSignature(base)
  let queue: ReturnType<typeof createEditorSaveQueue>
  let disk: ReturnType<typeof createFakeEditorDisk>

  beforeEach(() => {
    disk = stubEditorWindowWithDisk(createFakeEditorDisk({ [path]: base }))
    queue = createEditorSaveQueue(useAppStore)
  })

  afterEach(() => {
    queue.dispose()
    vi.unstubAllGlobals()
  })

  const ordinary = (operationProvenance?: OpenFile['operationProvenance']): string => {
    const opened = state().openFile({
      ...tab(path, 'wt-1'),
      runtimeEnvironmentId: null,
      operationProvenance
    })
    if (typeof opened !== 'string') {
      throw new Error('Expected synchronous openFile id')
    }
    return opened
  }

  async function comparison(provenance?: OpenFile['operationProvenance']): Promise<OpenFile> {
    const operationProvenance =
      provenance ?? captureEditorFileOperationProvenance(state(), 'wt-1', null, true)
    const left = { ...tab(path, 'wt-1'), operationProvenance, runtimeEnvironmentId: null }
    const right = { ...left, filePath: '/repo/right.ts', relativePath: 'right.ts' }
    const parent = state().openFile({ ...right, mode: 'diff', fileComparison: { left, right } })
    if (typeof parent !== 'string') {
      throw new Error('Expected synchronous openFile id')
    }
    await main.settle()
    return state().openFiles.find(
      (file) => file.comparisonView?.comparisonId === parent && file.comparisonView.side === 'left'
    )!
  }

  function edit(id: string, draft: string): void {
    state().setLastKnownDiskSignature(id, signature)
    state().setEditorDraft(id, draft)
    state().markFileDirty(id, true)
  }

  it('shares the current SSH owner, never the old endpoint with the same target ID', async () => {
    const targetId = 'comparison-target'
    const hostId = `ssh:${targetId}` as const
    useAppStore.setState({
      worktreesByRepo: {
        'repo-1': [makeWorktree({ id: 'wt-1', repoId: 'repo-1', path: '/repo', hostId })]
      }
    })
    const configure = (connectionGeneration: number) => {
      state().setSshConnectionState(targetId, {
        targetId,
        status: 'connected',
        error: null,
        reconnectAttempt: 0,
        connectionGeneration
      })
      return captureEditorFileOperationProvenance(state(), 'wt-1', null, true, hostId)
    }
    const endpointA = configure(1)
    const tabA = ordinary(endpointA)
    edit(tabA, 'only on A')
    const endpointB = configure(2)
    const compareB = await comparison(endpointB)
    expect(recordOf(compareB.id)).not.toBe(recordOf(tabA))
    expect(state().editorDrafts[compareB.id]).toBeUndefined()
    const tabB = ordinary(endpointB)
    expect(tabB).not.toBe(tabA)
    expect(recordOf(compareB.id)).toBe(recordOf(tabB))
    expect(getEditorModelOwnerKey(view(tabB)!, state())).not.toBe(
      getEditorModelOwnerKey(view(tabA)!, state())
    )
    edit(compareB.id, 'only on B')
    expect(state().editorDrafts[tabB]).toBe('only on B')
    expect(await queue.queueSave(view(compareB.id)!, 'only on B')).toBe('written')
    expect(disk.files.get(path)).toBe('only on B')
    expect(state().editorDrafts[tabA]).toBe('only on A')
  })

  it('keeps a lost source draft apart from a byte-identical replacement, even for a queued ordinary save', async () => {
    const editId = ordinary()
    const compared = await comparison()
    expect(recordOf(editId)).toBe(recordOf(compared.id))
    edit(editId, 'old draft')
    const watcher = buildEditorExternalWatchEventHandler(() => ({
      worktreeId: 'wt-1',
      worktreePath: '/repo',
      connectionId: undefined,
      runtimeEnvironmentId: null
    }))
    let release = (): void => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const lock = withEditorFileWriteLock(
      editorPhysicalFileKey(state(), view(editId)!, path),
      () => gate
    )
    try {
      const queued = queue.queueSave(view(editId)!, 'old draft')
      disk.files.delete(path)
      watcher.handleFsChanged({
        worktreePath: '/repo',
        events: [{ kind: 'delete', absolutePath: path }]
      })
      disk.files.set(path, base)
      watcher.handleFsChanged({
        worktreePath: '/repo',
        events: [{ kind: 'create', absolutePath: path }]
      })
      expect(view(compared.id)?.comparisonView?.sourceLost).toBe(true)
      expect(recordOf(compared.id)).toBe(recordOf(editId))
      expect(state().editorDrafts[editId]).toBe('old draft')
      const replacement = ordinary()
      expect(replacement).not.toBe(editId)
      expect(recordOf(replacement)).not.toBe(recordOf(editId))
      expect(state().editorDrafts[replacement]).toBeUndefined()
      expect(await queue.queueSave(view(editId)!, 'old draft', 'overwrite')).toBe('blocked-stale')
      // Even if the old ordinary tab ID is reused, the queued write has lost its file.
      useAppStore.setState({ openFiles: [], editorDrafts: {} })
      expect(ordinary()).toBe(editId)
      edit(editId, 'new draft')
      release()
      await lock
      expect(await queued).toBe('blocked-stale')
      expect(disk.files.get(path)).toBe(base)
      expect(await queue.queueSave(view(editId)!, 'new draft')).toBe('written')
      expect(disk.files.get(path)).toBe('new draft')
    } finally {
      release()
      watcher.dispose()
    }
  })

  it('allows comparison saving after proactive destination verification without consuming its watcher echo', async () => {
    const compared = await comparison()
    edit(compared.id, 'moved draft')
    disk.files.set(movedPath, base)
    Object.assign(window.api.fs, {
      readFile: async ({ filePath }: { filePath: string }) => ({
        content: disk.files.get(filePath),
        isBinary: false
      })
    })
    expect(
      state().rekeyOpenFilesForPathChange({
        moveOperationId: 'comparison-move',
        rekeys: [
          {
            oldFileId: compared.id,
            newFileId: compared.id,
            oldFilePath: path,
            newFilePath: movedPath,
            newRelativePath: 'moved.ts'
          }
        ]
      })
    ).toEqual({ ok: true })
    await main.settle()
    expect(await queue.queueSave(view(compared.id)!, 'moved draft')).toBe('blocked-stale')
    verifyLatchedEditorMoveDestinations('/repo', undefined, [compared.id])
    await vi.waitFor(() =>
      expect(view(compared.id)?.pendingSelfMoveEcho).toEqual({
        operationId: 'comparison-move',
        targetPath: movedPath,
        verified: true
      })
    )
    expect(await queue.queueSave(view(compared.id)!, 'moved draft')).toBe('written')
    expect(disk.files.get(movedPath)).toBe('moved draft')
    expect(disk.files.get(path)).toBe(base)
  })
})
