import React from 'react'
import { useNow } from '@/lib/window-activity/use-now'
import { useTranslate } from '@/i18n/use-translate'
import type { FolderBranchCommitsState } from '../../folder/folder-repo-branch-data'
import { useGitHistoryCommitFiles } from '../../sync/use-git-history-commit-files'
import type { ScmRepo } from '../repos/scm-repo-types'
import { CommitNode } from './commits/commit-node'
import type { CommitNodeActions } from './commits/commit-node-menu'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from './scm-view-tree-row'

const TIME_TICK_MS = 60_000

/** A branch's commits under its row (Branches and Remotes views), expanding to files, then Load more. */
export function ScmViewRefCommits({
  state,
  repo,
  actions,
  depth,
  onLoadMore
}: {
  state: FolderBranchCommitsState | undefined
  repo: ScmRepo
  actions: CommitNodeActions
  depth: number
  onLoadMore: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const now = useNow(TIME_TICK_MS)
  const result = state?.status === 'ready' ? state.result : null
  const commitFiles = useGitHistoryCommitFiles(result, actions.loadCommitFiles)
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
      {state.result.items.map((item) => (
        <CommitNode
          key={item.id}
          item={item}
          depth={depth}
          unpushed={false}
          expanded={commitFiles.expanded.has(item.id)}
          files={commitFiles.filesByCommit[item.id]}
          loadedAt={now}
          repo={repo}
          actions={actions}
          onToggle={() => commitFiles.handleToggleExpand(item)}
        />
      ))}
      {state.result.hasMore ? (
        <ScmViewTreeRow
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
