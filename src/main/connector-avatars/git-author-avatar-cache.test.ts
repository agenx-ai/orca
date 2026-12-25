import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectorAvatarSrc, gitAuthorAvatarSrc } from '../../shared/connector-avatar-scheme'
import { handleConnectorAvatarRequest } from './connector-avatar-protocol'
import { GitAuthorAvatarCache } from './git-author-avatar-cache'

vi.mock('electron', () => ({ protocol: { handle: vi.fn() } }))

const NOW = Date.parse('2026-01-01T12:00:00Z')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const png = (): Response => new Response(PNG, { headers: { 'content-type': 'image/png' } })
const redirect = (location: string): Response =>
  new Response(null, { status: 302, headers: { location } })
let directory: string
afterEach(() => rmSync(directory, { recursive: true, force: true }))

describe('Git author avatars', () => {
  function authorCache(fetch: (url: string) => Promise<Response>, isEnabled = () => true) {
    directory = mkdtempSync(join(tmpdir(), 'orca-git-author-avatars-'))
    const onUnavailable = vi.fn()
    return {
      deps: { directory: () => directory, fetch, now: () => NOW, isEnabled, onUnavailable },
      onUnavailable
    }
  }

  it('uses normalized Gravatar and GitHub noreply URLs at twice the requested size and reopens cached files', async () => {
    const fetch = vi.fn(async (_url: string) => png())
    const { deps } = authorCache(fetch)
    const authors = new GitAuthorAvatarCache(deps)
    async function request(email: string, size: 16 | 32, avatars = authors): Promise<number> {
      const response = await handleConnectorAvatarRequest(
        new Request(gitAuthorAvatarSrc(email, size)),
        { read: vi.fn() },
        avatars
      )
      return response.status
    }
    expect(await request(' Test@Example.COM ', 16)).toBe(200)
    expect(await request('test@example.com', 32)).toBe(200)
    expect(await request('123+alice@users.noreply.github.com', 16)).toBe(200)
    expect(await request('alice@users.noreply.github.com', 32)).toBe(200)
    expect(await request('helper[bot]@users.noreply.github.com', 16)).toBe(200)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://www.gravatar.com/avatar/55502f40dc8b7c769880b10874abc9d0?s=32&d=robohash',
      'https://www.gravatar.com/avatar/55502f40dc8b7c769880b10874abc9d0?s=64&d=robohash',
      'https://avatars.githubusercontent.com/u/123?size=32',
      'https://avatars.githubusercontent.com/alice?size=64',
      'https://www.gravatar.com/avatar/fcac179360ea46d2bfbffaf03325070b?s=32&d=robohash'
    ])
    const offline = vi.fn(async () => {
      throw new Error('net::ERR_NAME_NOT_RESOLVED')
    })
    expect(
      await request('test@example.com', 16, new GitAuthorAvatarCache({ ...deps, fetch: offline }))
    ).toBe(200)
    expect(offline).not.toHaveBeenCalled()
  })

  it('disables author requests after five consecutive network errors, but not HTTP errors', async () => {
    let respond = false
    const fetch = vi.fn(async () => {
      if (respond) {
        return new Response(null, { status: 503 })
      }
      throw new Error('net::ERR_NAME_NOT_RESOLVED')
    })
    const { deps, onUnavailable } = authorCache(fetch)
    const authors = new GitAuthorAvatarCache(deps)
    const read = (email: string) => authors.read(email, 16)
    for (let i = 0; i < 4; i++) {
      expect(await read('alice@example.com')).toBeNull()
    }
    respond = true
    expect(await read('alice@example.com')).toBeNull()
    respond = false
    for (let i = 0; i < 4; i++) {
      expect(await read('alice@example.com')).toBeNull()
    }
    expect(onUnavailable).not.toHaveBeenCalled()
    expect(await read('alice@example.com')).toBeNull()
    expect(onUnavailable).toHaveBeenCalledTimes(1)
    fetch.mockClear()
    expect(await read('another@example.com')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    expect(onUnavailable).toHaveBeenCalledTimes(1)
  })

  it('does not serve a cached Git avatar or follow a pending redirect after disabling avatars', async () => {
    let enabled = true
    const fetch = vi.fn(async (url: string) => {
      if (url.includes('/u/42')) {
        enabled = false
        return redirect('https://avatars.githubusercontent.com/u/43?size=32')
      }
      return png()
    })
    const { deps, onUnavailable } = authorCache(fetch, () => enabled)
    const avatars = new GitAuthorAvatarCache(deps)
    const connector = { read: vi.fn() }
    const cached = new Request(gitAuthorAvatarSrc('cached@example.com', 16))
    expect((await handleConnectorAvatarRequest(cached, connector, avatars)).status).toBe(200)
    const pending = new Request(gitAuthorAvatarSrc('42+user@users.noreply.github.com', 16))
    expect((await handleConnectorAvatarRequest(pending, connector, avatars)).status).toBe(404)
    expect((await handleConnectorAvatarRequest(cached, connector, avatars)).status).toBe(404)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(onUnavailable).not.toHaveBeenCalled()
  })

  it('limits Gravatar to the Git author channel and does not follow a Gravatar proxy redirect', async () => {
    const hashPath = '/avatar/55502f40dc8b7c769880b10874abc9d0'
    const fetch = vi.fn(async (url: string) =>
      url.startsWith('https://www.gravatar.com/')
        ? redirect(`https://secure.gravatar.com${hashPath}`)
        : png()
    )
    const { deps } = authorCache(fetch)
    const avatars = new GitAuthorAvatarCache(deps)
    const connector = { read: vi.fn() }
    const other = new Request(connectorAvatarSrc(`https://www.gravatar.com${hashPath}`))
    expect((await handleConnectorAvatarRequest(other, connector, avatars)).status).toBe(404)
    expect(connector.read).not.toHaveBeenCalled()
    expect(await avatars.read('test@example.com', 16)).toMatchObject({ mimeType: 'image/png' })
    expect(fetch).toHaveBeenLastCalledWith(
      `https://secure.gravatar.com${hashPath}`,
      expect.anything()
    )

    const bounce = vi.fn(async () => redirect('https://i1.wp.com/images/remote.png'))
    expect(
      await new GitAuthorAvatarCache({ ...deps, fetch: bounce }).read('miss@example.com', 16)
    ).toBeNull()
    expect(bounce).toHaveBeenCalledTimes(1)
  })

  it('counts TLS, SOCKS, proxy and HTTP 407 errors and stops other requests before their next hop', async () => {
    const firstHopStarted = Promise.withResolvers<void>()
    const firstHop = Promise.withResolvers<Response>()
    const errors = [
      'ERR_CERT_AUTHORITY_INVALID',
      'ERR_SSL_PROTOCOL_ERROR',
      'ERR_SOCKS_CONNECTION_FAILED',
      'ERR_PROXY_CONNECTION_FAILED'
    ]
    let attempt = 0
    const fetch = vi.fn(async (url: string) => {
      if (url.includes('/u/42')) {
        firstHopStarted.resolve()
        return firstHop.promise
      }
      const error = errors[attempt++]
      if (error) {
        throw new Error(`net::${error}`)
      }
      return new Response(null, { status: 407 })
    })
    const { deps, onUnavailable } = authorCache(fetch)
    const authors = new GitAuthorAvatarCache(deps)
    const pending = authors.read('42+user@users.noreply.github.com', 16)
    await firstHopStarted.promise
    for (let i = 0; i < 4; i++) {
      expect(await authors.read('failure@example.com', 16)).toBeNull()
    }
    expect(onUnavailable).not.toHaveBeenCalled()
    expect(await authors.read('failure@example.com', 16)).toBeNull()
    expect(onUnavailable).toHaveBeenCalledTimes(1)
    firstHop.resolve(redirect('https://avatars.githubusercontent.com/u/43?size=32'))
    expect(await pending).toBeNull()
    expect(fetch).toHaveBeenCalledTimes(6)
  })

  it('removes oldest disk entries when a session opens or writes beyond the cache limit', async () => {
    const { deps } = authorCache(async () => png())
    const names = Array.from({ length: 513 }, (_, i) => i.toString(16).padStart(64, '0'))
    for (const [i, name] of names.entries()) {
      const path = join(directory, name)
      const modified = new Date(NOW - Math.max(0, 2 - i) * 600_000)
      writeFileSync(path, PNG)
      utimesSync(path, modified, modified)
    }
    const avatars = new GitAuthorAvatarCache(deps)
    expect(await avatars.read('new@example.com', 16)).toMatchObject({ mimeType: 'image/png' })
    expect(existsSync(join(directory, names[0]))).toBe(false)
    expect(existsSync(join(directory, names[1]))).toBe(false)
    expect(readdirSync(directory)).toHaveLength(512)
  })
})
