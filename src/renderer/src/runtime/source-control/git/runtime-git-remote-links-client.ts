import {
  resolveLocalWorktreePath,
  usesRuntimeGitRpc,
  type RuntimeGitContext
} from './runtime-git-client-context'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'

export async function getRuntimeGitRemoteFileUrl(
  context: RuntimeGitContext,
  args: { relativePath: string; line: number; endLine?: number }
): Promise<string | null> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.remoteFileUrl({
      worktreePath: resolveLocalWorktreePath(context),
      relativePath: args.relativePath,
      line: args.line,
      endLine: args.endLine,
      connectionId: context.connectionId
    })
  }
  return callRuntimeRpc<string | null>(
    target,
    'git.remoteFileUrl',
    {
      worktree: toRuntimeWorktreeSelector(context.worktreeId),
      relativePath: args.relativePath,
      line: args.line,
      endLine: args.endLine,
      // Only a click asks, a user act; the local twin is ungated.
      wakeWslDistro: true
    },
    { timeoutMs: 15_000 }
  )
}

export async function getRuntimeGitRemoteCommitUrl(
  context: RuntimeGitContext,
  args: { sha: string }
): Promise<string | null> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.remoteCommitUrl({
      worktreePath: resolveLocalWorktreePath(context),
      sha: args.sha,
      connectionId: context.connectionId
    })
  }
  return callRuntimeRpc<string | null>(
    target,
    'git.remoteCommitUrl',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), sha: args.sha, wakeWslDistro: true },
    { timeoutMs: 15_000 }
  )
}
