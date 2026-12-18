import type { GitAbortOperationRequest } from '../../../../../shared/git/status/git-status-types'
import type {
  GitCommitAction,
  GitCommitActionResult
} from '../../../../../shared/git/commands/git-commit-action'
import { GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS } from '../../../../../shared/git/commands/git-write-rpc-timeout'
import {
  resolveLocalWorktreePath,
  usesRuntimeGitRpc,
  type RuntimeGitContext
} from './runtime-git-client-context'
import { callRuntimeRpc } from '../../rpc/calls/runtime-rpc-call'
import { runtimeEnvironmentCapabilityProof } from '../../rpc/compatibility/runtime-capability-proof'
import { isRuntimeCompatBlockError } from '../../rpc/compatibility/runtime-protocol-compat'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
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
    { timeoutMs: 30_000, responseTimeoutMs: GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS, beforeSend }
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
    { timeoutMs: 30_000, responseTimeoutMs: GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS, beforeSend }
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

/**
 * Probes whether `target` advertises `capability`: true if supported, false if the host answered
 * without it, or null when the host could not be reached.
 */
export async function probeRuntimeGitCapability(
  target: RuntimeGitContext['target'],
  capability: RuntimeCapability
): Promise<boolean | null> {
  try {
    if (target.kind === 'environment') {
      const proof = await runtimeEnvironmentCapabilityProof(target.environmentId, capability)
      return proof.supported
    }
    if (isWebClientLocation()) {
      const status = await window.api.runtime.getStatus()
      return status.capabilities?.includes(capability) === true
    }
    return true
  } catch (error) {
    return isRuntimeCompatBlockError(error) ? false : null
  }
}

/** Whether a send to `target` would pass `assertRuntimeGitCapability`, or null when unreachable. */
export function runtimeGitTargetSupports(
  target: RuntimeGitContext['target'],
  capability: RuntimeCapability
): Promise<boolean | null> {
  return probeRuntimeGitCapability(target, capability)
}

export async function sequencerAbortRuntimeGit(
  context: RuntimeGitContext,
  operation: GitCommitAction,
  request: GitAbortOperationRequest = {}
): Promise<void> {
  const expected = request.expectedRunIdentity
    ? { expectedRunIdentity: request.expectedRunIdentity }
    : {}
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.sequencerAbort({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId,
      operation,
      ...expected
    })
  }
  // Older servers drop the unknown field and abort as before.
  await callRuntimeRpc(
    context.target,
    'git.sequencerAbort',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), operation, ...expected },
    { timeoutMs: 30_000 }
  )
}

export async function sequencerContinueRuntimeGit(
  context: RuntimeGitContext,
  operation: GitCommitAction
): Promise<GitCommitActionResult | void> {
  if (!usesRuntimeGitRpc(context) || !context.worktreeId) {
    return window.api.git.sequencerContinue({
      worktreePath: resolveLocalWorktreePath(context),
      connectionId: context.connectionId,
      operation
    })
  }
  const result = await callRuntimeRpc<GitCommitActionResult | { ok: boolean }>(
    context.target,
    'git.sequencerContinue',
    { worktree: toRuntimeWorktreeSelector(context.worktreeId), operation },
    { timeoutMs: 30_000, responseTimeoutMs: GIT_WRITE_RPC_RESPONSE_TIMEOUT_MS }
  )
  return typeof result === 'object' && result !== null && 'outcome' in result ? result : undefined
}
