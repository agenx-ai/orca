import { describe, expect, it } from 'vitest'
import {
  MAIN_RELEASE_REPO,
  UPSTREAM_CONTENT_REPO,
  getReleaseRepoForChannel,
  getVersionChannel,
  hasDedicatedReleaseRepo,
  isReleaseChannel,
  parseDevBuildStamp
} from './release-channel'

// The daily channel was retired; installs and settings from that era must degrade to the main release feed.
describe('retired daily release channel', () => {
  const legacyDailyVersion = '1.4.178-daily.202611281200'

  it('rejects a persisted daily override', () => {
    expect(isReleaseChannel('daily')).toBe(false)
    expect(isReleaseChannel('rc')).toBe(true)
  })

  it('routes an installed daily build to the main repo as a prerelease', () => {
    const channel = getVersionChannel(legacyDailyVersion)
    expect(channel).toBe('rc')
    expect(channel && hasDedicatedReleaseRepo(channel)).toBe(false)
    expect(parseDevBuildStamp(legacyDailyVersion)).toBeNull()
    expect(getReleaseRepoForChannel(channel ?? 'stable')).toBe(MAIN_RELEASE_REPO)
  })

  it('still classifies the remaining dev channels', () => {
    expect(getVersionChannel('1.4.178-hourly.202611281200')).toBe('hourly')
    expect(getVersionChannel('v1.4.178-adhoc.20261128120000')).toBe('adhoc')
  })
})

describe('release repositories', () => {
  it('serves app updates from the fork while auxiliary content rules stay upstream', () => {
    expect(MAIN_RELEASE_REPO).toBe('agenx-ai/orca')
    expect(UPSTREAM_CONTENT_REPO).toBe('stablyai/orca')
    expect(getReleaseRepoForChannel('stable')).toBe(MAIN_RELEASE_REPO)
    expect(getReleaseRepoForChannel('rc')).toBe(MAIN_RELEASE_REPO)
  })
})
