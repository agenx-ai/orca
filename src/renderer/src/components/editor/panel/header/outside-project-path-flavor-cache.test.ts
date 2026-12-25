import { beforeEach, describe, expect, it, vi } from 'vitest'

const { browseRuntimeServerDirectory } = vi.hoisted(() => ({
  browseRuntimeServerDirectory: vi.fn()
}))

vi.mock('@/runtime/files/reads/runtime-server-directory-browser', () => ({
  browseRuntimeServerDirectory
}))

import {
  cachedOutsideProjectPathFlavor,
  clearOutsideProjectPathFlavorCache,
  environmentToProbeForOutsideProjectPathFlavor,
  probeOutsideProjectPathFlavor
} from './outside-project-path-flavor-cache'

describe('outside-project path flavor cache', () => {
  beforeEach(() => {
    clearOutsideProjectPathFlavorCache()
    browseRuntimeServerDirectory.mockReset()
  })

  it('caches a successful probe per host', async () => {
    browseRuntimeServerDirectory.mockResolvedValue({
      resolvedPath: '/home/me',
      entries: [],
      pathFlavor: 'win32'
    })
    await expect(probeOutsideProjectPathFlavor('env-1')).resolves.toBe('win32')
    expect(cachedOutsideProjectPathFlavor('env-1')).toBe('win32')
    expect(cachedOutsideProjectPathFlavor('env-2')).toBeNull()
    expect(browseRuntimeServerDirectory).toHaveBeenCalledWith('env-1', '~')
  })

  it('shares an in-flight probe per host', async () => {
    browseRuntimeServerDirectory.mockResolvedValue({
      resolvedPath: '/home/me',
      entries: [],
      pathFlavor: 'posix'
    })
    const first = probeOutsideProjectPathFlavor('env-1')
    const second = probeOutsideProjectPathFlavor('env-1')
    await expect(Promise.all([first, second])).resolves.toEqual(['posix', 'posix'])
    expect(browseRuntimeServerDirectory).toHaveBeenCalledTimes(1)
  })

  it('does not cache failures, so a later tab can retry', async () => {
    browseRuntimeServerDirectory.mockRejectedValueOnce(new Error('host asleep'))
    await expect(probeOutsideProjectPathFlavor('env-1')).rejects.toThrow('host asleep')
    expect(cachedOutsideProjectPathFlavor('env-1')).toBeNull()

    browseRuntimeServerDirectory.mockResolvedValueOnce({
      resolvedPath: '/home/me',
      entries: [],
      pathFlavor: 'posix'
    })
    await expect(probeOutsideProjectPathFlavor('env-1')).resolves.toBe('posix')
    expect(cachedOutsideProjectPathFlavor('env-1')).toBe('posix')
    expect(browseRuntimeServerDirectory).toHaveBeenCalledTimes(2)
  })

  it('probes only a dropdown-eligible outside file on a server with unknown flavor', async () => {
    const base = {
      eligibleForBreadcrumbs: true,
      outsideProjectPathSupported: true,
      targetKind: 'environment' as const,
      environmentId: 'env-1',
      statusPathFlavor: null
    }
    expect(environmentToProbeForOutsideProjectPathFlavor(base)).toBe('env-1')
    expect(
      environmentToProbeForOutsideProjectPathFlavor({ ...base, eligibleForBreadcrumbs: false })
    ).toBeNull()
    expect(
      environmentToProbeForOutsideProjectPathFlavor({
        ...base,
        outsideProjectPathSupported: false
      })
    ).toBeNull()
    expect(
      environmentToProbeForOutsideProjectPathFlavor({ ...base, targetKind: 'local' })
    ).toBeNull()
    expect(
      environmentToProbeForOutsideProjectPathFlavor({ ...base, environmentId: null })
    ).toBeNull()
    expect(
      environmentToProbeForOutsideProjectPathFlavor({ ...base, statusPathFlavor: 'win32' })
    ).toBeNull()

    browseRuntimeServerDirectory.mockResolvedValueOnce({
      resolvedPath: '/home/me',
      entries: [],
      pathFlavor: 'posix'
    })
    await probeOutsideProjectPathFlavor('env-1')
    expect(environmentToProbeForOutsideProjectPathFlavor(base)).toBeNull()
  })
})
