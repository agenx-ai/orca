import {
  requireGitStageWorktreeScopeReceipt,
  type GitStageWorktreeScope
} from '../../../../../shared/git/paths/git-stage-worktree-scope'
import {
  resolveLocalWorktreePath,
  usesRuntimeGitRpc,
  type RuntimeGitContext
} from './runtime-git-client-context'
import type { ConflictResolution } from '../../../../../shared/source-control/listing/source-control-entry-actions'
import type {
  BulkDiscardReply,
  BulkDiscardResult,
  DiscardStagedResult
} from '../../../../../shared/source-control/listing/source-control-discard-all-sequence'
import { translate } from '@/i18n/i18n'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { RuntimeRpcCallError } from '../../rpc/calls/runtime-rpc-result'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'
import { assertRuntimeGitCapability } from './runtime-git-commit-actions-client'
import { GIT_STAGE_CONTENT_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

export {
  getRuntimeGitRemoteCommitUrl,
  getRuntimeGitRemoteFileUrl
} from './runtime-git-remote-links-client'

export async function stageRuntimeGitPath(
  context: RuntimeGitContext,
  filePath: string
): Promise<void> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    await window.api.git.stage({
      worktreePath: resolveLocalWorktreePath(context),
      filePath,
      connectionId: context.connectionId
    })
    return
  }
  await callRuntimeRpc(
    target,
    'git.stage',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), filePath },
    { timeoutMs: 15_000 }
  )
}

const stageContentNeedsNewerHost = (): string =>
  translate(
    'editor.hunkStaging.needsNewerHost',
    'Staging selected ranges needs a newer Orca on this host. Update Orca on that host.'
  )

/** Whether `stageRuntimeGitContent` can reach the target: the proof its send asserts. */
export function runtimeGitTargetCanStageContent(target: RuntimeClientTarget): Promise<boolean> {
  return assertRuntimeGitCapability(
    { target },
    GIT_STAGE_CONTENT_RUNTIME_CAPABILITY,
    stageContentNeedsNewerHost()
  ).then(
    () => true,
    () => false
  )
}

/** Writes `content` as the path's index entry: staging or unstaging selected ranges. */
export async function stageRuntimeGitContent(
  context: RuntimeGitContext,
  filePath: string,
  content: string
): Promise<void> {
  const pinned = await assertRuntimeGitCapability(
    context,
    GIT_STAGE_CONTENT_RUNTIME_CAPABILITY,
    stageContentNeedsNewerHost()
  )
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    await window.api.git.stageContent({
      worktreePath: resolveLocalWorktreePath(context),
      filePath,
      content,
      connectionId: context.connectionId
    })
    return
  }
  await callRuntimeRpc(
    context.target,
    'git.stageContent',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), filePath, content },
    { timeoutMs: 15_000, ...pinned }
  )
}

export async function resolveRuntimeGitConflict(
  context: RuntimeGitContext,
  filePath: string,
  resolution: ConflictResolution
): Promise<void> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    await window.api.git.resolveConflict({
      worktreePath: resolveLocalWorktreePath(context),
      filePath,
      resolution,
      connectionId: context.connectionId
    })
    return
  }
  try {
    await callRuntimeRpc(
      target,
      'git.resolveConflict',
      { worktree: toRuntimeWorktreeSelector(context.worktreeId), filePath, resolution },
      { timeoutMs: 15_000 }
    )
  } catch (error) {
    if (error instanceof RuntimeRpcCallError && error.code === 'method_not_found') {
      throw new Error(
        translate(
          'auto.runtime.runtimeGitWorkingTreeClient.resolveConflictNeedsNewerHost',
          'Resolving conflicts needs a newer Orca on this host. Update Orca on that host.'
        )
      )
    }
    throw error
  }
}

export async function bulkStageRuntimeGitPaths(
  context: RuntimeGitContext,
  filePaths: string[]
): Promise<void> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    await window.api.git.bulkStage({
      worktreePath: resolveLocalWorktreePath(context),
      filePaths,
      connectionId: context.connectionId
    })
    return
  }
  await callRuntimeRpc(
    target,
    'git.bulkStage',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), filePaths },
    { timeoutMs: 15_000 }
  )
}

