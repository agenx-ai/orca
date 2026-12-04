import React from 'react'
import { useNow } from '@/lib/window-activity/use-now'
import { useTranslate } from '@/i18n/use-translate'
import type { FolderBranchCommitsState } from '../../folder/folder-repo-branch-data'
import { useGitHistoryCommitFiles } from '../../sync/use-git-history-commit-files'
import type { ScmRepo } from '../repos/scm-repo-types'
import type { GitHistoryItemRef } from '../../../../../../../shared/git/history/git-history-types'
import { ScmCommitList } from './commits/scm-commit-list'
import { useScmUnpushedCommits } from './commits/use-scm-unpushed-commits'
import type { CommitNodeActions } from './commits/commit-node-menu'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from './scm-view-tree-row'

const TIME_TICK_MS = 60_000

/**
 * A ref's commits under its row (Branches, Remotes, Worktrees, Tags, Contributors), expanding to
 * files, then Load more. `inHeadHistory`: the list is HEAD's own history (the current branch),
 * which is what Undo needs and what Cherry Pick is not offered on.
 */
export function ScmViewRefCommits({
  state,
  listId,
  repo,
  actions,
  depth,
  localBranch,
  showRelativeDates,
  inHeadHistory = false,
  onLoadMore
}: {
  state: FolderBranchCommitsState | undefined
  listId: string
  repo: ScmRepo
  actions: CommitNodeActions
  depth: number
  localBranch?: GitHistoryItemRef
  showRelativeDates?: boolean
  inHeadHistory?: boolean
  onLoadMore: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const now = useNow(TIME_TICK_MS)
  const result = state?.status === 'ready' ? state.result : null
  const commitFiles = useGitHistoryCommitFiles(result, actions.loadCommitFiles)
  const unpushed = useScmUnpushedCommits({
    repo,
    result,
    branch: localBranch,
    headHistory: !!localBranch && inHeadHistory
  })
  const note = (text: string, tone = 'text-muted-foreground'): React.JSX.Element => (
    <div
      className={`py-1 pr-3 text-xs ${tone}`}
      style={{ paddingLeft: 24 + depth * SCM_VIEW_INDENT_PX }}
    >
      {text}
    </div>
  )
  if (!state || state.status === 'loading') {
    return note(t('sourceControl.views.loading', 'Loading…'))
  }
  if (state.status === 'error') {
    return note(state.error, 'text-destructive')
  }
  if (state.result.items.length === 0) {
    return note(t('sourceControl.views.noCommits', 'No commits yet'))
  }
  return (
    <div data-testid="folder-branch-commits">
      <ScmCommitList
        result={state.result}
        files={commitFiles}
        listId={listId}
        depth={depth}
        repo={repo}
        actions={actions}
        loadedAt={now}
        unpushed={unpushed}
        inHeadHistory={inHeadHistory}
        showRelativeDates={showRelativeDates}
      />
      {state.result.hasMore ? (
        <ScmViewTreeRow
          nodeId={`more:${listId}`}
          data-testid="folder-branch-load-more"
          depth={depth}
          label={
            <span className="text-muted-foreground">
              {state.loadingMore
                ? t('sourceControl.views.loading', 'Loading…')
                : t('sourceControl.views.loadMore', 'Load more')}
            </span>
          }
          onActivate={onLoadMore}
        />
      ) : null}
    </div>
  )
}
