import type {
  GitBranchCompareResult,
  GitCommitCompareResult,
  GitDiffResult,
  GitRefWorkingTreeChanges,
  GitRefWorkingTreeDiffResult
} from '../../../../../shared/git/diff/git-diff-compare-types'
import {
  FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY,
  GIT_REF_WORKING_TREE_COMPARE_RUNTIME_CAPABILITY,
  GIT_VIEW_UPDATE_REQUIRED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { assertRuntimeGitCapability } from './runtime-git-commit-actions-client'
import {
  resolveLocalWorktreePath,
  usesRuntimeGitRpc,
  type RuntimeGitContext
} from './runtime-git-client-context'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '../../rpc/calls/runtime-rpc-result'
import { GIT_DIFF_TOO_LARGE_CODE } from '../../../../../shared/git/diff/git-diff-transport-budget'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'
import {
  getGitDiffEncodingOptions,
  type GitDiffEncodingOptions
} from '../../../../../shared/git/diff/git-diff-encoding'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'

export function gitDiffEncodingFromSettings(
  settings: Pick<GlobalSettings, 'diffFileEncoding' | 'diffGuessFileEncoding'> | null | undefined
): GitDiffEncodingOptions {
  return getGitDiffEncodingOptions(settings?.diffFileEncoding, settings?.diffGuessFileEncoding)
}

type GitDiffReadOptions = {
  /** Showing a diff tab or its Retry may start a stopped WSL distro. */
  wakeWslDistro?: boolean
  encoding?: GitDiffEncodingOptions
}

function localWakeArgs(
  context: RuntimeGitContext,
  options: GitDiffReadOptions | undefined
): { wakeWslDistro?: true } {
  return options?.wakeWslDistro && !context.connectionId ? { wakeWslDistro: true } : {}
}

function rpcWakeArgs(options: GitDiffReadOptions | undefined): { wakeWslDistro?: true } {
  return options?.wakeWslDistro ? { wakeWslDistro: true } : {}
}

function encodingArgs(options: GitDiffReadOptions | undefined): {
  encoding?: GitDiffEncodingOptions
} {
  return options?.encoding ? { encoding: options.encoding } : {}
}

const TOO_LARGE_FOR_CONNECTION: GitDiffResult = {
  kind: 'binary',
  originalContent: '',
  modifiedContent: '',
  originalIsBinary: true,
  modifiedIsBinary: true,
  tooLarge: true,
  tooLargeForConnection: true
}

// Why: a remote host refuses a diff past its reply budget; that is a render mode, like the local read cap, not a failure.
async function orTooLargeForConnection(read: Promise<GitDiffResult>): Promise<GitDiffResult> {
  try {
    return await read
  } catch (error) {
    if (error instanceof RuntimeRpcCallError && error.code === GIT_DIFF_TOO_LARGE_CODE) {
      return TOO_LARGE_FOR_CONNECTION
    }
    throw error
  }
}

export async function getRuntimeGitDiff(
  context: RuntimeGitContext,
  args: { filePath: string; staged: boolean; compareAgainstHead?: boolean; oldPath?: string },
  options?: GitDiffReadOptions & { taskFolderWorktreeId?: string }
): Promise<GitDiffResult> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return orTooLargeForConnection(
      window.api.git.diff({
        worktreePath: resolveLocalWorktreePath(context),
        filePath: args.filePath,
        staged: args.staged,
        compareAgainstHead: args.compareAgainstHead,
        ...(args.oldPath ? { oldPath: args.oldPath } : {}),
        connectionId: context.connectionId,
        ...(options?.taskFolderWorktreeId
          ? { taskFolderWorktreeId: options.taskFolderWorktreeId }
          : {}),
        ...encodingArgs(options),
        ...localWakeArgs(context, options)
      })
    )
  }
  return orTooLargeForConnection(
    callRuntimeRpc<GitDiffResult>(
      target,
      'git.diff',
      {
        worktree: toRuntimeWorktreeSelector(context.worktreeId),
        ...args,
        ...encodingArgs(options),
        ...rpcWakeArgs(options)
      },
      { timeoutMs: 15_000 }
    )
  )
}

export async function getRuntimeGitBranchCompare(
  context: RuntimeGitContext,
  baseRef: string,
  admissionTier: 'interactive' | 'background' = 'interactive',
  headRef?: string
): Promise<GitBranchCompareResult> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.branchCompare({
      worktreePath: resolveLocalWorktreePath(context),
      baseRef,
      connectionId: context.connectionId,
      admissionTier,
      ...(headRef === undefined ? {} : { headRef })
    })
  }
  // Older hosts drop headRef and compare HEAD, so the request is bound to a host proven to read it.
  const pinned =
    headRef === undefined
      ? {}
      : await assertRuntimeGitCapability(
          context,
          FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY,
          GIT_VIEW_UPDATE_REQUIRED_MESSAGE
        )
  return callRuntimeRpc<GitBranchCompareResult>(
    target,
    'git.branchCompare',
    {
      worktree: toRuntimeWorktreeSelector(context.worktreeId),
      baseRef,
      admissionTier,
      ...(headRef === undefined ? {} : { headRef })
    },
    { timeoutMs: 15_000, ...pinned }
  )
}

