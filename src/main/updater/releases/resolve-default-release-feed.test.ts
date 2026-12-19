import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as UpdaterReleaseReadiness from './updater-release-readiness'

const { fetchReleaseFeedTagsMock, getPlatformManifestStatusMock, requestReleaseHeadMock } =
  vi.hoisted(() => ({
    fetchReleaseFeedTagsMock: vi.fn(),
    getPlatformManifestStatusMock: vi.fn(),
    requestReleaseHeadMock: vi.fn()
  }))

vi.mock('./updater-release-feed-fetch', () => ({
  fetchReleaseFeedTags: fetchReleaseFeedTagsMock
}))
vi.mock('./updater-release-readiness', async (importOriginal) => {
  const actual = await importOriginal<typeof UpdaterReleaseReadiness>()
  return {
    ...actual,
    getPlatformManifestStatus: getPlatformManifestStatusMock,
    requestReleaseHead: requestReleaseHeadMock
  }
})

import { resolveDefaultReleaseFeed } from './resolve-default-release-feed'

const RELEASES = 'https://github.com/agenx-ai/orca/releases'
const CURRENT_VERSION = '1.4.313-folder.1'

function feedTag(version: string) {
  return {
    tag: `v${version}`,
    version,
    releasedAt: Date.parse('2026-12-18T00:00:00Z')
  }
}

function stubLatestRelease(version: string): void {
  requestReleaseHeadMock.mockResolvedValue({
    statusCode: 302,
    redirectUrl: `${RELEASES}/tag/v${version}`
  })
}

const baseParams = {
  currentVersion: CURRENT_VERSION,
  team: undefined,
  includePrerelease: false,
  memberChannel: null,
  ignoreDelay: false,
  getUpdateDelayDays: null
} as const

beforeEach(() => {
  fetchReleaseFeedTagsMock.mockReset()
  getPlatformManifestStatusMock.mockReset()
  requestReleaseHeadMock.mockReset()
  getPlatformManifestStatusMock.mockResolvedValue({
    readiness: 'ready',
    daemonProtocolVersion: null
  })
})

describe('resolveDefaultReleaseFeed fork folder releases', () => {
  it('returns the stable feed when the installed folder release is already latest', async () => {
    fetchReleaseFeedTagsMock.mockResolvedValue([feedTag(CURRENT_VERSION)])
    stubLatestRelease(CURRENT_VERSION)

    await expect(resolveDefaultReleaseFeed(baseParams)).resolves.toMatchObject({
      kind: 'ready',
      url: `${RELEASES}/download/v${CURRENT_VERSION}`,
      tags: [`v${CURRENT_VERSION}`],
      includePrerelease: false,
      source: 'stable-fallback'
    })
    expect(requestReleaseHeadMock).toHaveBeenCalledWith(`${RELEASES}/latest`, 'manual')
  })

  it('offers a newer folder release under a stable team policy', async () => {
    const newerVersion = '1.4.313-folder.2'
    fetchReleaseFeedTagsMock.mockResolvedValue([feedTag(newerVersion), feedTag(CURRENT_VERSION)])
    stubLatestRelease(newerVersion)

    await expect(
      resolveDefaultReleaseFeed({
        ...baseParams,
        team: { orgIds: ['org'], updateChannel: 'stable' }
      })
    ).resolves.toMatchObject({
      kind: 'ready',
      url: `${RELEASES}/download/v${newerVersion}`,
      tags: [`v${newerVersion}`],
      includePrerelease: false,
      source: 'newer'
    })
    expect(getPlatformManifestStatusMock).toHaveBeenCalledWith(`v${newerVersion}`, undefined)
  })
})
