// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import {
  captureEditorFileOperationProvenance,
  getOwnerChangedMessage
} from '@/lib/editor/file-operations/editor-file-operation-provenance'
import { getDiskBaselineSignature } from '../../../../../shared/file-write/disk-baseline-signature'
import type { FileComparisonSide, OpenFile } from '@/store/slices/editor/types/open-file'
import {
  createFakeEditorDisk,
  stubEditorWindowWithDisk,
  type FakeEditorDisk
} from '../autosave/editor-autosave-controller-test-fixture'
import { createEditorSaveQueue } from '../save/queue/editor-save-queue'
import { drawTabsFromMain } from '@/store/slices/tabs/tabs-drawn-from-main.test-fixture'

const readContent = vi.hoisted(() => vi.fn())

vi.mock('@/runtime/files/reads/runtime-file-read-client', () => ({
  readRuntimeFileContent: readContent
}))
vi.mock('@/lib/workspace/ownership/connection-context', () => ({
  getConnectionIdForFile: () => undefined
}))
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

import { readComparisonSide } from './read-file-comparison-side'

const targetId = 'comparison-target'
const hostId = `ssh:${targetId}` as const
const filePath = '/repo/a.ts'
const listTargets = vi.fn()

function sshTarget(generation: number, host: string) {
  return {
    id: targetId,
    label: 'Remote',
    host,
    port: 22,
    username: 'root',
    configHost: undefined,
    jumpHost: undefined,
    proxyCommand: undefined,
    generation
  }
}

function configureConnection(generation: number, host: string) {
  useAppStore.getState().setSshConnectionState(targetId, {
    targetId,
    status: 'connected',
    error: null,
    reconnectAttempt: 0,
    connectionGeneration: generation
  })
  listTargets.mockResolvedValue([sshTarget(generation, host)])
  return captureEditorFileOperationProvenance(useAppStore.getState(), 'wt-1', null, true, hostId)
}

let disk: FakeEditorDisk
let queue: ReturnType<typeof createEditorSaveQueue>
let main: Awaited<ReturnType<typeof drawTabsFromMain>>

beforeEach(async () => {
  readContent.mockReset()
  listTargets.mockReset()
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    worktreesByRepo: {
      'repo-1': [makeWorktree({ id: 'wt-1', repoId: 'repo-1', path: '/repo', hostId })]
    }
  })
  disk = stubEditorWindowWithDisk(createFakeEditorDisk({ [filePath]: 'base' }))
  Object.assign(window.api, { ssh: { listTargets } })
  queue = createEditorSaveQueue(useAppStore)
  main = await drawTabsFromMain(useAppStore)
})

afterEach(() => {
  queue.dispose()
  main.close()
  vi.unstubAllGlobals()
})

function makeComparisonFile(provenance: FileComparisonSide['operationProvenance']) {
  const state = useAppStore.getState()
  const left: FileComparisonSide = {
    filePath,
    relativePath: 'a.ts',
    worktreeId: 'wt-1',
    language: 'typescript',
    runtimeEnvironmentId: null,
    operationProvenance: provenance
  }
  const right: FileComparisonSide = {
    ...left,
    filePath: '/repo/b.ts',
    relativePath: 'b.ts'
  }
  const comparisonId = state.openFile({
    ...left,
    mode: 'diff',
    fileComparison: { left, right }
  })
  if (typeof comparisonId !== 'string') {
    throw new Error('Expected synchronous openFile id')
  }
  return { state, left, comparisonId }
}

function findLeftView(comparisonId: string): OpenFile {
  const found = useAppStore
    .getState()
    .openFiles.find(
      (file) =>
        file.comparisonView?.comparisonId === comparisonId && file.comparisonView.side === 'left'
    )
  if (!found) {
    throw new Error('Missing left comparison view')
  }
  return found
}

describe('comparison side SSH endpoint rebinding', () => {
  it('retries against the old endpoint protected side without reading the rebound host', async () => {
    const provenanceA = configureConnection(1, 'old.example')
    const { left, comparisonId } = makeComparisonFile(provenanceA)
    await main.settle()
    const view = findLeftView(comparisonId)
    readContent.mockResolvedValue({ content: 'remote text', isBinary: false })

    const first = await readComparisonSide(left, view, false)
    expect('loadError' in first.content ? first.content.loadError : undefined).toBeUndefined()
    expect(first.content.content).toBe('remote text')
    expect(readContent).toHaveBeenCalledTimes(1)

    configureConnection(2, 'new.example')
    readContent.mockResolvedValue({ content: 'new host text', isBinary: false })
    const retried = await readComparisonSide(left, view, true)

    expect(retried.content.content).toBe('')
    expect('loadError' in retried.content ? retried.content.loadError : undefined).toBe(
      getOwnerChangedMessage()
    )
    expect(readContent).toHaveBeenCalledTimes(1)
  })

  it('refuses to save the old side onto the rebound host', async () => {
    const provenanceA = configureConnection(1, 'old.example')
    const { state, comparisonId } = makeComparisonFile(provenanceA)
    await main.settle()
    const view = findLeftView(comparisonId)
    state.setLastKnownDiskSignature(view.id, getDiskBaselineSignature('base'))
    state.setEditorDraft(view.id, 'draft on old host')
    state.markFileDirty(view.id, true)

    configureConnection(2, 'new.example')
    await expect(queue.queueSave(view, 'draft on old host')).rejects.toThrow(
      getOwnerChangedMessage()
    )
    expect(disk.fs.writeFile).not.toHaveBeenCalled()
  })
})
