import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { eraseRpcMethods, isStreamingMethod } from '../../core'
import { FOLDER_REPO_METHODS } from './folder-repos-rpc-methods'

function requestMethod(name: string) {
  const found = eraseRpcMethods(FOLDER_REPO_METHODS).find((candidate) => candidate.name === name)
  if (!found || isStreamingMethod(found)) {
    throw new Error(`Missing request method ${name}`)
  }
  return found
}

let tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })))
  tempDirs = []
})

describe('folderRepos methods on a direct SSH folder', () => {
  it('refuses instead of reading or writing the same path on this machine', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'orca-folder-repos-ssh-'))
    tempDirs.push(folder)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handlers read only resolveRuntimeFileTarget.
    const runtime = {
      resolveRuntimeFileTarget: async () => ({
        worktree: { path: folder },
        executionHostId: 'ssh:target-1'
      })
    } as unknown as OrcaRuntimeService

    for (const [name, params] of [
      ['folderRepos.settings', { folderWorktree: 'folder:f1' }],
      ['folderRepos.scan', { folderWorktree: 'folder:f1' }],
      ['folderRepos.exclude', { folderWorktree: 'folder:f1', relativePath: 'aaa' }]
    ] as const) {
      await expect(requestMethod(name).handler(params, { runtime })).rejects.toMatchObject({
        code: 'ssh_host_not_served'
      })
    }
    expect(await readdir(folder)).toEqual([])
  })
})
