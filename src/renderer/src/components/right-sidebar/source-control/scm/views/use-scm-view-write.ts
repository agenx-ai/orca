import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { useTaskFolderMemberReviewFor } from '../../panel/task-folder-member-review-context'
import { invalidateFolderRepoRefs } from '../../folder/folder-repo-refs-invalidation'
import { readScmRepoStatus } from '../repos/scm-repo-status-read'
import type { ScmRepo } from '../repos/scm-repo-types'
import { scmRepoStatusTarget } from '../repos/use-scm-status-refresh'
import { useScmWriteGate } from '../repos/scm-write-gate'
import { scmRepoGitContext } from './scm-view-repo-git'

const writeRevisions = new Map<string, number>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Moves after each views-pane write to the repo, for lists Git status does not reflect (stashes, tags). */
export function useScmViewWriteRevision(worktreeId: string): number {
  return useSyncExternalStore(subscribe, () => writeRevisions.get(worktreeId) ?? 0)
}

/** Moves the repo's write revision, so views whose lists Git status does not reflect reread. */
export function markScmViewWrite(worktreeId: string): void {
  writeRevisions.set(worktreeId, (writeRevisions.get(worktreeId) ?? 0) + 1)
  for (const listener of listeners) {
    listener()
  }
}

/** After a views-pane write: views reread, nested repos through their refs invalidation, others read status now. */
export function settleScmViewWrite(repo: ScmRepo): void {
  markScmViewWrite(repo.worktreeId)
  if (!invalidateFolderRepoRefs(repo.worktreeId)) {
    void readScmRepoStatus(scmRepoStatusTarget(repo), { admissionTier: 'interactive' }).catch(
      () => {}
    )
  }
}

export type ScmViewWrite = {
  busy: boolean
  /** The write gate's reason when the host takes no writes; null otherwise. */
  blocked: string | null
  /**
   * Runs one write, toasting `success`, the warning `work` resolves, or the failure; `quiet` toasts
   * nothing (the caller follows up itself). Re-reads the gate when it runs: menus, dialogs and
   * forms settle after the row that opened them rendered. Resolves whether it ran and succeeded.
   */
  run: (
    work: (context: RuntimeGitContext) => Promise<ScmViewWorkOutcome>,
    success: string,
    failed: string
  ) => Promise<boolean>
}

type ScmViewWorkOutcome = void | { warning: string } | { quiet: true }

/** Runs one write and toasts its outcome; `settle` runs after it either way. */
async function runScmViewWrite(
  work: () => Promise<ScmViewWorkOutcome>,
  success: string,
  failed: string,
  settle: () => void
): Promise<boolean> {
  try {
    const outcome = await work()
    if (outcome && 'warning' in outcome) {
      toast.warning(outcome.warning)
    } else if (!outcome) {
      toast.success(success)
    }
    return true
  } catch (error) {
    toast.error(error instanceof Error && error.message ? error.message : failed)
    return false
  } finally {
    settle()
  }
}

/** One write at a time for a views-pane repository. Must render inside its ScmViewRepoScope. */
export function useScmViewWrite(repo: ScmRepo): ScmViewWrite {
  const gate = useScmWriteGate()
  const onPanelMutation = useTaskFolderMemberReviewFor(repo.worktreePath)?.onPanelMutation
  const latest = useRef({ gate, repo, onPanelMutation })
  useEffect(() => {
    latest.current = { gate, repo, onPanelMutation }
  })
  const pending = useRef(false)
  const [busy, setBusy] = useState(false)

  const run: ScmViewWrite['run'] = async (work, success, failed) => {
    const { gate: current, repo: target, onPanelMutation: notify } = latest.current
    if (!current.writable || pending.current) {
      return false
    }
    pending.current = true
    setBusy(true)
    return runScmViewWrite(
      () => work(scmRepoGitContext(target)),
      success,
      failed,
      () => {
        pending.current = false
        setBusy(false)
        notify?.()
        settleScmViewWrite(target)
      }
    )
  }

  return { busy, blocked: gate.writable ? null : gate.reason, run }
}
