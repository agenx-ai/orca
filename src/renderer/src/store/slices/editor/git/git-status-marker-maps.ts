import type { GitStatusResult } from '../../../../../../shared/git/status/git-status-types'
import type { EditorGitSlice } from '../types/editor-git-slice'
import { nextOperationMarkerMaps } from './git-status-operation-markers'

type StatusMarkerMaps = Pick<
  EditorGitSlice,
  | 'gitRebaseIndexObservationByWorktree'
  | 'gitOperationRunIdentityByWorktree'
  | 'gitStatusBranchByWorktree'
>

/**
 * The paused-operation markers plus the status branch of a read. Returns null when none changed,
 * so an otherwise identical status read stays a no-op.
 */
export function nextStatusMarkerMaps(
  state: StatusMarkerMaps,
  worktreeId: string,
  status: Pick<
    GitStatusResult,
    'rebaseIndexObservation' | 'operationRunIdentity' | 'branch' | 'head'
  >
): Partial<StatusMarkerMaps> | null {
  const operationMaps = nextOperationMarkerMaps(state, worktreeId, status)
  // A read with neither branch nor head proves nothing about HEAD; keep the last branch.
  const nextBranch = status.branch ?? (status.head ? null : undefined)
  const branchMap =
    nextBranch === undefined ||
    (Object.hasOwn(state.gitStatusBranchByWorktree, worktreeId) &&
      state.gitStatusBranchByWorktree[worktreeId] === nextBranch)
      ? null
      : { ...state.gitStatusBranchByWorktree, [worktreeId]: nextBranch }
  if (operationMaps === null && branchMap === null) {
    return null
  }
  return branchMap === null
    ? { ...operationMaps }
    : { ...operationMaps, gitStatusBranchByWorktree: branchMap }
}
