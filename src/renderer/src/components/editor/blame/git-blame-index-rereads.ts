import { useAppStore } from '@/store/index'
import {
  subscribeUnchangedGitStatusReads,
  type GitStatusReadHost
} from '@/store/slices/editor/git/unchanged-git-status-reads'
import { readCachedRuntimeEnvironmentCapability } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { GIT_STATUS_INDEX_OID_RUNTIME_CAPABILITY } from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import type { GitBlameTarget } from './git-blame-target'

/**
 * Whether an unchanged status read must still reread the index. Unresolved conflicts have no
 * single indexOid, and older orcad hosts omit indexOid on staged rows; once the host supplies
 * indexOid on every staged row for the file, an unchanged status proves the staged blob did not move.
 */
export function needsUnchangedGitBlameIndexReread(
  entries: readonly GitStatusEntry[] | undefined,
  relativePath: string,
  supportsIndexOid: boolean
): boolean {
  const indexEntries = entries?.filter(
    (entry) =>
      entry.path === relativePath &&
      (entry.area === 'staged' || entry.conflictStatus === 'unresolved')
  )
  if (!indexEntries || indexEntries.length === 0) {
    return false
  }
  if (indexEntries.some((entry) => entry.conflictStatus === 'unresolved')) {
    return true
  }
  return !supportsIndexOid || indexEntries.some((entry) => entry.indexOid === undefined)
}

function hostSupportsStatusIndexOid(host: GitStatusReadHost): boolean {
  if (host.target.kind === 'local') {
    return true
  }
  return (
    readCachedRuntimeEnvironmentCapability(
      host.target.environmentId,
      GIT_STATUS_INDEX_OID_RUNTIME_CAPABILITY
    ) === true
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
 * file's staged or conflicted row when the host cannot prove the staged blob OID stayed unchanged
 * (older orcad hosts without `git.status.indexOid.v1`, or unresolved conflicts). One reload runs at
 * a time; reads arriving meanwhile queue a single follow-up.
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
      !needsUnchangedGitBlameIndexReread(
        useAppStore.getState().gitStatusByWorktree[worktreeId],
        current.relativePath,
        hostSupportsStatusIndexOid(host)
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
