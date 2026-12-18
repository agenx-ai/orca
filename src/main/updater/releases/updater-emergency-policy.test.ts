import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }))
vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({ fetch: fetchMock })
}))

import { setAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { getEmergencyUpdateFloor, watchEmergencyUpdateFloor } from './updater-emergency-policy'

const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

describe('watchEmergencyUpdateFloor', () => {
  const directories: string[] = []
  afterEach(() => {
    for (const directory of directories.splice(0)) {
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('fetches the fork fixed-tag policy and only applies a valid newer revision', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'orca-emergency-policy-'))
    directories.push(userData)
    setAppEnvironment({
      getPath: () => userData,
      getAppPath: () => userData,
      getVersion: () => '1.4.310-folder.1',
      isPackaged: () => true,
      onWillQuit: () => {},
      exit: () => {},
      getAppMetrics: () => []
    })
    let payload = JSON.stringify({ revision: 1, minimumVersion: '1.4.311' })
    const urls: string[] = []
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) => {
      urls.push(url)
      return new Response(payload, { status: 200 })
    })
    const changed = vi.fn()
    const govern = watchEmergencyUpdateFloor(changed)
    try {
      govern(true)
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
      await vi.waitFor(() => expect(getEmergencyUpdateFloor()).toBe('1.4.311'))
      expect(changed).toHaveBeenCalledTimes(1)

      payload = JSON.stringify({ revision: 2, minimumVersion: '1.4.312-perf.1' })
      govern(false)
      govern(true)
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
      await flush()
      await flush()
      expect(getEmergencyUpdateFloor()).toBe('1.4.311')
      expect(changed).toHaveBeenCalledTimes(1)

      payload = JSON.stringify({ revision: 1, minimumVersion: '1.4.399' })
      govern(false)
      govern(true)
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
      await flush()
      await flush()
      expect(getEmergencyUpdateFloor()).toBe('1.4.311')
      expect(changed).toHaveBeenCalledTimes(1)

      payload = JSON.stringify({ revision: 2, minimumVersion: '1.4.313' })
      govern(false)
      govern(true)
      await vi.waitFor(() => expect(getEmergencyUpdateFloor()).toBe('1.4.313'))
      expect(changed).toHaveBeenCalledTimes(2)
      expect(urls.length).toBeGreaterThanOrEqual(4)
      for (const url of urls) {
        expect(url).toBe(
          'https://github.com/agenx-ai/orca/releases/download/orca-update-policy/emergency-update-policy.json'
        )
        expect(url).not.toContain('stablyai')
      }
    } finally {
      govern(false)
    }
  })
})
