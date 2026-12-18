import { realpath } from 'node:fs/promises'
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
  dropUnlistedSubmoduleCheckouts
} from '../../../../project-groups/folder-nested-repos'
import {
  folderGitPathSegments,
  folderGitSettingsFingerprint
} from '../../../../project-groups/folder-git-settings'
import {
  FolderGitSettingsScopes,
  readFolderGitSettingsIdentity
} from '../../../../project-groups/folder-git-settings-scopes'
import { normalizeNestedRepoScanOptions } from '../../../../project-groups/nested-repo-scan-rules'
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
): Promise<FolderReposSettingsResult> {
  const folderPath = await resolveFolderPath(folderWorktree, runtime, signal)
  return { folderPath, ...(await readFolderGitSettingsIdentity(folderPath, signal)) }
}

function repoSegments(relativePath: string): string[] {
  return relativePath === FOLDER_ROOT_REPO_PATH ? [] : relativePath.split('/')
}

export const FOLDER_REPO_METHODS = [
  defineMethod({
    name: 'folderRepos.settings',
    permission: 'workspace',
    share: 'not-shared',
    params: FolderReposSettings,
    handler: async (params, { runtime, signal }): Promise<FolderReposSettingsResult> =>
      waitForPromiseWithSignal(readSettings(params.folderWorktree, runtime, signal), signal)
  }),
  defineMethod({
    name: 'folderRepos.exclude',
    permission: 'workspace',
    share: 'not-shared',
    params: FolderReposExclude,
    handler: async (params, { runtime }): Promise<{ relativePath: string }> => {
      const folderPath = await resolveFolderPath(params.folderWorktree, runtime)
      return { relativePath: await addFolderIgnoredRepository(folderPath, params.relativePath) }
    }
  }),
  defineMethod({
    name: 'folderRepos.scan',
    permission: 'workspace',
    share: 'not-shared',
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
        const folderPath = await resolveFolderPath(params.folderWorktree, runtime, scanSignal)
        const scopes = new FolderGitSettingsScopes(folderPath, scanSignal)
        const { settings } = await scopes.get([])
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
          settingsFingerprint: `partial:${folderGitSettingsFingerprint(settings)}`,
          settingsError: settings.invalid,
          autorefresh: settings.autorefresh,
          autofetch: settings.autofetch,
          autofetchPeriod: settings.autofetchPeriod
        }
        const finish = (scanResult: FolderNestedRepoScanResult): FolderNestedRepoScanResult => {
          scanSignal.throwIfAborted()
          const { fingerprint, error } = scopes.finishScan()
          return {
            ...scanResult,
            settingsFingerprint: fingerprint,
            settingsError: error,
            durationMs: Date.now() - startedAt
          }
        }
        if (!settings.scanEnabled) {
          return finish(result)
        }
        const withRefreshSettings = async (repo: FolderNestedRepo): Promise<FolderNestedRepo> =>
          repo.refreshSettings
            ? repo
            : {
                ...repo,
                refreshSettings: await scopes.refreshSettings(repoSegments(repo.relativePath))
              }
        const scan = await scanNestedRepos({
          path: folderPath,
          options: { ...normalized, maxDepth, timeoutMs: null },
          signal: scanSignal,
          ...(scanHandle
            ? { onProgress: (progressScan) => scanHandle.setReposFound(progressScan.repos.length) }
            : {}),
          folderSettings: scopes,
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
            const segments = folderGitPathSegments(folderPath, repo.path)
            if (!segments) {
              return
            }
            repos.push(
              await withRefreshSettings({
                relativePath: segments.join('/') || FOLDER_ROOT_REPO_PATH,
                displayName: repo.displayName,
                depth: repo.depth,
                branch: await readNestedGitBranch(repo.path)
              })
            )
          }
        })
        result.truncated = scan.truncated
        scanHandle?.setReposFound(repos.length)
        const detection = {
          folderPath,
          maxRepos: scan.maxRepos,
          includesRepo: (relativePath: string) => scopes.includesRepo(repoSegments(relativePath)),
          signal: scanSignal
        }
        const worktrees = await collectWorktreeRepos({
          ...detection,
          repos: result.repos,
          limitFor: async (relativePath) => {
            const { settings: parent } = await scopes.get(repoSegments(relativePath))
            return parent.detectWorktrees ? parent.detectWorktreesLimit : null
          }
        })
        result.repos = await Promise.all(worktrees.repos.map(withRefreshSettings))
        result.truncated ||= worktrees.truncated
        scanHandle?.setReposFound(result.repos.length)
        const submodules = await collectSubmoduleRepos({
          ...detection,
          repos: result.repos,
          limitFor: async (relativePath) => {
            const { settings: parent } = await scopes.get(repoSegments(relativePath))
            return parent.detectSubmodules ? parent.detectSubmodulesLimit : null
          }
        })
        result.truncated ||= submodules.truncated
        const finalRepos = await dropUnlistedSubmoduleCheckouts({
          folderPath,
          repos: submodules.repos,
          signal: scanSignal
        })
        result.repos = await Promise.all(finalRepos.map(withRefreshSettings))
        scanHandle?.setReposFound(result.repos.length)
        return finish(result)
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
    share: 'not-shared',
    params: FolderReposScanQuery,
    handler: async (params): Promise<FolderReposScanProgressResult> =>
      readFolderRepoScanProgress(folderRepoScanKey(params.folderWorktree, params.scanId))
  }),
  defineMethod({
    name: 'folderRepos.cancelScan',
    permission: 'workspace',
    share: 'not-shared',
    params: FolderReposScanQuery,
    handler: async (params): Promise<{ cancelled: boolean }> => ({
      cancelled: cancelFolderRepoScan(folderRepoScanKey(params.folderWorktree, params.scanId))
    })
  })
]
