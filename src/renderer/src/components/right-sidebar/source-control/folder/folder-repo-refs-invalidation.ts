import { useSyncExternalStore } from 'react'
import { isFolderNestedGitSelector } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import type { GitUpstreamStatus } from '../../../../../../shared/git/status/git-status-types'
import { clearFolderBranchCommits } from './folder-branch-cache'

const revisions = new Map<string, number>()
const observedSignatures = new Map<string, string>()
// Invalidated repos whose follow-up status read has not landed; its changes are ours, not outside moves.
const awaitingStatus = new Set<string>()
const listeners = new Set<() => void>()

export function subscribeFolderRepoRefs(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function emit(): void {
  for (const listener of listeners) {
    listener()
  }
}

/**
 * Refs of one nested folder repo moved: branch lists, ahead/behind and history reload in the
 * background. Ordinary worktrees refresh through their own paths, so only nested selectors publish.
 */
export function invalidateFolderRepoRefs(worktreeId: string): boolean {
  if (!isFolderNestedGitSelector(worktreeId)) {
    return false
  }
  revisions.set(worktreeId, (revisions.get(worktreeId) ?? 0) + 1)
  awaitingStatus.add(worktreeId)
  // Unmounted branch groups restore cached pages on remount; they must not outlive the refs they came from.
  clearFolderBranchCommits(worktreeId)
  emit()
  return true
}

export function readFolderRepoRefsRevision(worktreeId: string): number {
  return revisions.get(worktreeId) ?? 0
}

export function useFolderRepoRefsRevision(worktreeId: string | null): number {
  return useSyncExternalStore(subscribeFolderRepoRefs, () =>
    worktreeId ? readFolderRepoRefsRevision(worktreeId) : 0
  )
}

const UNBORN_HEAD = '(initial)'

/**
 * HEAD, branch and upstream counts from status reads; an outside checkout, commit, fetch or push
 * moves one. An unborn branch (no commit yet) is a state of its own, so its first commit counts.
 */
export function folderRepoStatusSignature(
  head: string | undefined,
  branch: string | null | undefined,
  upstream: GitUpstreamStatus | undefined
): string | null {
  const headPart = head && head !== UNBORN_HEAD ? head : branch ? UNBORN_HEAD : null
  if (headPart === null) {
    return null
  }
  const upstreamPart = upstream?.hasUpstream
    ? `${upstream.upstreamName ?? ''}\0${upstream.ahead}\0${upstream.behind}`
    : ''
  return `${headPart}\0${branch ?? ''}\0${upstreamPart}`
}

/** A signature change not caused by our own invalidation is an outside ref move. */
export function observeFolderRepoStatusSignature(
  worktreeId: string,
  signature: string | null
): void {
  if (!signature) {
    return
  }
  const previous = observedSignatures.get(worktreeId)
  observedSignatures.set(worktreeId, signature)
  if (previous === undefined || previous === signature || awaitingStatus.has(worktreeId)) {
    return
  }
  invalidateFolderRepoRefs(worktreeId)
}

/** The read after an invalidation landed: adopt its signature, so later changes count as outside moves again. */
export function settleFolderRepoStatusSignature(
  worktreeId: string,
  signature: string | null
): void {
  if (!awaitingStatus.delete(worktreeId)) {
    return
  }
  if (signature) {
    observedSignatures.set(worktreeId, signature)
  }
}
