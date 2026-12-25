import { afterEach, expect, it, vi } from 'vitest'
import {
  prepareAndInvokeAppRestart,
  prepareAndInvokeUpdaterInstall
} from '../../../../../preload/renderer/restart/renderer-restart-wiring'
import { createUpdaterQuitAbortRelay } from '../../../../../shared/app-lifecycle/shutdown/renderer-restart-preparation'
import { ORCA_UPDATER_QUIT_AND_INSTALL_ABORTED_EVENT } from '../../../../../shared/updater/updater-renderer-events'
import { requestLazyChunkRecoveryReload } from '@/app-shell/startup/lazy-chunk-recovery-reload'
import { __clearSelfWriteRegistryForTests } from '../external-changes/editor-self-write-registry'
import { attachEditorAutosaveController } from './editor-autosave-controller'
import {
  createEditorStore,
  createFakeEditorDisk,
  stubEditorWindowWithDisk,
  withLoadedBaselines
} from './editor-autosave-controller-test-fixture'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  __clearSelfWriteRegistryForTests()
})

it('autosaves an unstaged diff after it blocks a recovery reload', async () => {
  vi.useFakeTimers()
  const disk = stubEditorWindowWithDisk(createFakeEditorDisk({ '/repo/file.ts': 'before' }))
  const store = createEditorStore()
  store.setState({ workspaceSessionReady: true, hydrationSucceeded: true })
  store.getState().openDiff('wt-1', '/repo/file.ts', 'file.ts', 'typescript', false)
  const file = store.getState().openFiles[0]
  const detach = attachEditorAutosaveController(withLoadedBaselines(store, disk))
  try {
    store.getState().setEditorDraft(file.id, 'edited')
    store.getState().markFileDirty(file.id, true)

    expect(await requestLazyChunkRecoveryReload(window)).toBe('checkpoint-refused')
    await vi.runAllTimersAsync()
    expect(disk.files.get('/repo/file.ts')).toBe('edited')
    expect(store.getState().openFiles[0].isDirty).toBe(false)
  } finally {
    detach()
  }
})

it.each([
  {
    name: 'restart',
    abandon: () =>
      prepareAndInvokeAppRestart(
        window,
        () => Promise.reject(new Error('restart refused')),
        async () => {}
      )
  },
  {
    name: 'update',
    abandon: () =>
      prepareAndInvokeUpdaterInstall(
        window,
        createUpdaterQuitAbortRelay(window, ORCA_UPDATER_QUIT_AND_INSTALL_ABORTED_EVENT),
        async () => ({ accepted: false, reason: 'busy' }),
        async () => {}
      )
  }
])('autosaves a draft after a prepared $name is abandoned', async ({ abandon }) => {
  vi.useFakeTimers()
  const disk = stubEditorWindowWithDisk(createFakeEditorDisk({ '/repo/file.ts': 'before' }))
  const store = createEditorStore()
  store.setState({ workspaceSessionReady: true, hydrationSucceeded: true })
  store.getState().openFile({
    filePath: '/repo/file.ts',
    relativePath: 'file.ts',
    worktreeId: 'wt-1',
    language: 'typescript',
    mode: 'edit'
  })
  const file = store.getState().openFiles[0]
  const detach = attachEditorAutosaveController(withLoadedBaselines(store, disk))
  try {
    store.getState().setEditorDraft(file.id, 'edited')
    store.getState().markFileDirty(file.id, true)

    await abandon().catch(() => {})
    expect(disk.files.get('/repo/file.ts')).toBe('before')
    await vi.runAllTimersAsync()
    expect(disk.files.get('/repo/file.ts')).toBe('edited')
    expect(store.getState().openFiles[0].isDirty).toBe(false)
  } finally {
    detach()
  }
})
