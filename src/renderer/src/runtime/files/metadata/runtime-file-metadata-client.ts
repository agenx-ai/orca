import type { MarkdownDocument } from '../../../../../shared/file-listing/file-document'
import type { RuntimeFileOperationArgs } from '../runtime-file-client-types'
import {
  assertLocalFilesystemFallbackAllowed,
  getRelativePathInsideWorktree,
  getRemoteFileArgs,
  localAccess
} from '../runtime-file-routing'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'
import type { LocalFileAccess } from '../../../../../shared/file-access/local-file-access'
import {
  isWslUncPath,
  resolveWslRepoWorktreeBasePath
} from '../../../../../shared/file-access/wsl-paths'
import {
  isQuickOpenDirectAbsolutePath,
  isQuickOpenHomePath
} from '../../../../../shared/quick-open/quick-open-query-target'
import { isWslDistroNotRunningRefusal } from '../../../../../shared/remote-runtime/wsl-hosts/wsl-distro-not-running-refusal'
import { FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { runtimeEnvironmentSupportsCapabilities } from '../../rpc/compatibility/runtime-capability-proof'
import { joinPath } from '@/lib/path'

export async function listRuntimeMarkdownDocuments(
  context: RuntimeFileOperationArgs,
  rootPath: string
): Promise<MarkdownDocument[]> {
  const target = context.target
  if (target.kind !== 'environment' || !context.worktreeId) {
    return window.api.fs.listMarkdownDocuments({
      rootPath,
      connectionId: context.connectionId
    })
  }
  return callRuntimeRpc<MarkdownDocument[]>(
    target,
    'files.listMarkdownDocuments',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId) },
    { timeoutMs: 15_000 }
  )
}

export async function statRuntimePath(
  context: RuntimeFileOperationArgs,
  absolutePath: string,
  access?: LocalFileAccess,
  /** `wakeWslDistro`: local stats only. `allowOutsideWorkspace`: remote stats gated on server capability. */
  options: { wakeWslDistro?: boolean; allowOutsideWorkspace?: boolean } = {}
): Promise<{ size: number; isDirectory: boolean; mtime: number; resolvedPath?: string }> {
  const target = context.target
  if (target.kind === 'environment' && context.worktreeId && options.allowOutsideWorkspace) {
    const [supportsOutside] = await runtimeEnvironmentSupportsCapabilities(
      target.environmentId,
      [FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY],
      undefined,
      [FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY]
    ).catch(() => [false])
    if (!supportsOutside) {
      throw new Error('Remote host does not support stat outside workspace')
    }
    return callRuntimeRpc<{
      size: number
      isDirectory: boolean
      mtime: number
      resolvedPath?: string
    }>(
      target,
      'files.stat',
      {
        worktree: toRuntimeWorktreeSelector(context.worktreeId),
        relativePath: absolutePath,
        allowOutsideWorkspace: true
      },
      { timeoutMs: 15_000 }
    )
  }
  const remoteArgs = getRemoteFileArgs(context, absolutePath)
  if (!remoteArgs) {
    assertLocalFilesystemFallbackAllowed(context)
    return window.api.fs.stat({
      filePath: absolutePath,
      connectionId: context.connectionId,
      ...localAccess(context.connectionId, access),
      ...(options.wakeWslDistro && !context.connectionId ? { wakeWslDistro: true } : {})
    })
  }
  return callRuntimeRpc<{
    size: number
    isDirectory: boolean
    mtime: number
    resolvedPath?: string
  }>(
    remoteArgs.target,
    'files.stat',
    { worktree: remoteArgs.worktreeSelector, relativePath: remoteArgs.relativePath },
    { timeoutMs: 15_000 }
  )
}

export type QuickOpenDirectPathStatResult =
  | { status: 'file'; resolvedPath?: string }
  | { status: 'not-file' }
  | { status: 'unsupported-outside-workspace' }
  | { status: 'wsl-distro-not-running' }

