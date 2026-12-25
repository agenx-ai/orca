import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as nestedRepos from '../../../../project-groups/folder-nested-repos'
import * as scanSettings from '../../../../project-groups/folder-git-settings'
import * as headBranch from '../../../../git/repositories/nested-repo-head-branch'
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
  vi.useRealTimers()
  vi.restoreAllMocks()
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

async function folderScanFixture() {
  const folder = await mkdtemp(join(tmpdir(), 'orca-folder-repos-scan-'))
  tempDirs.push(folder)
  const marker = join(folder, 'app', '.git')
  await mkdir(join(marker, 'objects'), { recursive: true })
  await mkdir(join(marker, 'refs'))
  await writeFile(join(marker, 'HEAD'), 'ref: refs/heads/main\n')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: handlers only read resolveRuntimeFileTarget.
  const runtime = {
    resolveRuntimeFileTarget: async () => ({
      worktree: { path: folder },
      executionHostId: 'local'
    })
  } as unknown as OrcaRuntimeService
  return { runtime }
}

describe('folderRepos.scan', () => {
  it.each(['stop', 'timeout'] as const)('ends a hung host settings read on %s', async (outcome) => {
    const context = await folderScanFixture()
    const entered = Promise.withResolvers<AbortSignal | undefined>()
    const settings = Promise.withResolvers<scanSettings.FolderGitSettingsDeclaration>()
    vi.spyOn(scanSettings, 'readFolderGitSettingsDeclaration').mockImplementation(
      (_folder, _segments, signal) => {
        entered.resolve(signal)
        return settings.promise
      }
    )
    vi.useFakeTimers()
    const params = { folderWorktree: 'folder:f1', scanId: `settings-${outcome}` }
    const scan = requestMethod('folderRepos.scan').handler(
      { ...params, options: { timeoutMs: 500 } },
      context
    )
    const checked = expect(scan).rejects.toThrow(
      outcome === 'stop' ? 'request_aborted' : 'timed out'
    )
    try {
      const signal = await entered.promise
      await (outcome === 'stop'
        ? expect(requestMethod('folderRepos.cancelScan').handler(params, context)).resolves.toEqual(
            {
              cancelled: true
            }
          )
        : vi.advanceTimersByTimeAsync(500))
      await checked
      expect(signal?.aborted).toBe(true)
      await expect(
        requestMethod('folderRepos.scanProgress').handler(params, context)
      ).resolves.toEqual({
        active: false,
        reposFound: 0
      })
    } finally {
      settings.resolve({ values: {}, invalid: false })
    }
  })

  it('returns verified rows with a timeout when submodule detection does not finish', async () => {
    const context = await folderScanFixture()
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    vi.spyOn(nestedRepos, 'collectSubmoduleRepos').mockImplementation(async ({ repos }) => {
      entered.resolve()
      await release.promise
      return { repos, truncated: false }
    })
    vi.useFakeTimers()
    const params = { folderWorktree: 'folder:f1', scanId: 'scan-1' }
    const scan = requestMethod('folderRepos.scan').handler(
      { ...params, options: { timeoutMs: 500 } },
      context
    )
    try {
      await entered.promise
      await vi.advanceTimersByTimeAsync(500)
      await expect(scan).resolves.toMatchObject({
        repos: [{ relativePath: 'app', branch: 'main' }],
        timedOut: true,
        stopped: false
      })
      await expect(
        requestMethod('folderRepos.scanProgress').handler(params, context)
      ).resolves.toEqual({
        active: false,
        reposFound: 0
      })
    } finally {
      release.resolve()
    }
  })
  it.each(['stop', 'timeout'] as const)(
    'ends a hung filesystem marker probe on %s and ignores its late result',
    async (outcome) => {
      const context = await folderScanFixture()
      const entered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<boolean>()
      vi.spyOn(headBranch, 'isNestedGitCheckout').mockImplementation(async () => {
        entered.resolve()
        return release.promise
      })
      vi.useFakeTimers()
      const params = { folderWorktree: 'folder:f1', scanId: `marker-${outcome}` }
      const scan = requestMethod('folderRepos.scan').handler(
        { ...params, options: { timeoutMs: 500 } },
        context
      )
      let returned: unknown
      try {
        await entered.promise
        await (outcome === 'stop'
          ? expect(
              requestMethod('folderRepos.cancelScan').handler(params, context)
            ).resolves.toEqual({ cancelled: true })
          : vi.advanceTimersByTimeAsync(500))
        returned = await scan
        expect(returned).toMatchObject({
          repos: [],
          stopped: outcome === 'stop',
          timedOut: outcome === 'timeout'
        })
        await expect(
          requestMethod('folderRepos.scanProgress').handler(params, context)
        ).resolves.toEqual({ active: false, reposFound: 0 })
        release.resolve(true)
        await Promise.resolve()
        expect(returned).toMatchObject({ repos: [] })
        await expect(
          requestMethod('folderRepos.scanProgress').handler(params, context)
        ).resolves.toEqual({ active: false, reposFound: 0 })
      } finally {
        release.resolve(false)
      }
    }
  )

  it.each(['stop', 'timeout'] as const)(
    'ends a hung linked worktree detection on %s and ignores its late result',
    async (outcome) => {
      const context = await folderScanFixture()
      const entered = Promise.withResolvers<void>()
      const release =
        Promise.withResolvers<Awaited<ReturnType<typeof nestedRepos.collectWorktreeRepos>>>()
      vi.spyOn(nestedRepos, 'collectWorktreeRepos').mockImplementation(async () => {
        entered.resolve()
        return release.promise
      })
      vi.useFakeTimers()
      const params = { folderWorktree: 'folder:f1', scanId: `worktrees-${outcome}` }
      const scan = requestMethod('folderRepos.scan').handler(
        { ...params, options: { timeoutMs: 500 } },
        context
      )
      let returned: unknown
      try {
        await entered.promise
        await (outcome === 'stop'
          ? expect(
              requestMethod('folderRepos.cancelScan').handler(params, context)
            ).resolves.toEqual({ cancelled: true })
          : vi.advanceTimersByTimeAsync(500))
        returned = await scan
        expect(returned).toMatchObject({
          repos: [{ relativePath: 'app' }],
          stopped: outcome === 'stop',
          timedOut: outcome === 'timeout'
        })
        await expect(
          requestMethod('folderRepos.scanProgress').handler(params, context)
        ).resolves.toEqual({ active: false, reposFound: 0 })
        release.resolve({
          repos: [
            {
              relativePath: 'late-worktree',
              displayName: 'late-worktree',
              depth: 1,
              branch: 'main'
            }
          ],
          truncated: false
        })
        await Promise.resolve()
        expect(returned).toMatchObject({ repos: [{ relativePath: 'app' }] })
      } finally {
        release.resolve({ repos: [], truncated: false })
      }
    }
  )
})
