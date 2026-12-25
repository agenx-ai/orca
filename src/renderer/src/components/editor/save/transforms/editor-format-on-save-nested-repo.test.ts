import { beforeEach, describe, expect, it, vi } from 'vitest'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { createEditorStore } from '../../autosave/editor-autosave-controller-test-fixture'
import { createFolderNestedGitSelector } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { editorFormatOnSave } from './editor-format-on-save'

vi.mock('@/lib/workspace/ownership/connection-context', () => ({
  getConnectionIdForFile: () => undefined
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: vi.fn()
}))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))

describe('format on save for a nested repo file', () => {
  let store: ReturnType<typeof createEditorStore>
  const worktreeId = createFolderNestedGitSelector('folder:f1', 'libs/core')

  beforeEach(() => {
    vi.clearAllMocks()
    store = createEditorStore()
    store.setState({
      settings: { ...store.getState().settings!, editorFormatOnSave: true },
      openFiles: [
        {
          id: 'a',
          filePath: '/work/folder/libs/core/src/a.ts',
          relativePath: 'src/a.ts',
          worktreeId,
          language: 'typescript',
          mode: 'edit',
          isDirty: false
        }
      ]
    })
    vi.mocked(callRuntimeRpc).mockResolvedValue({ kind: 'skipped' })
  })

  const hosts: RuntimeClientTarget[] = [
    { kind: 'local' },
    { kind: 'environment', environmentId: 'env-1' }
  ]
  it.each(hosts)('formats through its folder workspace on a $kind host', async (target) => {
    await editorFormatOnSave(
      store,
      store.getState().openFiles[0],
      { target, worktreeId, worktreePath: '/work/folder/libs/core' },
      'user',
      'const x=1',
      () => {}
    )
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      target,
      'files.formatText',
      expect.objectContaining({ worktree: 'id:folder:f1', relativePath: 'libs/core/src/a.ts' }),
      expect.any(Object)
    )
  })
})