/** Stat a Quick Open direct-path candidate (workspace-relative, absolute, or `~`). Old orcad only stats inside the workspace. */
export async function statQuickOpenDirectPath(
  context: RuntimeFileOperationArgs,
  rawPath: string,
  options: { signal?: AbortSignal; userNamedAccess?: LocalFileAccess } = {}
): Promise<QuickOpenDirectPathStatResult> {
  const { signal, userNamedAccess } = options
  const isDirectAbsolute = isQuickOpenDirectAbsolutePath(rawPath)
  const target = context.target

  if (target.kind === 'environment' && context.worktreeId) {
    const worktreeSelector = toRuntimeWorktreeSelector(context.worktreeId)
    if (!isDirectAbsolute) {
      return statRemoteCandidate(target, worktreeSelector, rawPath, false, signal)
    }
    const insideRelative = isQuickOpenHomePath(rawPath)
      ? null
      : getRelativePathInsideWorktree(context.worktreePath, rawPath)
    if (insideRelative !== null) {
      return statRemoteCandidate(target, worktreeSelector, insideRelative, false, signal)
    }
    const [supportsOutside] = await runtimeEnvironmentSupportsCapabilities(
      target.environmentId,
      [FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY],
      undefined,
      [FILES_STAT_OUTSIDE_WORKSPACE_RUNTIME_CAPABILITY]
    ).catch(() => [false])
    if (!supportsOutside) {
      return { status: 'unsupported-outside-workspace' }
    }
    return statRemoteCandidate(target, worktreeSelector, rawPath, true, signal)
  }

  if (context.connectionId) {
    // SSH-direct workspaces have no stat served here; show the direct path so Enter routes and validates it on the host.
    return isDirectAbsolute ? { status: 'unsupported-outside-workspace' } : { status: 'not-file' }
  }
  if (isQuickOpenHomePath(rawPath) && context.worktreePath && isWslUncPath(context.worktreePath)) {
    // Never expand `~` against the Windows host homedir for a WSL workspace.
    return { status: 'not-file' }
  }
  const filePath = isDirectAbsolute
    ? !isQuickOpenHomePath(rawPath) &&
      context.worktreePath &&
      window.api.platform?.get().platform === 'win32'
      ? resolveWslRepoWorktreeBasePath(context.worktreePath, rawPath)
      : rawPath
    : context.worktreePath
      ? joinPath(context.worktreePath, rawPath)
      : null
  if (!filePath) {
    return { status: 'not-file' }
  }
  try {
    const result = await window.api.fs.stat({
      filePath,
      ...(isDirectAbsolute && userNamedAccess ? { access: userNamedAccess } : {}),
      wakeWslDistro: false
    })
    return result.isDirectory
      ? { status: 'not-file' }
      : { status: 'file', ...(result.resolvedPath ? { resolvedPath: result.resolvedPath } : {}) }
  } catch (error) {
    if (isWslDistroNotRunningRefusal(error)) {
      return { status: 'wsl-distro-not-running' }
    }
    return { status: 'not-file' }
  }
}

async function statRemoteCandidate(
  target: Extract<RuntimeFileOperationArgs['target'], { kind: 'environment' }>,
  worktreeSelector: string,
  relativePath: string,
  allowOutsideWorkspace: boolean,
  signal?: AbortSignal
): Promise<QuickOpenDirectPathStatResult> {
  try {
    const result = await callRuntimeRpc<{
      size: number
      isDirectory: boolean
      mtime: number
      resolvedPath?: string
    }>(
      target,
      'files.stat',
      {
        worktree: worktreeSelector,
        relativePath,
        ...(allowOutsideWorkspace ? { allowOutsideWorkspace: true } : {})
      },
      { timeoutMs: 5_000, ...(signal === undefined ? {} : { signal }) }
    )
    return result.isDirectory
      ? { status: 'not-file' }
      : { status: 'file', ...(result.resolvedPath ? { resolvedPath: result.resolvedPath } : {}) }
  } catch {
    return { status: 'not-file' }
  }
}

export function isMissingRuntimePathError(error: unknown): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
  return (
    message.includes('enoent') ||
    message.includes('not found') ||
    message.includes('no such file') ||
    // Old hosts’ full ENOTDIR errno means absence like ENOENT; do not mistake a filename beginning enotdir for an error.
    message.includes('enotdir: not a directory')
  )
}

export async function runtimePathExists(
  context: RuntimeFileOperationArgs,
  absolutePath: string,
  expectedEnvironmentPairingRevision?: number
): Promise<boolean> {
  const remoteArgs = getRemoteFileArgs(context, absolutePath)
  if (!remoteArgs) {
    assertLocalFilesystemFallbackAllowed(context)
    return window.api.fs.pathExists({
      filePath: absolutePath,
      connectionId: context.connectionId
    })
  }

  try {
    await callRuntimeRpc(
      remoteArgs.target,
      'files.stat',
      { worktree: remoteArgs.worktreeSelector, relativePath: remoteArgs.relativePath },
      { timeoutMs: 15_000, expectedEnvironmentPairingRevision }
    )
    return true
  } catch (err) {
    if (isMissingRuntimePathError(err)) {
      return false
    }
    throw err
  }
}
