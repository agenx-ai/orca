import { useAppStore } from '@/store/index'
import {
  subscribeUnchangedGitStatusReads,
  type GitStatusReadHost
} from '@/store/slices/editor/git/unchanged-git-status-reads'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import type { GitBlameTarget } from './git-blame-target'

/** Whether the file has a staged or conflicted index side that blame maps lines against. */
export function hasGitBlameIndexEntry(
  entries: readonly GitStatusEntry[] | undefined,
  relativePath: string
): boolean {
  return !!entries?.some(
    (entry) =>
      entry.path === relativePath &&
      (entry.area === 'staged' || entry.conflictStatus === 'unresolved')
  )
}

/** Routes may omit the SSH connection on one side, so it only separates hosts when both carry it. */
function readOnTargetHost(git: GitBlameTarget['git'], host: GitStatusReadHost): boolean {
  const { target } = git
  return (
    target.kind === host.target.kind &&
    (target.kind === 'local' ||
      (host.target.kind === 'environment' && target.environmentId === host.target.environmentId)) &&
    (!git.connectionId || !host.connectionId || git.connectionId === host.connectionId)
  )
}

/**
 * Reloads blame that maps against the index (while `enabled()`) after a status read that kept the
 * file's staged or conflicted row: an outside tool can rewrite the index under the same row, and
 * the store then keeps its arrays. One reload runs at a time; reads arriving meanwhile queue a
 * single follow-up.
 */
export function subscribeGitBlameIndexRereads(
  enabled: () => boolean,
  editor: () => { target: GitBlameTarget | null; loadOwed: boolean },
  load: (reason: 'focus' | 'status') => Promise<void>
): () => void {
  let stopped = false
  let running = false
  let queued: [string, GitStatusReadHost] | null = null
  const reread = (worktreeId: string, host: GitStatusReadHost): void => {
    const current = editor().target
    if (
      stopped ||
      !enabled() ||
      current?.git.worktreeId !== worktreeId ||
      !readOnTargetHost(current.git, host) ||
      !hasGitBlameIndexEntry(
        useAppStore.getState().gitStatusByWorktree[worktreeId],
        current.relativePath
      )
    ) {
      return
    }
    if (running) {
      queued = [worktreeId, host]
      return
    }
    running = true
    const settle = (): void => {
      running = false
      const next = queued
      queued = null
      if (next) {
        reread(...next)
      }
    }
    // Same choice as a focus return: an owed load may follow a HEAD move.
    load(editor().loadOwed ? 'status' : 'focus').then(settle, settle)
  }
  const unsubscribe = subscribeUnchangedGitStatusReads(reread)
  return () => {
    stopped = true
    unsubscribe()
  }
}
