import type {
  GitBlameResult,
  GitCommitLineDiffInput,
  GitCommitLineDiffResult
} from '../../../../../shared/git/blame/git-blame-types'
import {
  GIT_BLAME_REVISION_RUNTIME_CAPABILITY,
  GIT_COMMIT_LINE_DIFF_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { GIT_BLAME_CAPABILITY } from '../../../../../shared/source-control/runtime/git-graph-capabilities'
import {
  resolveLocalWorktreePath,
  usesRuntimeGitRpc,
  type RuntimeGitContext
} from './runtime-git-client-context'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'
import { runtimeEnvironmentSupportsCapability } from '../../rpc/compatibility/runtime-capability-proof'
import {
  assertRuntimeGitCapability,
  probeRuntimeGitCapability
} from './runtime-git-commit-actions-client'

const UNAVAILABLE: GitBlameResult = { kind: 'unavailable' }

/** Older hosts strip `revision` and would blame HEAD; the pins bind the send to the host that proved it. */
function proveRevisionBlame(
  context: RuntimeGitContext
): ReturnType<typeof assertRuntimeGitCapability> {
  return assertRuntimeGitCapability(
    context,
    GIT_BLAME_REVISION_RUNTIME_CAPABILITY,
    'This host cannot blame at a revision.'
  )
}

/**
 * Whether the file's host can blame at a revision: true if supported, false if the host answered
 * without the capability, or null when the host could not be reached.
 */
export async function supportsRuntimeGitRevisionBlame(
  context: RuntimeGitContext
): Promise<boolean | null> {
  return probeRuntimeGitCapability(context.target, GIT_BLAME_REVISION_RUNTIME_CAPABILITY)
}

/**
 * Blame is passive: older hosts and failed reads show nothing rather than an error. With
 * `revision`, `filePath` is the repo-relative path at that commit.
 */
export async function getRuntimeGitBlame(
  context: RuntimeGitContext,
  filePath: string,
  knownHeadOid?: string,
  includeWorkingTree?: boolean,
  revision?: string
): Promise<GitBlameResult> {
  const target = context.target
  try {
    const pinned = revision ? await proveRevisionBlame(context) : {}
    if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
      return await window.api.git.blame({
        worktreePath: resolveLocalWorktreePath(context),
        filePath,
        knownHeadOid,
        includeWorkingTree,
        revision,
        connectionId: context.connectionId
      })
    }
    if (
      !revision &&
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
        includeWorkingTree,
        revision
      },
      // Large files with long history take seconds to blame.
      { timeoutMs: 120_000, ...pinned }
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
  try {
    const useIpc = !usesRuntimeGitRpc(context) || !worktreeId
    if (
      !useIpc &&
      target.kind === 'environment' &&
      !(await runtimeEnvironmentSupportsCapability(
        target.environmentId,
        GIT_COMMIT_LINE_DIFF_RUNTIME_CAPABILITY
      ))
    ) {
      return null
    }
    const key = JSON.stringify([
      target,
      worktreeId ?? resolveLocalWorktreePath(context),
      context.connectionId ?? null,
      args.oid,
      args.path,
      args.originalLine
    ])
    const cached = commitLineDiffs.get(key)
    if (cached) {
      return await cached
    }
    const pending =
      !usesRuntimeGitRpc(context) || !worktreeId
        ? window.api.git.commitLineDiff({
            worktreePath: resolveLocalWorktreePath(context),
            oid: args.oid,
            path: args.path,
            originalLine: args.originalLine,
            connectionId: context.connectionId
          })
        : callRuntimeRpc<GitCommitLineDiffResult>(target, 'git.commitLineDiff', {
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
