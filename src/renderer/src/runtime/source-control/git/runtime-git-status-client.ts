import type {
  GitHistoryItemRef,
  GitHistoryOptions,
  GitHistoryResult
} from '../../../../../shared/git/history/git-history-types'
import { getFixedGitHistoryRange } from '../../../../../shared/git/history/git-history-revisions'
import type { GitMutationInFlight } from '../../../../../shared/git/commands/git-mutation-in-flight'
import type {
  GitConflictOperation,
  GitStagingArea,
  GitStatusResult
} from '../../../../../shared/git/status/git-status-types'
import type { WorktreeAtRiskLocalFiles } from '../../../../../shared/worktree/removal/at-risk-local-files'
import {
  resolveLocalWorktreePath,
  usesRuntimeGitRpc,
  type RuntimeGitContext
} from './runtime-git-client-context'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'
import { assertRuntimeGitCapability } from './runtime-git-commit-actions-client'
import { gateRuntimeGitHistoryAuthorExact } from './runtime-git-history-author'
import { GIT_READ_TIMEOUT_MS } from '../../../../../shared/git/commands/git-command-timeout'
import {
  GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY,
  GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY,
  GIT_VIEW_UPDATE_REQUIRED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'

export async function getRuntimeGitStatus(
  context: RuntimeGitContext,
  options?: {
    admissionTier?: 'interactive' | 'status' | 'background'
    includeIgnored?: boolean
    includeLineStats?: boolean
    bypassEffectiveUpstreamNegativeCache?: boolean
    reuseLineStats?: boolean
    branchLineTotalMergeBase?: string
    signal?: AbortSignal
    /** A user act that may start a stopped WSL distro; local status only. */
    wakeWslDistro?: boolean
  }
): Promise<GitStatusResult> {
  const target = context.target
  const includeIgnoredArgs = options?.includeIgnored ? { includeIgnored: true } : {}
  const admissionTierArgs = options?.admissionTier ? { admissionTier: options.admissionTier } : {}
  const includeLineStatsArgs =
    options?.includeLineStats === false ? { includeLineStats: false } : {}
  const upstreamCacheBypassArgs = options?.bypassEffectiveUpstreamNegativeCache
    ? { bypassEffectiveUpstreamNegativeCache: true }
    : {}
  const lineStatsReuseArgs = options?.reuseLineStats ? { reuseLineStats: true } : {}
  const branchLineTotalArgs = options?.branchLineTotalMergeBase
    ? { branchLineTotalMergeBase: options.branchLineTotalMergeBase }
    : {}
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return callLocalGitStatus(
      {
        worktreePath: resolveLocalWorktreePath(context),
        connectionId: context.connectionId,
        ...admissionTierArgs,
        ...includeIgnoredArgs,
        ...includeLineStatsArgs,
        ...upstreamCacheBypassArgs,
        ...lineStatsReuseArgs,
        ...branchLineTotalArgs,
        ...(options?.wakeWslDistro && !context.connectionId ? { wakeWslDistro: true } : {})
      },
      options?.signal
    )
  }
  return callRuntimeRpc<GitStatusResult>(
    target,
    'git.status',
    {
      worktree: toRuntimeWorktreeSelector(context.worktreeId),
      ...admissionTierArgs,
      ...includeIgnoredArgs,
      ...includeLineStatsArgs,
      ...upstreamCacheBypassArgs,
      ...lineStatsReuseArgs,
      ...branchLineTotalArgs
    },
    {
      timeoutMs: 15_000,
      // Why: idle safety refreshes stay pooled; activity refreshes need cancellation.
      ...(options?.reuseLineStats ? {} : { signal: options?.signal })
    }
  )
}

export async function setRuntimeGitStatusUpstreamRefWatch(
  context: RuntimeGitContext,
  args: { executionHostId: string; branch?: string; upstreamName?: string }
): Promise<void> {
  if (usesRuntimeGitRpc(context) || !context.worktreeId) {
    return
  }
  await window.api.git.setStatusUpstreamRefWatch({
    worktreeId: context.worktreeId,
    worktreePath: resolveLocalWorktreePath(context),
    executionHostId: args.executionHostId,
    ...(context.connectionId ? { connectionId: context.connectionId } : {}),
    ...(args.branch ? { branch: args.branch } : {}),
    ...(args.upstreamName ? { upstreamName: args.upstreamName } : {})
  })
}

let nextGitStatusRequestToken = 0

function createGitRequestAbortError(): Error {
  const error = new Error('Git request aborted')
  error.name = 'AbortError'
  return error
}

