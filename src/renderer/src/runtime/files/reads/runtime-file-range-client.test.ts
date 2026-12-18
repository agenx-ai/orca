import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { RuntimeFileOperationArgs } from '../runtime-file-client-types'
import type { RuntimeFileReadArgs } from '../runtime-file-client-types'
import { statRuntimePath } from '../metadata/runtime-file-metadata-client'

const callRuntimeRpc = vi.hoisted(() => vi.fn())

vi.mock('../../rpc/calls/runtime-rpc-call', () => ({
  callRuntimeRpc
}))

vi.mock('../../rpc/compatibility/runtime-capability-proof', () => ({
  runtimeEnvironmentSupportsCapabilities: vi.fn()
}))

import {
  rangeReadTarget,
  readRuntimeFileRange,
  statRuntimeReadTarget
} from './runtime-file-range-client'

const TARGET: Extract<RuntimeClientTarget, { kind: 'environment' }> = {
  kind: 'environment',
  environmentId: 'env-1'
}
const ROOT_SELECTOR = createFolderNestedGitSelector('folder-1', '.')
const NESTED_SELECTOR = createFolderNestedGitSelector('folder-1', 'libs/core')

const ROOT_READ_ARGS: RuntimeFileReadArgs = {
  target: TARGET,
  worktreeId: ROOT_SELECTOR,
  relativePath: 'src/a.ts',
  filePath: '/work/src/a.ts',
  expectedEnvironmentPairingRevision: 4
}
const NESTED_READ_ARGS: RuntimeFileReadArgs = {
  target: TARGET,
  worktreeId: NESTED_SELECTOR,
  relativePath: 'src/a.ts',
  filePath: '/work/libs/core/src/a.ts',
  expectedEnvironmentPairingRevision: 4
}

const ROOT_METADATA_CONTEXT: RuntimeFileOperationArgs = {
  target: TARGET,
  worktreeId: ROOT_SELECTOR,
  worktreePath: '/work'
}
const NESTED_METADATA_CONTEXT: RuntimeFileOperationArgs = {
  target: TARGET,
  worktreeId: NESTED_SELECTOR,
  worktreePath: '/work/libs/core'
}

const STAT: { size: number; isDirectory: boolean; mtime: number } = {
  size: 5,
  isDirectory: false,
  mtime: 1_700_000_000_000
}

beforeEach(() => {
  callRuntimeRpc.mockReset()
})

describe('paired file addressing for root and nested folder repositories', () => {
  it.each([
    {
      label: 'root repository',
      args: ROOT_READ_ARGS,
      context: ROOT_METADATA_CONTEXT,
      absolutePath: '/work/src/a.ts',
      expectedRelativePath: 'src/a.ts'
    },
    {
      label: 'nested repository',
      args: NESTED_READ_ARGS,
      context: NESTED_METADATA_CONTEXT,
      absolutePath: '/work/libs/core/src/a.ts',
      expectedRelativePath: 'libs/core/src/a.ts'
    }
  ])(
    'addresses paired range reads and metadata the same way for a $label',
    async ({ args, context, absolutePath, expectedRelativePath }) => {
      const remote = rangeReadTarget(args)
      expect(remote).toEqual({
        target: TARGET,
        worktree: 'id:folder-1',
        relativePath: expectedRelativePath,
        expectedEnvironmentPairingRevision: 4
      })

      callRuntimeRpc.mockResolvedValueOnce(STAT)
      await expect(statRuntimeReadTarget(args)).resolves.toEqual(STAT)
      expect(callRuntimeRpc).toHaveBeenNthCalledWith(
        1,
        TARGET,
        'files.stat',
        { worktree: 'id:folder-1', relativePath: expectedRelativePath },
        { timeoutMs: 15_000, expectedEnvironmentPairingRevision: 4 }
      )

      const bytes = Buffer.from('hello', 'utf8')
      callRuntimeRpc.mockResolvedValueOnce({
        contentBase64: bytes.toString('base64'),
        bytesRead: bytes.length
      })
      await expect(readRuntimeFileRange(args, 0, bytes.length)).resolves.toEqual(
        new Uint8Array(bytes)
      )
      expect(callRuntimeRpc).toHaveBeenNthCalledWith(
        2,
        TARGET,
        'files.readChunk',
        {
          worktree: 'id:folder-1',
          relativePath: expectedRelativePath,
          offset: 0,
          length: bytes.length
        },
        { timeoutMs: 60_000, expectedEnvironmentPairingRevision: 4 }
      )

      callRuntimeRpc.mockResolvedValueOnce(STAT)
      await expect(statRuntimePath(context, absolutePath)).resolves.toEqual(STAT)
      expect(callRuntimeRpc).toHaveBeenNthCalledWith(
        3,
        TARGET,
        'files.stat',
        { worktree: 'id:folder-1', relativePath: expectedRelativePath },
        { timeoutMs: 15_000 }
      )
      expect(remote).toMatchObject({
        worktree: 'id:folder-1',
        relativePath: expectedRelativePath
      })
      expect(expectedRelativePath.startsWith('./')).toBe(false)
    }
  )
})
