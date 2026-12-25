import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const toasts = vi.hoisted(() => ({ error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))

vi.mock('@/i18n/i18n', () => ({
  translate: (_key: string, fallback: string) => fallback
}))

vi.mock('./windows-path-access', () => ({
  getWindowsPathAccess: () => null
}))

import { revealInFileManager } from './reveal-in-file-manager'

const openInFileManager = vi.fn()

beforeEach(() => {
  openInFileManager.mockReset()
  openInFileManager.mockResolvedValue({ ok: true })
  toasts.error.mockReset()
  vi.stubGlobal('window', { api: { shell: { openInFileManager } } })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('revealInFileManager', () => {
  it('reveals a local worktree directory through this host file manager', async () => {
    await revealInFileManager('/workspace/folder/wt-linked', 'local')

    expect(openInFileManager).toHaveBeenCalledWith('/workspace/folder/wt-linked', 'local')
    expect(toasts.error).not.toHaveBeenCalled()
  })

  it('explains that a remote worktree path cannot be revealed on this computer', async () => {
    await revealInFileManager('/srv/worktrees/wt', 'runtime:env-remote')

    expect(toasts.error).toHaveBeenCalledWith(
      'Opening remote paths in the local OS is not available.'
    )
    expect(openInFileManager).not.toHaveBeenCalled()
  })

  it('shows the same blocked hint when the main process refuses a remote reveal route', async () => {
    openInFileManager.mockResolvedValue({ ok: false, reason: 'remote-runtime-unsupported' })

    await revealInFileManager('/workspace/folder/wt', 'local')

    expect(toasts.error).toHaveBeenCalledWith(
      'Opening remote paths in the local OS is not available.'
    )
  })
})
