import type {
  GitBlameResult,
  GitCommitLineDiffInput,
  GitCommitLineDiffResult
} from '../../../../../shared/git/blame/git-blame-types'
import { GIT_COMMIT_LINE_DIFF_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { GIT_BLAME_CAPABILITY } from '../../../../../shared/source-control/runtime/git-graph-capabilities'
import {
  resolveLocalWorktreePath,
  usesRuntimeGitRpc,
  type RuntimeGitContext
} from './runtime-git-client-context'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'
import { runtimeEnvironmentSupportsCapability } from '../../rpc/compatibility/runtime-capability-proof'

const UNAVAILABLE: GitBlameResult = { kind: 'unavailable' }

/** Blame is passive: older hosts and failed reads show nothing rather than an error. */
export async function getRuntimeGitBlame(
  context: RuntimeGitContext,
  filePath: string,
  knownHeadOid?: string,
  includeWorkingTree?: boolean
): Promise<GitBlameResult> {
  const target = context.target
  try {
    if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
      return await window.api.git.blame({
        worktreePath: resolveLocalWorktreePath(context),
        filePath,
        knownHeadOid,
        includeWorkingTree,
        connectionId: context.connectionId
      })
    }
    if (
      target.kind === 'environment' &&
      !(await runtimeEnvironmentSupportsCapability(target.environmentId, GIT_BLAME_CAPABILITY))
    ) {
      return UNAVAILABLE
    }
    return await callRuntimeRpc<GitBlameResult>(
      target,
      'git.blame',
      {
        worktree: toRuntimeWorktreeSelector(context.worktreeId),
        filePath,
        knownHeadOid,
        includeWorkingTree
      },
      // Large files with long history take seconds to blame.
      { timeoutMs: 120_000 }
    )
  } catch {
    return UNAVAILABLE
  }
}

const commitLineDiffs = new Map<string, Promise<GitCommitLineDiffResult>>()

/** Load only on demand; old hosts leave the line diff out of the hover. */
export async function getRuntimeGitCommitLineDiff(
  context: RuntimeGitContext,
  args: GitCommitLineDiffInput
): Promise<GitCommitLineDiffResult> {
  const { target, worktreeId } = context
  if (!worktreeId) {
    return null
  }
  try {
    if (
      target.kind === 'environment' &&
      !(await runtimeEnvironmentSupportsCapability(
        target.environmentId,
        GIT_COMMIT_LINE_DIFF_RUNTIME_CAPABILITY
      ))
    ) {
      return null
    }
    const key = JSON.stringify([target, worktreeId, args.oid, args.path, args.originalLine])
    const cached = commitLineDiffs.get(key)
    if (cached) {
      return await cached
    }
    const pending = callRuntimeRpc<GitCommitLineDiffResult>(target, 'git.commitLineDiff', {
      worktree: toRuntimeWorktreeSelector(worktreeId),
      ...args
    })
    commitLineDiffs.set(key, pending)
    if (commitLineDiffs.size > 256) {
      const [oldest] = commitLineDiffs.keys()
      commitLineDiffs.delete(oldest)
    }
    try {
      const result = await pending
      if (result === null && commitLineDiffs.get(key) === pending) {
        commitLineDiffs.delete(key)
      }
      return result
    } catch (error) {
      if (commitLineDiffs.get(key) === pending) {
        commitLineDiffs.delete(key)
      }
      throw error
    }
  } catch {
    return null
  }
}
