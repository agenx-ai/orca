import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GIT_AVATAR_NETWORK_UNAVAILABLE,
  gitAuthorAvatarSrc
} from '../../shared/connector-avatar-scheme'

const mocks = vi.hoisted(() => ({
  send: vi.fn(),
  isDestroyed: vi.fn(),
  getAllWindows: vi.fn(),
  fetchWithElectronManualRedirects: vi.fn(),
  userDataDir: ''
}))

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: mocks.getAllWindows }
}))

vi.mock('../../shared/app-lifecycle/app-environment', () => ({
  getAppEnvironment: () => ({
    getPath: () => mocks.userDataDir
  })
}))

vi.mock('../host/electron-manual-redirect-fetch', () => ({
  fetchWithElectronManualRedirects: (...args: unknown[]) =>
    mocks.fetchWithElectronManualRedirects(...args)
}))

let directory: string

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'orca-connector-avatar-protocol-'))
  mocks.userDataDir = directory
  mocks.send.mockReset()
  mocks.isDestroyed.mockReset().mockReturnValue(false)
  mocks.getAllWindows.mockReset().mockReturnValue([
    {
      webContents: {
        send: mocks.send,
        isDestroyed: mocks.isDestroyed
      }
    }
  ])
  mocks.fetchWithElectronManualRedirects
    .mockReset()
    .mockImplementation(() => Promise.reject(new Error('net::ERR_NAME_NOT_RESOLVED')))
  vi.resetModules()
})

afterEach(() => {
  vi.resetModules()
  rmSync(directory, { recursive: true, force: true })
})

describe('connector avatar protocol git-author network notice', () => {
  it('broadcasts git avatar network unavailable after five consecutive fetch failures', async () => {
    const protocol = await import('./connector-avatar-protocol')
    expect(protocol.isGitAuthorAvatarNetworkUnavailable()).toBe(false)

    const requestAvatar = (): Promise<Response> =>
      protocol.handleConnectorOrGitAuthorAvatarRequest(
        new Request(gitAuthorAvatarSrc('ada@example.com', 16)),
        () => true
      )

    for (let attempt = 1; attempt < 5; attempt += 1) {
      const response = await requestAvatar()
      expect(response.status).toBe(404)
      expect(mocks.send).not.toHaveBeenCalled()
      expect(protocol.isGitAuthorAvatarNetworkUnavailable()).toBe(false)
    }

    const fifth = await requestAvatar()
    expect(fifth.status).toBe(404)
    expect(mocks.getAllWindows).toHaveBeenCalled()
    expect(mocks.isDestroyed).toHaveBeenCalled()
    expect(mocks.send).toHaveBeenCalledTimes(1)
    expect(mocks.send).toHaveBeenCalledWith(GIT_AVATAR_NETWORK_UNAVAILABLE)
    expect(protocol.isGitAuthorAvatarNetworkUnavailable()).toBe(true)
  })
})
