import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { EditorGet } from '../types/editor-set-get'
import type { EditorSlice } from '../types/editor-slice'

/** The transport a status read went through; worktree ids alone can repeat across hosts. */
export type GitStatusReadHost = { target: RuntimeClientTarget; connectionId: string | null }

type UnchangedGitStatusReadListener = (worktreeId: string, host: GitStatusReadHost) => void
type SetGitStatus = EditorSlice['setGitStatus']

const listeners = new Set<UnchangedGitStatusReadListener>()

/**
 * Status reads that left a worktree's entries and HEAD as stored. The store keeps the same arrays
 * then, so index content that changed without changing an entry is visible only here.
 */
export function subscribeUnchangedGitStatusReads(
  listener: UnchangedGitStatusReadListener
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function publishUnchangedGitStatusRead(worktreeId: string, host: GitStatusReadHost): void {
  for (const listener of listeners) {
    listener(worktreeId, host)
  }
}

/** The store reuses the entries array and HEAD string when a read matches what it holds. */
export function publishingUnchangedGitStatusReads(
  get: EditorGet,
  setGitStatus: SetGitStatus
): SetGitStatus {
  return (worktreeId, status, readHost) => {
    const before = get()
    setGitStatus(worktreeId, status, readHost)
    const after = get()
    const entries = before.gitStatusByWorktree[worktreeId]
    if (
      readHost !== undefined &&
      status.readError === undefined &&
      entries !== undefined &&
      after.gitStatusByWorktree[worktreeId] === entries &&
      after.gitStatusHeadByWorktree[worktreeId] === before.gitStatusHeadByWorktree[worktreeId]
    ) {
      publishUnchangedGitStatusRead(worktreeId, readHost)
    }
  }
}
