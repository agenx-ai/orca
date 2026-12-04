import { realpath } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import { defineMethod } from '../../core'
import {
  isAbortSignalReason,
  waitForPromiseWithSignal
} from '../../../../../shared/concurrency/abort-signal-reason'
import {
  FolderReposExclude,
  FolderReposScan,
  FolderReposScanQuery,
  FolderReposSettings
} from '../../../../../shared/rpc-contract/folder-repos/folder-repos-params'
import {
  FOLDER_ROOT_REPO_PATH,
  type FolderNestedRepo,
  type FolderNestedRepoScanResult,
  type FolderReposScanProgressResult,
  type FolderReposSettingsResult
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import {
  beginFolderRepoScan,
  cancelFolderRepoScan,
  folderRepoScanKey,
  readFolderRepoScanProgress
} from './folder-repos-scan-registry'
import { scanNestedRepos } from '../../../../project-groups/nested-repo-discovery'
import { addFolderIgnoredRepository } from '../../../../project-groups/folder-git-settings-write'
import {
  collectSubmoduleRepos,
  collectWorktreeRepos,
  dropUnlistedSubmoduleCheckouts,
  markHasSubmodules
} from '../../../../project-groups/folder-nested-repos'
import {
  folderGitSettingsFingerprint,
  readFolderGitScanSettings,
  resolveFolderGitIgnoredRepositories,
  resolveFolderGitScanRoots,
  type FolderGitScanSettings
} from '../../../../project-groups/folder-git-settings'
import {
  normalizeNestedRepoScanOptions,
  nestedRepoPathKey
} from '../../../../project-groups/nested-repo-scan-rules'
import {
  isNestedGitCheckout,
  readNestedGitBranch
} from '../../../../git/repositories/nested-repo-head-branch'
import {
  requireLocalRuntimeFileRoute,
  type ResolvedRuntimeFileTarget
} from '../../../files/file-target'

type Runtime = {
  resolveRuntimeFileTarget: (selector: string) => Promise<ResolvedRuntimeFileTarget>
}

/** Scans read this process's disk; a direct-SSH folder must be refused, never scanned locally. */
async function resolveFolderPath(
  folderWorktree: string,
  runtime: Runtime,
  signal?: AbortSignal
): Promise<string> {
  signal?.throwIfAborted()
  const target = await runtime.resolveRuntimeFileTarget(folderWorktree)
  signal?.throwIfAborted()
  requireLocalRuntimeFileRoute(target)
  return realpath(target.worktree.path)
}

async function readSettings(
  folderWorktree: string,
  runtime: Runtime,
  signal?: AbortSignal
): Promise<{ folderPath: string; settings: FolderGitScanSettings }> {
  const folderPath = await resolveFolderPath(folderWorktree, runtime, signal)
  signal?.throwIfAborted()
  return { folderPath, settings: await readFolderGitScanSettings(folderPath, signal) }
}

export const FOLDER_REPO_METHODS = [
  defineMethod({
    name: 'folderRepos.settings',
    permission: 'workspace',
    params: FolderReposSettings,
    handler: async (params, { runtime, signal }): Promise<FolderReposSettingsResult> => {
      const { folderPath, settings } = await waitForPromiseWithSignal(
        readSettings(params.folderWorktree, runtime, signal),
        signal
      )
      return {
        fingerprint: folderGitSettingsFingerprint(settings),
        error: settings.invalid,
        folderPath
      }
    }
  }),
  defineMethod({
    name: 'folderRepos.exclude',
    permission: 'workspace',
    params: FolderReposExclude,
    handler: async (params, { runtime }): Promise<{ relativePath: string }> => {
      const folderPath = await resolveFolderPath(params.folderWorktree, runtime)
      return { relativePath: await addFolderIgnoredRepository(folderPath, params.relativePath) }
    }
  }),
  defineMethod({
    name: 'folderRepos.scan',
    permission: 'workspace',
    params: FolderReposScan,
    handler: async (params, { runtime, signal }): Promise<FolderNestedRepoScanResult> => {
      const startedAt = Date.now()
      const normalized = normalizeNestedRepoScanOptions(params.options)
      const scanHandle = params.scanId
        ? beginFolderRepoScan(folderRepoScanKey(params.folderWorktree, params.scanId), signal)
        : null
      const stopSignal = scanHandle?.signal ?? signal
      const deadline = new AbortController()
      const scanSignal = stopSignal
        ? AbortSignal.any([stopSignal, deadline.signal])
        : deadline.signal
      let result: FolderNestedRepoScanResult | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      const scanFolder = async (): Promise<FolderNestedRepoScanResult> => {
        const { folderPath, settings } = await readSettings(
          params.folderWorktree,
          runtime,
          scanSignal
        )
        scanSignal.throwIfAborted()
        const maxDepth =
          !settings.scanEnabled || params.options?.maxDepth === undefined
            ? settings.maxDepth
            : normalized.maxDepth
        const repos: FolderNestedRepo[] = []
        result = {
          folderPath,
          repos,
          truncated: false,
          timedOut: false,
          stopped: false,
          durationMs: 0,
          maxDepth,
          maxRepos: normalized.maxRepos,
          settingsFingerprint: folderGitSettingsFingerprint(settings),
          settingsError: settings.invalid,
          autorefresh: settings.autorefresh,
          autofetch: settings.autofetch,
          autofetchPeriod: settings.autofetchPeriod
        }
        if (!settings.scanEnabled) {
          return result
        }
        const [extraRoots, ignoredAbsolute] = await Promise.all([
          resolveFolderGitScanRoots(folderPath, settings.scanRepositories, scanSignal),
          resolveFolderGitIgnoredRepositories(
            folderPath,
            settings.ignoredAbsoluteRepositories,
            scanSignal
          )
        ])
        const ignoredRepositories = [
          ...new Set([...settings.ignoredRelativeRepositories, ...ignoredAbsolute.relative])
        ]
        const ignoredRelativePaths = new Set(ignoredRepositories)
        const scan = await scanNestedRepos({
          path: folderPath,
          options: { ...normalized, maxDepth, timeoutMs: null },
          signal: scanSignal,
          ...(scanHandle
            ? { onProgress: (progressScan) => scanHandle.setReposFound(progressScan.repos.length) }
            : {}),
          extraRoots,
          ignoredFolders: settings.ignoredFolders,
          ignoredRepositories,
          vsCodeDepth: true,
          includeRootRepo: params.options?.includeRootRepo === true,
          onCandidate: async (repo) => {
            if (
              scanSignal.aborted ||
              !(await isNestedGitCheckout(repo.path)) ||
              scanSignal.aborted
            ) {
              return
            }
            const normalizedRelativePath =
              relative(folderPath, repo.path).split(sep).join('/') || FOLDER_ROOT_REPO_PATH
            if (ignoredRelativePaths.has(nestedRepoPathKey(normalizedRelativePath))) {
              return
            }
            if (ignoredAbsolute.absolute.size > 0) {
              const canonical = await realpath(repo.path).catch(() => null)
              if (scanSignal.aborted || (canonical && ignoredAbsolute.absolute.has(canonical))) {
                return
              }
            }
            repos.push({
              relativePath: normalizedRelativePath,
              displayName: repo.displayName,
              depth: repo.depth,
              branch: await readNestedGitBranch(repo.path)
            })
          }
        })
        result.truncated = scan.truncated
        scanHandle?.setReposFound(repos.length)
        const detection = {
          folderPath,
          maxRepos: scan.maxRepos,
          ignored: ignoredRelativePaths,
          ignoredAbsolute: ignoredAbsolute.absolute,
          signal: scanSignal
        }
        if (settings.detectWorktrees && !scanSignal.aborted) {
          const worktrees = await collectWorktreeRepos({
            ...detection,
            repos: result.repos,
            limit: settings.detectWorktreesLimit
          })
          result.repos = worktrees.repos
          result.truncated ||= worktrees.truncated
          scanHandle?.setReposFound(result.repos.length)
        }
        if (settings.detectSubmodules && !scanSignal.aborted) {
          const submodules = await collectSubmoduleRepos({
            ...detection,
            repos: result.repos,
            limit: settings.detectSubmodulesLimit
          })
          result.repos = submodules.repos
          result.truncated ||= submodules.truncated
        } else {
          result.repos = await markHasSubmodules(folderPath, result.repos, scanSignal)
        }
        result.repos = await dropUnlistedSubmoduleCheckouts({
          folderPath,
          repos: result.repos,
          signal: scanSignal
        })
        scanHandle?.setReposFound(result.repos.length)
        return {
          ...result,
          stopped: Boolean(stopSignal?.aborted),
          durationMs: Date.now() - startedAt
        }
      }
      try {
        const { timeoutMs } = normalized
        if (timeoutMs !== null) {
          timer = setTimeout(
            () => deadline.abort(new Error('Folder repository scan timed out')),
            timeoutMs
          )
        }
        scanSignal.throwIfAborted()
        return await waitForPromiseWithSignal(scanFolder(), scanSignal)
      } catch (error) {
        if (!isAbortSignalReason(scanSignal, error)) {
          throw error
        }
        const timedOut = scanSignal.reason === deadline.signal.reason && deadline.signal.aborted
        if (!result) {
          // Don't claim a verified root or settings before reading them.
          throw timedOut ? error : new Error('request_aborted')
        }
        return {
          ...result,
          repos: [...result.repos],
          timedOut,
          stopped: !timedOut,
          durationMs: Date.now() - startedAt
        }
      } finally {
        clearTimeout(timer)
        scanHandle?.finish()
      }
    }
  }),
  defineMethod({
    name: 'folderRepos.scanProgress',
    permission: 'workspace',
    params: FolderReposScanQuery,
    handler: async (params): Promise<FolderReposScanProgressResult> =>
      readFolderRepoScanProgress(folderRepoScanKey(params.folderWorktree, params.scanId))
  }),
  defineMethod({
    name: 'folderRepos.cancelScan',
    permission: 'workspace',
    params: FolderReposScanQuery,
    handler: async (params): Promise<{ cancelled: boolean }> => ({
      cancelled: cancelFolderRepoScan(folderRepoScanKey(params.folderWorktree, params.scanId))
    })
  })
]
