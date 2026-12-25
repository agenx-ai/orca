import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { requests, proxySession, fetchMock, netRequestMock } = vi.hoisted(() => {
  const requests: { url: string; request: EventEmitter }[] = []
  const proxySession = { resolveProxy: async () => 'DIRECT', setProxy: async () => {} }
  const fetchMock = vi.fn()
  const netRequestMock = vi.fn((options: { url: string }) => {
    const request = Object.assign(new EventEmitter(), { abort: () => {}, end: () => {} })
    requests.push({ url: options.url, request })
    return request
  })
  return { requests, proxySession, fetchMock, netRequestMock }
})
vi.mock('electron', () => ({
  net: { request: netRequestMock }
}))
vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({ proxySession: () => proxySession, fetch: fetchMock })
}))

import { setElectronProxyCredentialsForSession } from '../../network/electron-proxy-credentials'
import {
  getPlatformManifestName,
  getPlatformManifestStatus,
  requestReleaseHead
} from './updater-release-readiness'

const MANIFEST_URL = `https://github.com/agenx-ai/orca/releases/download/v1.4.300/${getPlatformManifestName()}`

describe('updater release HEAD probe proxy login', () => {
  beforeEach(() => {
    requests.length = 0
    fetchMock.mockReset()
    setElectronProxyCredentialsForSession(proxySession, {
      host: 'proxy.example',
      port: 8080,
      username: 'alice',
      password: 'secret'
    })
  })
  afterEach(() => {
    setElectronProxyCredentialsForSession(proxySession, null)
  })

  it('answers a proxy auth challenge on the asset HEAD probe', async () => {
    const probe = requestReleaseHead(MANIFEST_URL, 'manual')
    const head = requests.at(-1)
    expect(head?.url).toBe(MANIFEST_URL)

    const answers: { username?: string; password?: string }[] = []
    const challenge = (): void => {
      head?.request.emit(
        'login',
        { isProxy: true, scheme: 'basic', host: 'proxy.example', port: 8080, realm: 'corp' },
        (username?: string, password?: string) => {
          answers.push({ username, password })
        }
      )
    }
    challenge()
    challenge()
    head?.request.emit('response', { statusCode: 404 })
    await expect(probe).resolves.toEqual({ statusCode: 404 })

    expect(answers).toEqual([
      { username: 'alice', password: 'secret' },
      { username: undefined, password: undefined }
    ])
  })
})

describe('getPlatformManifestStatus', () => {
  beforeEach(() => {
    requests.length = 0
    fetchMock.mockReset()
  })

  it('classifies a real manifest whose installer asset returns 404 as not-ready', async () => {
    const tag = 'v1.4.310'
    fetchMock.mockResolvedValue(
      new Response(
        [
          'version: 1.4.310',
          'files:',
          '  - url: orca-windows-setup.exe',
          '    sha512: abc',
          '    size: 10',
          'path: orca-windows-setup.exe',
          'sha512: abc',
          ''
        ].join('\n'),
        { status: 200 }
      )
    )
    const urls: string[] = []
    netRequestMock.mockImplementationOnce((options: { url: string }) => {
      const request = Object.assign(new EventEmitter(), { abort: () => {}, end: () => {} })
      urls.push(options.url)
      queueMicrotask(() => request.emit('response', { statusCode: 404 }))
      return request
    })
    await expect(getPlatformManifestStatus(tag)).resolves.toEqual({
      readiness: 'not-ready',
      daemonProtocolVersion: null
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.at(0)).toBe(
      `https://github.com/agenx-ai/orca/releases/download/v1.4.310/${getPlatformManifestName()}`
    )
    expect(urls).toEqual([
      'https://github.com/agenx-ai/orca/releases/download/v1.4.310/orca-windows-setup.exe'
    ])
  })
})
