import type {
  GitCommitActionResult,
  GitSequencerOperation
} from '../../../../../shared/git/commands/git-commit-action'
import {
  resolveLocalWorktreePath,
  usesRuntimeGitRpc,
  type RuntimeGitContext
} from './runtime-git-client-context'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { runtimeEnvironmentCapabilityProof } from '../../rpc/compatibility/runtime-capability-proof'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import {
  GIT_REBASE_CONTINUE_RUNTIME_CAPABILITY,
  GIT_REBASE_CONTINUE_UPDATE_REQUIRED_MESSAGE
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { toRuntimeWorktreeSelector } from '../../rpc/targets/runtime-worktree-selector'

export async function createRuntimeGitBranch(
  context: RuntimeGitContext,
  name: string,
  startPoint: string,
  beforeSend?: () => void
): Promise<GitCommitActionResult> {
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    beforeSend?.()
    return window.api.git.createBranch({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId,
      name,
      startPoint
    })
  }
  return callRuntimeRpc(
    context.target,
    'git.createBranch',
    {
      worktree: toRuntimeWorktreeSelector(context.worktreeId),
      name,
      startPoint
    },
    { timeoutMs: 30_000, beforeSend }
  )
}

export async function cherryPickRuntimeGit(
  context: RuntimeGitContext,
  commitId: string,
  beforeSend?: () => void
): Promise<GitCommitActionResult> {
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    beforeSend?.()
    return window.api.git.cherryPick({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId,
      commitId
    })
  }
  return callRuntimeRpc(
    context.target,
    'git.cherryPick',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), commitId },
    { timeoutMs: 30_000, beforeSend }
  )
}

export async function revertRuntimeGit(
  context: RuntimeGitContext,
  commitId: string,
  beforeSend?: () => void
): Promise<GitCommitActionResult> {
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    beforeSend?.()
    return window.api.git.revert({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId,
      commitId
    })
  }
  return callRuntimeRpc(
    context.target,
    'git.revert',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), commitId },
    { timeoutMs: 30_000, beforeSend }
  )
}

/** Older hosts strip or reject newer git params, so refuse before sending instead.
 *  Returns call options pinning the send to the runtime and pairing that proved the capability. */
export async function assertRuntimeGitCapability(
  context: Pick<RuntimeGitContext, 'target'>,
  capability: RuntimeCapability,
  updateRequired: string
): Promise<{ expectedEnvironmentRuntimeId?: string; expectedEnvironmentPairingRevision?: number }> {
  if (context.target.kind === 'environment') {
    const proof = await runtimeEnvironmentCapabilityProof(context.target.environmentId, capability)
    if (!proof.supported) {
      throw new Error(updateRequired)
    }
    return {
      expectedEnvironmentRuntimeId: proof.runtimeId,
      expectedEnvironmentPairingRevision: proof.pairingRevision
    }
  }
  // The web client's local runtime is its server, which updates independently of this bundle.
  if (isWebClientLocation()) {
    const status = await window.api.runtime.getStatus()
    if (!status.capabilities?.includes(capability)) {
      throw new Error(updateRequired)
    }
  }
  return {}
}

async function assertSequencerOperationSupported(
  context: RuntimeGitContext,
  operation: GitSequencerOperation
): Promise<void> {
  if (operation === 'rebase') {
    await assertRuntimeGitCapability(
      context,
      GIT_REBASE_CONTINUE_RUNTIME_CAPABILITY,
      GIT_REBASE_CONTINUE_UPDATE_REQUIRED_MESSAGE
    )
  }
}

export async function sequencerAbortRuntimeGit(
  context: RuntimeGitContext,
  operation: GitSequencerOperation
): Promise<void> {
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.sequencerAbort({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId,
      operation
    })
  }
  await assertSequencerOperationSupported(context, operation)
  await callRuntimeRpc(
    context.target,
    'git.sequencerAbort',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), operation },
    { timeoutMs: 30_000 }
  )
}

export async function sequencerContinueRuntimeGit(
  context: RuntimeGitContext,
  operation: GitSequencerOperation
): Promise<GitCommitActionResult | void> {
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.sequencerContinue({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId,
      operation
    })
  }
  await assertSequencerOperationSupported(context, operation)
  const result = await callRuntimeRpc<GitCommitActionResult | { ok: boolean }>(
    context.target,
    'git.sequencerContinue',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), operation },
    { timeoutMs: 30_000 }
  )
  return typeof result === 'object' && result !== null && 'outcome' in result ? result : undefined
}