async function callLocalGitStatus(
  args: Parameters<Window['api']['git']['status']>[0],
  signal?: AbortSignal
): Promise<GitStatusResult> {
  if (!signal) {
    return window.api.git.status(args)
  }
  if (signal.aborted) {
    throw createGitRequestAbortError()
  }
  const requestToken = `git-status-${Date.now()}-${++nextGitStatusRequestToken}`
  const cancel = (): void => {
    void window.api.git.cancelStatus({ requestToken }).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const status = await window.api.git.status({ ...args, requestToken })
    // Why: best-effort cancellation must not publish a late result as fresh.
    if (signal.aborted) {
      throw createGitRequestAbortError()
    }
    return status
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

export async function getRuntimeGitSubmoduleStatus(
  context: RuntimeGitContext,
  submodulePath: string,
  area: GitStagingArea = 'unstaged'
): Promise<GitStatusResult> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.submoduleStatus({
      worktreePath: resolveLocalWorktreePath(context),
      submodulePath,
      connectionId: context.connectionId,
      area
    })
  }
  return callRuntimeRpc<GitStatusResult>(
    target,
    'git.submoduleStatus',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), submodulePath, area },
    { timeoutMs: 15_000 }
  )
}

export async function getRuntimeGitIgnoredPaths(
  context: RuntimeGitContext,
  paths: string[]
): Promise<string[]> {
  const target = context.target
  if (paths.length === 0) {
    return []
  }
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.checkIgnored({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId,
      paths
    })
  }
  return callRuntimeRpc<string[]>(
    target,
    'git.checkIgnored',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), paths },
    { timeoutMs: 15_000 }
  )
}

export async function getRuntimeWorktreeAtRiskLocalFiles(
  context: RuntimeGitContext,
  signal?: AbortSignal
): Promise<WorktreeAtRiskLocalFiles> {
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    const args = {
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId
    }
    return signal ? callLocalAtRiskLocalFiles(args, signal) : window.api.git.atRiskLocalFiles(args)
  }
  return callRuntimeRpc<WorktreeAtRiskLocalFiles>(
    context.target,
    'git.atRiskLocalFiles',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId) },
    { timeoutMs: 15_000, ...(signal ? { signal } : {}) }
  )
}

let nextAtRiskLocalFilesRequestToken = 0

async function callLocalAtRiskLocalFiles(
  args: { worktreePath: string; connectionId?: string },
  signal: AbortSignal
): Promise<WorktreeAtRiskLocalFiles> {
  if (signal.aborted) {
    throw createGitRequestAbortError()
  }
  const requestToken = `git-at-risk-${Date.now()}-${++nextAtRiskLocalFilesRequestToken}`
  // Why: a closed preview must stop main's queued git ls-files and file comparisons, not just drop the result.
  const cancel = (): void => {
    void window.api.git.cancelAtRiskLocalFiles({ requestToken }).catch(() => {})
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const files = await window.api.git.atRiskLocalFiles({ ...args, requestToken })
    if (signal.aborted) {
      throw createGitRequestAbortError()
    }
    return files
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

export async function getRuntimeGitRefs(
  context: RuntimeGitContext,
  query?: string
): Promise<GitHistoryItemRef[]> {
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.refs({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId,
      query
    })
  }
  return callRuntimeRpc(
    context.target,
    'git.refs',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), query },
    { timeoutMs: 15_000 }
  )
}

// A filter can walk the whole history before a page fills; outlast the host's Git read timeout.
const FILTERED_HISTORY_TIMEOUT_MS = GIT_READ_TIMEOUT_MS + 10_000

// `wakeWslDistro` is only for a local, user-initiated Refresh.
export async function getRuntimeGitHistory(
  context: RuntimeGitContext,
  { wakeWslDistro, ...options }: GitHistoryOptions & { wakeWslDistro?: boolean } = {}
): Promise<GitHistoryResult> {
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.history({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId,
      ...options,
      ...(wakeWslDistro && !context.connectionId ? { wakeWslDistro: true } : {})
    })
  }
  const filtered =
    options.path !== undefined || options.follow !== undefined || options.author !== undefined
  const capability = getFixedGitHistoryRange(options)
    ? GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY
    : GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY
  const pinned =
    filtered || capability === GIT_HISTORY_REF_RANGE_RUNTIME_CAPABILITY
      ? await assertRuntimeGitCapability(context, capability, GIT_VIEW_UPDATE_REQUIRED_MESSAGE)
      : {}
  const params = await gateRuntimeGitHistoryAuthorExact(context.target, options)
  return callRuntimeRpc<GitHistoryResult>(
    context.target,
    'git.history',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), ...params },
    { timeoutMs: filtered ? FILTERED_HISTORY_TIMEOUT_MS : 15_000, ...pinned }
  )
}

export async function getRuntimeGitConflictOperation(
  context: RuntimeGitContext,
  options?: { background?: boolean }
): Promise<GitConflictOperation> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.conflictOperation({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId
    })
  }
  return callRuntimeRpc<GitConflictOperation>(
    target,
    'git.conflictOperation',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId) },
    { timeoutMs: 15_000, background: options?.background }
  )
}

export async function getRuntimeGitMutationInFlight(
  context: RuntimeGitContext
): Promise<GitMutationInFlight> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.mutationInFlight({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId
    })
  }
  return callRuntimeRpc<GitMutationInFlight>(
    target,
    'git.mutationInFlight',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId) },
    { timeoutMs: 15_000 }
  )
}
