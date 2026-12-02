import React, { useState } from 'react'
import { GitGraphModel } from '@/components/editor/git-graph/git-graph-model'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiCoarseRelativeTime } from '@/i18n/relative-time-format'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import { useGitHistoryCommitFiles } from '../../../sync/use-git-history-commit-files'
import type { ScmViewContentProps } from '../scm-view-registry'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { useScmViewDescription } from '../scm-view-description'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { ScmCommitList } from './scm-commit-list'
import { ScmCommitGraphContinuation, scmCommitGraphStart } from './scm-commit-graph'
import { CommitsCompareNode } from './commits-compare-node'
import { CommitsIncomingNode } from './commits-incoming-node'
import { useScmUnpushedCommits } from './use-scm-unpushed-commits'
import { useCommitsHistory } from './use-commits-history'

/**
 * Commits view for one repository: a Compare node, HEAD's commits (expanding to their files) and
 * Load more; the pane title describes the branch (`main ⇄ origin/main • age`).
 */
export function CommitsView({
  repo,
  refreshRevision,
  depth
}: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const history = useCommitsHistory(repo, refreshRevision)
  const { resolveSplitTargetGroupId } = useScmViewRowOpening(repo)
  const actions = useGitHistoryCommitActions({
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    activeRepoTarget: repo.target,
    ownerConnectionId: repo.connectionId,
    resolveSplitTargetGroupId
  })
  const { result } = history
  const [graphModel] = useState(() => new GitGraphModel({ stablePageColors: true }))
  const { rows: graphRows } = graphModel.update(result ?? undefined)
  const commitFiles = useGitHistoryCommitFiles(result, actions.loadCommitFiles)
  const unpushed = useScmUnpushedCommits({ repo, result, headHistory: true })
  const note = (text: string, tone = 'text-muted-foreground'): React.JSX.Element => (
    <div
      className={`py-1 pr-3 text-xs ${tone}`}
      style={{ paddingLeft: 24 + depth * SCM_VIEW_INDENT_PX }}
    >
      {text}
    </div>
  )

  const branch = result?.currentRef?.name ?? repo.name
  const head = result?.items[0]
  const firstGraphRow = graphRows[0]
  const moreLanes = graphRows.at(-1)?.outputSwimlanes ?? []
  const age =
    head?.timestamp !== undefined && history.loadedAt > 0
      ? formatUiCoarseRelativeTime(head.timestamp - history.loadedAt, intlLocale)
      : ''
  // The pane title carries the branch row VS Code and GitLens show as the view description.
  useScmViewDescription(
    result
      ? [result.remoteRef ? `${branch} ⇄ ${result.remoteRef.name}` : branch, age]
          .filter(Boolean)
          .join(' • ')
      : null
  )

  if (!result) {
    return history.error
      ? note(history.error, 'text-destructive')
      : note(t('sourceControl.views.loading', 'Loading…'))
  }
  return (
    <div data-testid="scm-commits-view" aria-busy={history.loading || undefined}>
      {history.error ? note(history.error, 'text-destructive') : null}
      <CommitsCompareNode
        repo={repo}
        branch={branch}
        depth={depth}
        graphLanes={firstGraphRow && scmCommitGraphStart(firstGraphRow)}
        refreshRevision={refreshRevision}
      />
      <CommitsIncomingNode
        repo={repo}
        result={result}
        historySettled={!history.loading && history.error === null}
        depth={depth}
        graphLanes={firstGraphRow && scmCommitGraphStart(firstGraphRow)}
        refreshRevision={refreshRevision}
        actions={actions}
      />
      {result.items.length === 0
        ? note(t('sourceControl.views.noCommits', 'No commits yet'))
        : null}
      <ScmCommitList
        result={result}
        files={commitFiles}
        listId={branch}
        depth={depth}
        graphRows={graphRows}
        repo={repo}
        actions={actions}
        loadedAt={history.loadedAt}
        unpushed={unpushed}
        menuUnpushed={result.remoteRef ? (unpushed ?? undefined) : undefined}
        inHeadHistory
      />
      {result.hasMore ? (
        <ScmViewTreeRow
          nodeId={`more:${branch}`}
          data-testid="scm-commits-load-more"
          depth={depth}
          graph={<ScmCommitGraphContinuation lanes={moreLanes} />}
          label={
            <span className="text-muted-foreground">
              {history.loadingMore
                ? t('sourceControl.views.loading', 'Loading…')
                : t('sourceControl.views.loadMore', 'Load more')}
            </span>
          }
          onActivate={history.loadMore}
        />
      ) : null}
    </div>
  )
}
