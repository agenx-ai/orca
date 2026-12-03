import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'

const mockCallRuntimeRpc = vi.fn()
const mockRuntimeEnvironmentSupportsCapabilities = vi.fn()

vi.mock('../../rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc: (...args: unknown[]) => mockCallRuntimeRpc(...args)
}))

vi.mock('../../rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentSupportsCapabilities: (...args: unknown[]) =>
    mockRuntimeEnvironmentSupportsCapabilities(...args)
}))

import { statRuntimePath } from './runtime-file-metadata-client'

describe('statRuntimePath allowOutsideWorkspace', () => {
  beforeEach(() => {
    mockCallRuntimeRpc.mockReset()
    mockRuntimeEnvironmentSupportsCapabilities.mockReset()
  })

  it('passes allowOutsideWorkspace when remote host advertises capability', async () => {
    mockRuntimeEnvironmentSupportsCapabilities.mockResolvedValue([true])
    mockCallRuntimeRpc.mockResolvedValue({ size: 42, isDirectory: false, mtime: 1_700_000_000_000 })

    const result = await statRuntimePath(
      {
        target: { kind: 'environment', environmentId: 'env-1' },
        worktreeId: 'wt-1',
        worktreePath: '/srv/repo'
      },
      '/opt/shared/file.txt',
      undefined,
      { allowOutsideWorkspace: true }
    )

    expect(result).toEqual({ size: 42, isDirectory: false, mtime: 1_700_000_000_000 })
    expect(mockRuntimeEnvironmentSupportsCapabilities).toHaveBeenCalledWith(
      'env-1',
      [FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY],
      undefined,
      [FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY]
    )
    expect(mockCallRuntimeRpc).toHaveBeenCalledWith(
      { kind: 'environment', environmentId: 'env-1' },
      'files.stat',
      {
        worktree: 'id:wt-1',
        relativePath: '/opt/shared/file.txt',
        allowOutsideWorkspace: true
      },
      { timeoutMs: 15_000 }
    )
  })

  it('rejects without calling files.stat when old remote host lacks capability', async () => {
    mockRuntimeEnvironmentSupportsCapabilities.mockResolvedValue([false])

    await expect(
      statRuntimePath(
        {
          target: { kind: 'environment', environmentId: 'env-old' },
          worktreeId: 'wt-1',
          worktreePath: '/srv/repo'
        },
        '/opt/shared/file.txt',
        undefined,
        { allowOutsideWorkspace: true }
      )
    ).rejects.toThrow('Remote host does not support stat outside workspace')
    expect(mockCallRuntimeRpc).not.toHaveBeenCalled()
  })
})
