import { useAppStore } from '@/store/index'
import {
  resolveWorktreeGitCopy,
  type WorktreeGitCopy
} from '@/lib/workspace/ownership/worktree-git-copy'
import { listRuntimeGitStashes } from '@/runtime/source-control/git/runtime-git-stash-client'
import type { ExecutionHostId } from '../../../../../../../shared/execution-host/execution-host'
import { isFolderNestedGitSelector } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import type { GitStatusResult } from '../../../../../../../shared/git/status/git-status-types'
import type { GitPushTarget } from '../../../../../../../shared/worktree/types'
import { refreshGitStatusForWorktree } from '../../sync/git-status-refresh'
import {
  folderRepoStatusSignature,
  invalidateFolderRepoRefs,
  observeFolderRepoStatusSignature,
  readFolderRepoRefsRevision,
  settleFolderRepoStatusSignature
} from '../../folder/folder-repo-refs-invalidation'
import { readFolderRepoRefsDigest } from '../../folder/use-folder-repo-autofetch'
import { invalidateScmStashes } from './scm-stash-revision'

export type ScmStatusReadTarget = {
  worktreeId: string
  connectionId?: string | null
  worktreePath: string
  executionHostId: ExecutionHostId
  /** Synthetic nested repos carry their route; catalog worktrees resolve theirs when the read starts. */
  gitCopy: WorktreeGitCopy | null
  pushTarget?: GitPushTarget
}

function resolveCopy(target: ScmStatusReadTarget): WorktreeGitCopy | null {
  return (
    target.gitCopy ??
    resolveWorktreeGitCopy(useAppStore.getState(), target.worktreeId, target.executionHostId)
  )
}

/**
 * One status read written to the app store. For nested repos the HEAD/branch/upstream signature
 * of an applied read is compared afterwards, so an outside checkout, commit, fetch or push
 * publishes refs invalidation.
 */
export async function readScmRepoStatus(
  target: ScmStatusReadTarget,
  request: {
    admissionTier: 'interactive' | 'status' | 'background'
    signal?: AbortSignal
    shouldApply?: () => boolean
  }
): Promise<void> {
  const copy = resolveCopy(target)
  if (!copy) {
    return
  }
  const { worktreeId } = target
  const accepted: { status: GitStatusResult | null } = { status: null }
  await refreshGitStatusForWorktree({
    target: copy.transport,
    ownerHostId: copy.hostId,
    worktreeId,
    worktreePath: target.worktreePath,
    connectionId: target.connectionId ?? copy.connectionId,
    ...(target.pushTarget ? { pushTarget: target.pushTarget } : {}),
    deps: useAppStore.getState(),
    request: {
      admissionTier: request.admissionTier,
      ...(request.signal ? { signal: request.signal } : {}),
      ...(request.shouldApply ? { shouldApply: request.shouldApply } : {}),
      onStatusAccepted: (status) => {
        accepted.status = status
      }
    }
  })
  const status = accepted.status
  if (
    !status ||
    !isFolderNestedGitSelector(worktreeId) ||
    request.signal?.aborted ||
    request.shouldApply?.() === false
  ) {
    return
  }
  const signature = folderRepoStatusSignature(
    status.head,
    status.branch ?? (status.head ? null : undefined),
    useAppStore.getState().remoteStatusesByWorktree[worktreeId]
  )
  settleFolderRepoStatusSignature(worktreeId, signature)
  observeFolderRepoStatusSignature(worktreeId, signature)
}

const refsBaselines = new Map<string, { digest: string; revision: number }>()
const stashBaselines = new Map<string, string>()

/**
 * Status only sees HEAD and the upstream, so a terminal fetch that moved other remote branches or
 * tags goes unnoticed. A sample counts only when no refs invalidation landed while it ran (our own
 * write, autofetch), and is compared only with a baseline taken at the same revision; the
 * scheduler re-samples after each invalidation, so later outside moves still compare. Nested repos
 * publish the move; for catalog worktrees the caller invalidates views. Returns whether refs moved.
 */
export async function sampleScmRepoRefs(
  repoKey: string,
  target: ScmStatusReadTarget,
  request: { signal?: AbortSignal; shouldApply?: () => boolean }
): Promise<boolean> {
  const copy = resolveCopy(target)
  if (!copy) {
    return false
  }
  const { worktreeId } = target
  const revision = readFolderRepoRefsRevision(worktreeId)
  const context = {
    target: copy.transport,
    worktreeId,
    worktreePath: target.worktreePath,
    connectionId: target.connectionId ?? copy.connectionId
  }
  const current = (): boolean => !request.signal?.aborted && request.shouldApply?.() !== false
  const digest = await readFolderRepoRefsDigest(context)
  if (digest === null || !current()) {
    return false
  }
  // Dropping an older stash changes the reflog without moving the refs/stash tip.
  const stashes = await listRuntimeGitStashes(context).catch(() => null)
  if (!current()) {
    return false
  }
  const baselineKey = JSON.stringify([
    copy.hostId,
    copy.transport,
    context.connectionId,
    worktreeId,
    target.worktreePath
  ])
  if (stashes !== null) {
    const stashDigest = JSON.stringify(stashes.map((stash) => stash.commit))
    const previous = stashBaselines.get(baselineKey)
    stashBaselines.set(baselineKey, stashDigest)
    if (previous !== undefined && previous !== stashDigest) {
      invalidateScmStashes(repoKey)
    }
  }
  if (readFolderRepoRefsRevision(worktreeId) !== revision) {
    return false
  }
  const previous = refsBaselines.get(baselineKey)
  refsBaselines.set(baselineKey, { digest, revision })
  const moved =
    previous !== undefined && previous.revision === revision && previous.digest !== digest
  if (moved && invalidateFolderRepoRefs(worktreeId)) {
    // The sample is the moved state; keep comparing against it at the new revision.
    refsBaselines.set(baselineKey, { digest, revision: readFolderRepoRefsRevision(worktreeId) })
  }
  return moved
}
