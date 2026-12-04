import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import {
  runtimeEnvironmentCapabilityProof,
  runtimeEnvironmentSupportsCapability
} from '../../rpc/compatibility/runtime-capability-proof'
import { RUNTIME_COMPAT_BLOCK_CODE } from '../../rpc/compatibility/runtime-protocol-compat'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { GitCommitLineDiffResult } from '../../../../../shared/git/blame/git-blame-types'
import {
  getRuntimeGitBlame,
  getRuntimeGitCommitLineDiff,
  supportsRuntimeGitRevisionBlame
} from './runtime-git-blame-client'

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
  git: {
    blame: vi.fn(async () => ({ kind: 'untracked' })),
    commitLineDiff: vi.fn(async (): Promise<GitCommitLineDiffResult> => null)
  },
  runtime: { getStatus: vi.fn() }
}

beforeEach(() => {
  vi.mocked(callRuntimeRpc).mockReset()
  vi.mocked(runtimeEnvironmentCapabilityProof).mockReset()
  vi.mocked(runtimeEnvironmentSupportsCapability).mockReset()
  vi.mocked(runtimeEnvironmentSupportsCapability).mockResolvedValue(true)
  vi.mocked(isWebClientLocation).mockReturnValue(false)
  api.git.blame.mockClear()
  api.git.commitLineDiff.mockReset()
  api.git.commitLineDiff.mockResolvedValue(null)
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

const lineDiff = { previousOid: null, oldLine: null, newLine: 'const a = 1' }
const oidFor = (digit: string): string => digit.repeat(40)

describe('commit line diff routing', () => {
  it('reads a local worktree through the IPC channel', async () => {
    api.git.commitLineDiff.mockResolvedValueOnce(lineDiff)

    await expect(
      getRuntimeGitCommitLineDiff(local, { oid: oidFor('1'), path: 'src/a.ts', originalLine: 4 })
    ).resolves.toEqual(lineDiff)
    expect(api.git.commitLineDiff).toHaveBeenCalledWith({
      worktreePath: '/work/wt',
      oid: oidFor('1'),
      path: 'src/a.ts',
      originalLine: 4,
      connectionId: undefined
    })
    expect(callRuntimeRpc).not.toHaveBeenCalled()
  })

  it('reads a folder repo without a worktree entry through the IPC channel', async () => {
    const folder = {
      target: { kind: 'local' as const },
      worktreeId: null,
      worktreePath: '/folder/repo'
    }
    api.git.commitLineDiff.mockResolvedValueOnce(lineDiff)

    await getRuntimeGitCommitLineDiff(folder, {
      oid: oidFor('2'),
      path: 'src/b.ts',
      originalLine: 1
    })
    expect(api.git.commitLineDiff).toHaveBeenCalledWith(
      expect.objectContaining({ worktreePath: '/folder/repo', oid: oidFor('2') })
    )
    expect(callRuntimeRpc).not.toHaveBeenCalled()
  })

  it('keeps a paired runtime on the RPC channel', async () => {
    vi.mocked(callRuntimeRpc).mockResolvedValueOnce(lineDiff)

    await expect(
      getRuntimeGitCommitLineDiff(remote, { oid: oidFor('3'), path: 'src/a.ts', originalLine: 2 })
    ).resolves.toEqual(lineDiff)
    expect(callRuntimeRpc).toHaveBeenCalledWith(
      remote.target,
      'git.commitLineDiff',
      expect.objectContaining({
        worktree: 'id:repo::/work/wt',
        oid: oidFor('3'),
        path: 'src/a.ts',
        originalLine: 2
      })
    )
    expect(api.git.commitLineDiff).not.toHaveBeenCalled()
  })

  it('leaves the line diff out on a paired host without the capability', async () => {
    vi.mocked(runtimeEnvironmentSupportsCapability).mockResolvedValueOnce(false)

    await expect(
      getRuntimeGitCommitLineDiff(remote, { oid: oidFor('4'), path: 'src/a.ts', originalLine: 2 })
    ).resolves.toBeNull()
    expect(callRuntimeRpc).not.toHaveBeenCalled()
    expect(api.git.commitLineDiff).not.toHaveBeenCalled()
  })

  it('caches a successful IPC read and does not cache null or failures', async () => {
    const cachedArgs = { oid: oidFor('5'), path: 'src/a.ts', originalLine: 2 }
    api.git.commitLineDiff.mockResolvedValue(lineDiff)
    await getRuntimeGitCommitLineDiff(local, cachedArgs)
    await getRuntimeGitCommitLineDiff(local, cachedArgs)
    expect(api.git.commitLineDiff).toHaveBeenCalledTimes(1)

    const nullArgs = { oid: oidFor('6'), path: 'src/a.ts', originalLine: 2 }
    api.git.commitLineDiff.mockResolvedValue(null)
    await getRuntimeGitCommitLineDiff(local, nullArgs)
    await getRuntimeGitCommitLineDiff(local, nullArgs)
    expect(api.git.commitLineDiff).toHaveBeenCalledTimes(3)

    const failedArgs = { oid: oidFor('7'), path: 'src/a.ts', originalLine: 2 }
    api.git.commitLineDiff.mockRejectedValueOnce(new Error('ssh_host_not_served'))
    await expect(getRuntimeGitCommitLineDiff(local, failedArgs)).resolves.toBeNull()
    api.git.commitLineDiff.mockResolvedValueOnce(lineDiff)
    await expect(getRuntimeGitCommitLineDiff(local, failedArgs)).resolves.toEqual(lineDiff)
    expect(api.git.commitLineDiff).toHaveBeenCalledTimes(5)
  })
})