/** Stage every change the host sees, for a capped listing that cannot name them all. */
export async function stageRuntimeGitWorktreeScope(
  context: RuntimeGitContext,
  scope: GitStageWorktreeScope
): Promise<void> {
  const target = context.target
  // Why no paths: an older host strips `scope` and stages `filePaths`, so an empty list makes that a no-op.
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    await window.api.git.bulkStage({
      worktreePath: resolveLocalWorktreePath(context),
      filePaths: [],
      connectionId: context.connectionId,
      scope
    })
    return
  }
  const reply = await callRuntimeRpc<unknown>(
    target,
    'git.bulkStage',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), filePaths: [], scope },
    { timeoutMs: 15_000 }
  )
  requireGitStageWorktreeScopeReceipt(reply, scope)
}

export async function unstageRuntimeGitPath(
  context: RuntimeGitContext,
  filePath: string
): Promise<void> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    await window.api.git.unstage({
      worktreePath: resolveLocalWorktreePath(context),
      filePath,
      connectionId: context.connectionId
    })
    return
  }
  await callRuntimeRpc(
    target,
    'git.unstage',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), filePath },
    { timeoutMs: 15_000 }
  )
}

export async function bulkUnstageRuntimeGitPaths(
  context: RuntimeGitContext,
  filePaths: string[]
): Promise<void> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    await window.api.git.bulkUnstage({
      worktreePath: resolveLocalWorktreePath(context),
      filePaths,
      connectionId: context.connectionId
    })
    return
  }
  await callRuntimeRpc(
    target,
    'git.bulkUnstage',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), filePaths },
    { timeoutMs: 15_000 }
  )
}

export async function discardStagedRuntimeGitPaths(
  context: RuntimeGitContext,
  stagedPaths: string[]
): Promise<DiscardStagedResult> {
  const target = context.target
  // Older hosts ignore stagedPaths; empty ordinary paths make their request a no-op.
  const receipt =
    !usesRuntimeGitRpc(context) || !context.worktreeId
      ? await window.api.git.bulkDiscard({
          worktreePath: resolveLocalWorktreePath(context),
          connectionId: context.connectionId,
          filePaths: [],
          stagedPaths
        })
      : await callRuntimeRpc<BulkDiscardReply>(
          target,
          'git.bulkDiscard',
          { worktree: toRuntimeWorktreeSelector(context.worktreeId), filePaths: [], stagedPaths },
          { timeoutMs: 15_000 }
        )
  if (receipt?.discardedStaged !== true) {
    throw new Error(
      translate(
        'auto.runtime.runtimeGitWorkingTreeClient.discardStagedNeedsNewerHost',
        'Safe staged discard needs a newer Orca on this host. Update Orca, or use Unstage and review the changes before discarding.'
      )
    )
  }
  return { keptWorktreePaths: receipt.keptWorktreePaths ?? [] }
}

export async function bulkDiscardRuntimeGitPaths(
  context: RuntimeGitContext,
  filePaths: string[]
): Promise<BulkDiscardResult> {
  const target = context.target
  const reply =
    !usesRuntimeGitRpc(context) || !context.worktreeId
      ? await window.api.git.bulkDiscard({
          worktreePath: resolveLocalWorktreePath(context),
          filePaths,
          connectionId: context.connectionId
        })
      : await callRuntimeRpc<BulkDiscardReply>(
          target,
          'git.bulkDiscard',
          { worktree: toRuntimeWorktreeSelector(context.worktreeId), filePaths },
          { timeoutMs: 15_000 }
        )
  return { refused: reply?.refused ?? [] }
}

export async function discardRuntimeGitPath(
  context: RuntimeGitContext,
  filePath: string
): Promise<void> {
  const target = context.target
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    await window.api.git.discard({
      worktreePath: resolveLocalWorktreePath(context),
      filePath,
      connectionId: context.connectionId
    })
    return
  }
  await callRuntimeRpc(
    target,
    'git.discard',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), filePath },
    { timeoutMs: 15_000 }
  )
}
