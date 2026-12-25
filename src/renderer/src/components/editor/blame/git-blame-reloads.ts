import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { useAppStore } from '@/store/index'
import { isBlameFrontFile } from './git-blame-active-pane'
import {
  didGitBlameIndexStatusChange,
  openFileById,
  resolveGitBlameTarget,
  sameBlameTarget,
  type GitBlameTarget
} from './git-blame-target'

/**
 * Reloads an editor's blame when its file comes to the front with blame owed, HEAD moves, the
 * index changes while `indexTracked()` (blame mapped against the index), or the repo list routes
 * the file elsewhere. Returns the unsubscribe.
 */
export function subscribeGitBlameReloads({
  fileId,
  indexTracked,
  current,
  load,
  update
}: {
  fileId: string
  indexTracked: () => boolean
  current: () => { target: GitBlameTarget | null; loadOwed: boolean }
  load: (reason: 'status' | 'headMoved') => Promise<void>
  update: () => void
}): () => void {
  const unsubscribeHead = useAppStore.subscribe((state, previous) => {
    const { target, loadOwed } = current()
    if (isBlameFrontFile(state, fileId) && !isBlameFrontFile(previous, fileId)) {
      if (loadOwed) {
        void load('status')
        return
      }
      // Back to an already-loaded split: show its blame without waiting for a cursor move.
      update()
    } else if (previous.activeFileId === fileId && state.activeFileId !== fileId) {
      // Another editor tab or split took focus: clear inline blame immediately.
      update()
    }
    const headKey = target?.git.worktreeId
    const before = headKey ? previous.gitStatusHeadByWorktree[headKey] : undefined
    const after = headKey ? state.gitStatusHeadByWorktree[headKey] : undefined
    if (before === after) {
      if (target && indexTracked() && didGitBlameIndexStatusChange(state, previous, target)) {
        void load('status')
      }
      return
    }
    // The first status after launch, or a failed status read, isn't HEAD moving: no flicker.
    void load(before !== undefined && after !== undefined ? 'headMoved' : 'status')
  })
  const unsubscribeRepos = useScmViewStore.subscribe((state, previous) => {
    if (state.scopeKey === previous.scopeKey && state.repos === previous.repos) {
      return
    }
    const app = useAppStore.getState()
    const file = openFileById(app.openFiles, fileId)
    if (file && !sameBlameTarget(current().target, resolveGitBlameTarget(app, file))) {
      void load('status')
    }
  })
  return () => {
    unsubscribeHead()
    unsubscribeRepos()
  }
}
