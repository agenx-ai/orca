import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type {
  FolderNestedRepoScanOptions,
  FolderNestedRepoScanResult,
  FolderReposScanProgressResult,
  FolderReposSettingsResult
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'

export const DEFAULT_FOLDER_REPOS_SCAN_TIMEOUT_MS = 15_000
const SCAN_PROGRESS_TIMEOUT_MS = 2_000
const SCAN_CANCEL_TIMEOUT_MS = 2_000

export function getFolderReposSettings(
  target: RuntimeClientTarget,
  folderWorktree: string,
  budget?: { timeoutMs: number; signal: AbortSignal }
): Promise<FolderReposSettingsResult> {
  return callRuntimeRpc<FolderReposSettingsResult>(
    target,
    'folderRepos.settings',
    { folderWorktree },
    budget ?? { timeoutMs: 5_000 }
  )
}

export function scanFolderNestedRepos(
  target: RuntimeClientTarget,
  folderWorktree: string,
  options: FolderNestedRepoScanOptions = {},
  scanId?: string,
  preflight?: { signal: AbortSignal; startScan: () => number }
): Promise<FolderNestedRepoScanResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_FOLDER_REPOS_SCAN_TIMEOUT_MS
  const scanOptions = {
    timeoutMs,
    ...(options.maxDepth === undefined ? {} : { maxDepth: options.maxDepth }),
    ...(options.maxRepos === undefined ? {} : { maxRepos: options.maxRepos }),
    ...(options.includeRootRepo === true ? { includeRootRepo: true } : {})
  }
  return callRuntimeRpc<FolderNestedRepoScanResult>(
    target,
    'folderRepos.scan',
    { folderWorktree, ...(scanId ? { scanId } : {}), options: scanOptions },
    {
      timeoutMs: timeoutMs + 5_000,
      ...(preflight && {
        signal: preflight.signal,
        beforeSend: () => {
          scanOptions.timeoutMs = preflight.startScan()
        }
      })
    }
  )
}

export function getFolderReposScanProgress(
  target: RuntimeClientTarget,
  folderWorktree: string,
  scanId: string
): Promise<FolderReposScanProgressResult> {
  return callRuntimeRpc<FolderReposScanProgressResult>(
    target,
    'folderRepos.scanProgress',
    { folderWorktree, scanId },
    { timeoutMs: SCAN_PROGRESS_TIMEOUT_MS }
  )
}

export function excludeFolderNestedRepo(
  target: RuntimeClientTarget,
  folderWorktree: string,
  relativePath: string
): Promise<{ relativePath: string }> {
  return callRuntimeRpc<{ relativePath: string }>(
    target,
    'folderRepos.exclude',
    { folderWorktree, relativePath },
    { timeoutMs: 10_000 }
  )
}

export function cancelFolderReposScan(
  target: RuntimeClientTarget,
  folderWorktree: string,
  scanId: string
): Promise<{ cancelled: boolean }> {
  return callRuntimeRpc<{ cancelled: boolean }>(
    target,
    'folderRepos.cancelScan',
    { folderWorktree, scanId },
    { timeoutMs: SCAN_CANCEL_TIMEOUT_MS }
  )
}
