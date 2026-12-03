import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { runtimeEnvironmentCapabilityProof } from '../../rpc/compatibility/runtime-capability-proof'
import { RUNTIME_COMPAT_BLOCK_CODE } from '../../rpc/compatibility/runtime-protocol-compat'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { getRuntimeGitBlame, supportsRuntimeGitRevisionBlame } from './runtime-git-blame-client'

vi.mock('../../rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: vi.fn() }))
vi.mock('../../rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentCapabilityProof: vi.fn(),
  runtimeEnvironmentSupportsCapability: vi.fn(async () => true)
}))
vi.mock('@/app-shell/platform/web-client-location', () => ({ isWebClientLocation: vi.fn() }))

const OID = '34dc2d12519b4440cb6ecf27096b0a97d64ebb56'
const remote = {
  target: { kind: 'environment' as const, environmentId: 'server' },
  worktreeId: 'repo::/work/wt',
  worktreePath: '/work/wt'
}
const local = { target: { kind: 'local' as const }, worktreeId: 'wt-1', worktreePath: '/work/wt' }
const nested = {
  target: { kind: 'local' as const },
  worktreeId: createFolderNestedGitSelector('folder-1', 'sub'),
  worktreePath: '/folder/sub'
}

const api = {
  git: { blame: vi.fn(async () => ({ kind: 'untracked' })) },
  runtime: { getStatus: vi.fn() }
}

beforeEach(() => {
  vi.mocked(callRuntimeRpc).mockReset()
  vi.mocked(runtimeEnvironmentCapabilityProof).mockReset()
  vi.mocked(isWebClientLocation).mockReturnValue(false)
  api.git.blame.mockClear()
  api.runtime.getStatus.mockReset()
  vi.stubGlobal('window', { api })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('blame at a revision', () => {
  it('never asks a paired host without revision blame, which would blame HEAD instead', async () => {
    vi.mocked(runtimeEnvironmentCapabilityProof).mockResolvedValue({
      supported: false,
      runtimeId: 'rt-1',
      pairingRevision: 1
    })

    await expect(supportsRuntimeGitRevisionBlame(remote)).resolves.toBe(false)
    await expect(getRuntimeGitBlame(remote, 'src/a.ts', undefined, true, OID)).resolves.toEqual({
      kind: 'unavailable'
    })
    expect(callRuntimeRpc).not.toHaveBeenCalled()
  })

  it('sends the revision to the paired runtime that proved it supports it', async () => {
    vi.mocked(runtimeEnvironmentCapabilityProof).mockResolvedValue({
      supported: true,
      runtimeId: 'rt-1',
      pairingRevision: 3
    })
    vi.mocked(callRuntimeRpc).mockResolvedValue({ kind: 'untracked' })

    await expect(supportsRuntimeGitRevisionBlame(remote)).resolves.toBe(true)
    await getRuntimeGitBlame(remote, 'src/a.ts', undefined, false, OID)
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      remote.target,
      'git.blame',
      expect.objectContaining({ filePath: 'src/a.ts', revision: OID }),
      expect.objectContaining({
        expectedEnvironmentRuntimeId: 'rt-1',
        expectedEnvironmentPairingRevision: 3
      })
    )
  })

  it('treats the desktop host as supported without a probe', async () => {
    await expect(supportsRuntimeGitRevisionBlame(local)).resolves.toBe(true)
    await getRuntimeGitBlame(local, 'src/a.ts', undefined, false, OID)
    expect(api.git.blame).toHaveBeenCalledWith(expect.objectContaining({ revision: OID }))
    expect(runtimeEnvironmentCapabilityProof).not.toHaveBeenCalled()
    expect(api.runtime.getStatus).not.toHaveBeenCalled()
  })

  it("asks the web client's server, which updates apart from the page", async () => {
    vi.mocked(isWebClientLocation).mockReturnValue(true)
    api.runtime.getStatus.mockResolvedValue({ capabilities: [] })

    await expect(supportsRuntimeGitRevisionBlame(local)).resolves.toBe(false)
    await expect(getRuntimeGitBlame(local, 'src/a.ts', undefined, false, OID)).resolves.toEqual({
      kind: 'unavailable'
    })
    await expect(getRuntimeGitBlame(nested, 'src/a.ts', undefined, false, OID)).resolves.toEqual({
      kind: 'unavailable'
    })
    expect(api.git.blame).not.toHaveBeenCalled()
    expect(callRuntimeRpc).not.toHaveBeenCalled()

    api.runtime.getStatus.mockResolvedValue({ capabilities: ['git.blame.revision.v1'] })
    vi.mocked(callRuntimeRpc).mockResolvedValue({ kind: 'untracked' })
    await expect(supportsRuntimeGitRevisionBlame(nested)).resolves.toBe(true)
    await getRuntimeGitBlame(nested, 'src/a.ts', undefined, false, OID)
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      nested.target,
      'git.blame',
      expect.objectContaining({ revision: OID }),
      expect.anything()
    )
  })

  it('returns null when offline, and false when protocol compatibility rejects the host', async () => {
    vi.mocked(runtimeEnvironmentCapabilityProof).mockRejectedValue(new Error('host unreachable'))
    await expect(supportsRuntimeGitRevisionBlame(remote)).resolves.toBe(null)

    const compatError = Object.assign(new Error('Host protocol too old'), {
      code: RUNTIME_COMPAT_BLOCK_CODE
    })
    vi.mocked(runtimeEnvironmentCapabilityProof).mockRejectedValue(compatError)
    await expect(supportsRuntimeGitRevisionBlame(remote)).resolves.toBe(false)

    vi.mocked(isWebClientLocation).mockReturnValue(true)
    api.runtime.getStatus.mockRejectedValue(new Error('network error'))
    await expect(supportsRuntimeGitRevisionBlame(local)).resolves.toBe(null)
  })
})
