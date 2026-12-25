import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getGenericUpdateFeedOptions } from './updater-generic-feed-options'
import {
  isGitHubReleaseTransitionFailure,
  isMissingUpdateManifestFailure
} from './releases/updater-fallback'

const { netRequestMock } = vi.hoisted(() => ({
  netRequestMock: vi.fn()
}))

vi.mock('electron', () => ({ net: { fetch: vi.fn(), request: netRequestMock } }))

const FEED_URL = 'https://github.com/agenx-ai/orca/releases/download/v1.4.306'

describe('Windows bridge updater feed and readiness', () => {
  beforeEach(() => {
    netRequestMock.mockReset()
  })

  it('selects stable and stable-arm64 generic channels on Windows main-repo feeds and leaves dev, macOS, and Linux unchanged', () => {
    expect(getGenericUpdateFeedOptions(FEED_URL, { platform: 'win32', arch: 'x64' })).toEqual({
      provider: 'generic',
      url: FEED_URL,
      useMultipleRangeRequest: false,
      channel: 'stable'
    })
    expect(
      getGenericUpdateFeedOptions(FEED_URL, {
        platform: 'win32',
        arch: 'x64',
        releaseChannel: 'rc'
      })
    ).toEqual({
      provider: 'generic',
      url: FEED_URL,
      useMultipleRangeRequest: false,
      channel: 'stable'
    })
    expect(getGenericUpdateFeedOptions(FEED_URL, { platform: 'win32', arch: 'arm64' })).toEqual({
      provider: 'generic',
      url: FEED_URL,
      useMultipleRangeRequest: false,
      channel: 'stable-arm64'
    })
    expect(
      getGenericUpdateFeedOptions(FEED_URL, {
        platform: 'win32',
        arch: 'x64',
        releaseChannel: 'hourly'
      })
    ).toEqual({
      provider: 'generic',
      url: FEED_URL,
      useMultipleRangeRequest: false
    })
    expect(
      getGenericUpdateFeedOptions(FEED_URL, {
        platform: 'win32',
        arch: 'x64',
        releaseChannel: 'adhoc'
      })
    ).toEqual({
      provider: 'generic',
      url: FEED_URL,
      useMultipleRangeRequest: false
    })
    expect(
      getGenericUpdateFeedOptions(FEED_URL, {
        platform: 'win32',
        arch: 'x64',
        releaseChannel: 'stable',
        useLegacyWindowsChannel: true
      })
    ).toEqual({
      provider: 'generic',
      url: FEED_URL,
      useMultipleRangeRequest: false
    })
    expect(
      getGenericUpdateFeedOptions(FEED_URL, {
        platform: 'win32',
        arch: 'arm64',
        releaseChannel: 'stable',
        useLegacyWindowsChannel: true
      })
    ).toEqual({
      provider: 'generic',
      url: FEED_URL,
      useMultipleRangeRequest: false,
      channel: 'latest-arm64'
    })
    expect(getGenericUpdateFeedOptions(FEED_URL, { platform: 'darwin', arch: 'arm64' })).toEqual({
      provider: 'generic',
      url: FEED_URL,
      useMultipleRangeRequest: false
    })
    expect(getGenericUpdateFeedOptions(FEED_URL, { platform: 'linux', arch: 'x64' })).toEqual({
      provider: 'generic',
      url: FEED_URL,
      useMultipleRangeRequest: false
    })
  })

  it('reads the same release version through latest.yml for old Windows clients and stable.yml for new ones', async () => {
    const require = createRequire(import.meta.url)
    const { GenericProvider } = require('electron-updater/out/providers/GenericProvider')
    const version = '1.4.310-folder.1'
    const sha512 = 'c2hhNTEyLXRlc3Q='
    const manifest = [
      `version: ${version}`,
      'files:',
      '  - url: orca-windows-setup.exe',
      `    sha512: ${sha512}`,
      '    size: 42',
      'path: orca-windows-setup.exe',
      `sha512: ${sha512}`,
      ''
    ].join('\n')
    const feedUrl = `https://github.com/agenx-ai/orca/releases/download/v${version}`
    const readWith = async (configuration: { channel?: string }) => {
      const requested: string[] = []
      const executor = {
        request: async (options: {
          protocol: string
          hostname: string
          port?: string
          path: string
        }) => {
          requested.push(
            `${options.protocol}//${options.hostname}${options.port ? `:${options.port}` : ''}${options.path}`
          )
          return manifest
        }
      }
      const provider = new GenericProvider(
        { provider: 'generic', url: feedUrl, useMultipleRangeRequest: false, ...configuration },
        { channel: undefined, isAddNoCacheQuery: false },
        { isUseMultipleRangeRequest: false, platform: 'win32', executor }
      )
      const info = await provider.getLatestVersion()
      const files = provider.resolveFiles(info)
      return {
        requested,
        version: info.version,
        urls: files.map((file: { url: URL }) => file.url.href)
      }
    }

    const oldClient = await readWith({})
    const newFeed = getGenericUpdateFeedOptions(feedUrl, { platform: 'win32', arch: 'x64' })
    const newClient = await readWith({ channel: newFeed.channel })

    expect(oldClient.requested).toEqual([`${feedUrl}/latest.yml`])
    expect(newClient.requested).toEqual([`${feedUrl}/stable.yml`])
    expect(oldClient.version).toBe(version)
    expect(newClient.version).toBe(version)
    expect(oldClient.urls).toEqual([`${feedUrl}/orca-windows-setup.exe`])
    expect(newClient.urls).toEqual(oldClient.urls)
  })

  it('classifies missing stable*.yml errors identically to latest*.yml errors', () => {
    for (const manifest of ['stable.yml', 'stable-arm64.yml', 'latest.yml', 'latest-arm64.yml']) {
      expect(isGitHubReleaseTransitionFailure(`http error 404 for ${manifest}`)).toBe(true)
      expect(isMissingUpdateManifestFailure(`HttpError: 404 Not Found ${manifest}`)).toBe(true)
    }
  })

  it('probes stable.yml and stable-arm64.yml for remote Windows hosts', async () => {
    const probedUrls: string[] = []
    netRequestMock.mockImplementation(({ url }: { url: string }) => {
      probedUrls.push(url)
      const request = Object.assign(new EventEmitter(), {
        abort: () => {},
        end: () => {
          queueMicrotask(() => {
            if (url.endsWith('/stable.yml') || url.endsWith('/stable-arm64.yml')) {
              request.emit('redirect', 302, 'GET', 'https://objects.githubusercontent.com/asset')
            } else {
              request.emit('response', { statusCode: 404 })
            }
          })
        }
      })
      return request
    })

    const { probeRemoteServerTagReadiness } = await import('./releases/updater-release-readiness')
    await expect(
      probeRemoteServerTagReadiness('v1.4.306', { hostPlatform: 'win32' })
    ).resolves.toEqual({ readiness: 'ready', daemonProtocolVersion: null })
    expect(probedUrls.sort()).toEqual([
      'https://github.com/agenx-ai/orca/releases/download/v1.4.306/stable-arm64.yml',
      'https://github.com/agenx-ai/orca/releases/download/v1.4.306/stable.yml'
    ])
  })
})