export async function getRuntimeGitCommitCompare(
  context: RuntimeGitContext,
  commitId: string
): Promise<GitCommitCompareResult> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.commitCompare({
      worktreePath: resolveLocalWorktreePath(context),
      commitId,
      connectionId: context.connectionId
    })
  }
  return callRuntimeRpc<GitCommitCompareResult>(
    target,
    'git.commitCompare',
    // Only opening a commit asks, a user act; the local twin is ungated.
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), commitId, wakeWslDistro: true },
    { timeoutMs: 15_000 }
  )
}

export async function getRuntimeGitBranchDiff(
  context: RuntimeGitContext,
  args: {
    compare: { baseRef: string; baseOid: string; headOid: string; mergeBase: string }
    filePath: string
    oldPath?: string
  },
  options?: GitDiffReadOptions
): Promise<GitDiffResult> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return orTooLargeForConnection(
      window.api.git.branchDiff({
        worktreePath: resolveLocalWorktreePath(context),
        compare: args.compare,
        filePath: args.filePath,
        oldPath: args.oldPath,
        connectionId: context.connectionId,
        ...encodingArgs(options),
        ...localWakeArgs(context, options)
      })
    )
  }
  return orTooLargeForConnection(
    callRuntimeRpc<GitDiffResult>(
      target,
      'git.branchDiff',
      {
        worktree: toRuntimeWorktreeSelector(context.worktreeId),
        ...args,
        ...encodingArgs(options),
        ...rpcWakeArgs(options)
      },
      { timeoutMs: 15_000 }
    )
  )
}

export async function getRuntimeGitCommitDiff(
  context: RuntimeGitContext,
  args: {
    commitOid: string
    parentOid?: string | null
    filePath: string
    oldPath?: string
  },
  options?: GitDiffReadOptions
): Promise<GitDiffResult> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return orTooLargeForConnection(
      window.api.git.commitDiff({
        worktreePath: resolveLocalWorktreePath(context),
        commitOid: args.commitOid,
        parentOid: args.parentOid,
        filePath: args.filePath,
        oldPath: args.oldPath,
        connectionId: context.connectionId,
        ...encodingArgs(options),
        ...localWakeArgs(context, options)
      })
    )
  }
  return orTooLargeForConnection(
    callRuntimeRpc<GitDiffResult>(
      target,
      'git.commitDiff',
      {
        worktree: toRuntimeWorktreeSelector(context.worktreeId),
        ...args,
        ...encodingArgs(options),
        ...rpcWakeArgs(options)
      },
      { timeoutMs: 15_000 }
    )
  )
}

/** Older hosts lack the ref ↔ working tree RPCs, so refuse before sending instead. */
async function callRuntimeGitRefWorkingTree<TResult>(
  context: RuntimeGitContext,
  method: string,
  params: Record<string, unknown>
): Promise<TResult> {
  if (!context.worktreeId) {
    throw new Error('Missing worktree selector')
  }
  const pinned = await assertRuntimeGitCapability(
    context,
    GIT_REF_WORKING_TREE_COMPARE_RUNTIME_CAPABILITY,
    GIT_VIEW_UPDATE_REQUIRED_MESSAGE
  )
  return callRuntimeRpc<TResult>(
    context.target,
    method,
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), ...params },
    { timeoutMs: 30_000, ...pinned }
  )
}

/**
 * Files that differ between `ref` and the working tree, with the commit `ref` named when listed. A remote
 * host answers a list past its reply budget with `tooLarge` and no entries.
 */
export function getRuntimeGitRefWorkingTreeChanges(
  context: RuntimeGitContext,
  ref: string,
  options?: Pick<GitDiffReadOptions, 'wakeWslDistro'>
): Promise<GitRefWorkingTreeChanges> {
  return callRuntimeGitRefWorkingTree(context, 'git.refWorkingTreeChanges', {
    ref,
    ...rpcWakeArgs(options)
  })
}

/** Left: `oldPath ?? filePath` at `commitOid`; right: the working-tree file. */
export async function getRuntimeGitRefWorkingTreeDiff(
  context: RuntimeGitContext,
  args: { commitOid: string; filePath: string; oldPath?: string },
  options?: Pick<GitDiffReadOptions, 'wakeWslDistro'>
): Promise<GitRefWorkingTreeDiffResult> {
  try {
    return await callRuntimeGitRefWorkingTree<GitRefWorkingTreeDiffResult>(
      context,
      'git.refWorkingTreeDiff',
      {
        commitOid: args.commitOid,
        filePath: args.filePath,
        ...(args.oldPath ? { oldPath: args.oldPath } : {}),
        ...rpcWakeArgs(options)
      }
    )
  } catch (error) {
    if (error instanceof RuntimeRpcCallError && error.code === GIT_DIFF_TOO_LARGE_CODE) {
      return { ...TOO_LARGE_FOR_CONNECTION, workingTreeEditable: false }
    }
    throw error
  }
}
