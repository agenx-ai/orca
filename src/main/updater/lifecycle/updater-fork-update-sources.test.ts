import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAIN_RELEASE_REPO,
  getReleaseRepoForChannel
} from '../../../shared/updater/release-channel'

const { autoUpdater, feedUrls, checkCalls } = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  const feedUrls: string[] = []
  const checkCalls: string[] = []
  const autoUpdater = Object.assign(new EventEmitter(), {
    setFeedURL: (options: { url: string }) => {
      feedUrls.push(options.url)
    },
    checkForUpdates: vi.fn(async () => {
      checkCalls.push(feedUrls.at(-1) ?? '')
      return undefined
    }),
    downloadUpdate: vi.fn(async () => []),
    quitAndInstall: vi.fn()
  })
  return { autoUpdater, feedUrls, checkCalls }
})

vi.mock('electron', () => ({
  app: Object.assign(new EventEmitter(), { isPackaged: true, getVersion: () => '1.0.0' }),
  autoUpdater: new EventEmitter(),
  powerMonitor: new EventEmitter()
}))
vi.mock('../electron-updater-loader', () => ({ loadElectronAutoUpdater: () => autoUpdater }))
vi.mock('./electron-updater-proxy-session')
vi.mock('../mac-install/macos-shipit-scheduling', () => ({ configureMacShipItScheduling: vi.fn() }))
vi.mock('../linux-package/linux-update-package-type', () => ({
  getLinuxPackageType: () => 'non-root',
  getLinuxRootPackageType: () => null,
  isExternallyManagedLinuxInstall: () => false
}))
vi.mock('../nudges/nudge-campaign', () => ({ fetchNudge: async () => null }))
vi.mock('../releases/updater-prerelease-feed', () => ({
  fetchNewerReleaseTagsWithReadiness: async () => ({ state: 'no-newer', tags: [] })
}))
vi.mock('../releases/updater-changelog', () => ({ fetchChangelog: async () => null }))
vi.mock('../updater-lifecycle-diagnostics', () => ({ recordUpdaterLifecycle: vi.fn() }))

import { UpdaterSetup } from './updater-setup'

const LATEST_FEED = `https://github.com/${MAIN_RELEASE_REPO}/releases/latest/download`

const LAST_UPDATE_CHECK_AT = 1_700_000_000_000

function createUpdater(): UpdaterSetup {
  const updater = new UpdaterSetup()
  updater.setupAutoUpdater(null, {
    getLastUpdateCheckAt: () => LAST_UPDATE_CHECK_AT,
    getAutomaticUpdateMode: () => 'off'
  })
  return updater
}

describe('updater fork update sources', () => {
  beforeEach(() => {
    autoUpdater.removeAllListeners()
    autoUpdater.checkForUpdates.mockClear()
    feedUrls.length = 0
    checkCalls.length = 0
  })

  it('initializes the updater against the fork releases/latest/download feed', () => {
    createUpdater()
    expect(feedUrls).toEqual([LATEST_FEED])
    expect(feedUrls[0]).not.toContain('stablyai/orca')
  })

  it.each([
    ['stable', 'v1.4.310'],
    ['rc', 'v2.0.0-rc.1'],
    ['hourly', 'v2.0.0-hourly.202612011200'],
    ['adhoc', 'v2.0.0-adhoc.20261201120000']
  ] as const)('pins the %s channel to the fork repository on switch', async (channel, tag) => {
    expect(getReleaseRepoForChannel(channel)).toBe(MAIN_RELEASE_REPO)
    const updater = createUpdater()
    updater.checkForUpdatesFromMenu({ channel, targetTag: tag })
    const expectedFeed = `https://github.com/${MAIN_RELEASE_REPO}/releases/download/${tag}`
    await vi.waitFor(() => expect(feedUrls).toContain(expectedFeed))
    await vi.waitFor(() => expect(checkCalls).toContain(expectedFeed))
    expect(
      feedUrls.every((url) => url.startsWith(`https://github.com/${MAIN_RELEASE_REPO}/`))
    ).toBe(true)
    expect(feedUrls.some((url) => url.includes('stablyai/orca'))).toBe(false)
  })
})
