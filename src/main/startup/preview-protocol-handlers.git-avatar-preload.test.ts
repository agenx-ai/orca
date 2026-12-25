import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gitAvatarApi } from '../../preload/api/source-control/git-avatar-bridge'
import { installPreviewProtocolHandlers } from './preview-protocol-handlers'

const ipcHandlers = vi.hoisted(
  () => new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
)
const state = vi.hoisted(() => ({
  userDataDir: '',
  fetch: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcHandlers.set(channel, listener)
    }
  },
  ipcRenderer: {
    invoke: async (channel: string, ...args: unknown[]) => {
      const listener = ipcHandlers.get(channel)
      if (!listener) {
        throw new Error(`No IPC handler registered for ${channel}`)
      }
      return await listener({}, ...args)
    }
  },
  protocol: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] }
}))

vi.mock('../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({
    getPath: () => state.userDataDir
  })
}))

vi.mock('../host/electron-manual-redirect-fetch', () => ({
  fetchWithElectronManualRedirects: (...args: unknown[]) => state.fetch(...args)
}))

vi.mock('../browser/document-preview/doc-preview-protocol', () => ({
  installDocPreviewProtocolHandler: vi.fn()
}))

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6, 5])
let sandbox: string

beforeEach(async () => {
  ipcHandlers.clear()
  state.fetch.mockReset()
  sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-git-avatar-preload-')))
  state.userDataDir = join(sandbox, 'profile')
  const cacheDirectory = join(state.userDataDir, 'git-author-avatars')
  await mkdir(cacheDirectory, { recursive: true })
  const email = 'user@example.test'
  const hash = createHash('md5').update(email).digest('hex')
  const key = createHash('sha256').update(`${hash}:32`).digest('hex')
  await writeFile(join(cacheDirectory, key), PNG)
})

afterEach(async () => {
  await rm(sandbox, { recursive: true, force: true, maxRetries: 3 })
})

describe('preload to IPC Git author avatar data URI', () => {
  it('round-trips the email through preload and IPC to return the cached URI, and returns null when disabled or invalid', async () => {
    let enabled = true
    installPreviewProtocolHandlers(undefined, () => enabled)
    const expectedUri = `data:image/png;base64,${PNG.toString('base64')}`

    await expect(gitAvatarApi.authorAvatarDataUri(' User@Example.TEST ')).resolves.toBe(expectedUri)
    expect(state.fetch).not.toHaveBeenCalled()

    enabled = false
    await expect(gitAvatarApi.authorAvatarDataUri('user@example.test')).resolves.toBeNull()
    expect(state.fetch).not.toHaveBeenCalled()

    enabled = true
    for (const invalid of [null, 42, '', '   ', {}]) {
      const result: unknown = await Reflect.apply(gitAvatarApi.authorAvatarDataUri, gitAvatarApi, [
        invalid
      ])
      expect(result).toBeNull()
    }
    expect(state.fetch).not.toHaveBeenCalled()
  })
})
