import React, { useState } from 'react'
import { GitBranch } from 'lucide-react'
import { GitGraphModel } from '@/components/editor/git-graph/git-graph-model'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiCoarseRelativeTime } from '@/i18n/relative-time-format'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import { useGitHistoryCommitFiles } from '../../../sync/use-git-history-commit-files'
import type { ScmViewContentProps } from '../scm-view-registry'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { ScmCommitList } from './scm-commit-list'
import { ScmCommitGraphContinuation, scmCommitGraphStart } from './scm-commit-graph'
import { CommitsCompareNode } from './commits-compare-node'
import { useScmUnpushedCommits } from './use-scm-unpushed-commits'
import { useCommitsHistory } from './use-commits-history'

/**
 * Commits view for one repository: the current branch (`main ⇄ origin/main • age`), then a
 * Compare node, HEAD's commits (expanding to their files) and Load more.
 */
export function CommitsView({
  repo,
  refreshRevision,
  depth
}: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const history = useCommitsHistory(repo, refreshRevision)
  const [branchExpanded, setBranchExpanded] = useState(true)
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

  if (!result) {
    return history.error
      ? note(history.error, 'text-destructive')
      : note(t('sourceControl.views.loading', 'Loading…'))
  }
  const branch = result.currentRef?.name ?? repo.name
  const head = result.items[0]
  const firstGraphRow = graphRows[0]
  const moreLanes = graphRows.at(-1)?.outputSwimlanes ?? []
  const age =
    head?.timestamp !== undefined && history.loadedAt > 0
      ? formatUiCoarseRelativeTime(head.timestamp - history.loadedAt, intlLocale)
      : ''
  const description = [result.remoteRef ? `⇄ ${result.remoteRef.name}` : '', age]
    .filter(Boolean)
    .join(' • ')

  return (
    <div data-testid="scm-commits-view" aria-busy={history.loading || undefined}>
      <ScmViewTreeRow
        nodeId={`branch:${branch}`}
        data-testid="scm-commits-branch"
        depth={depth}
        expanded={branchExpanded}
        icon={<GitBranch className="size-3.5 text-muted-foreground" />}
        label={branch}
        description={description}
        onActivate={() => setBranchExpanded(!branchExpanded)}
      />
      {branchExpanded ? (
        <>
          {history.error ? note(history.error, 'text-destructive') : null}
          <CommitsCompareNode
            repo={repo}
            branch={branch}
            depth={depth + 1}
            graphLanes={firstGraphRow && scmCommitGraphStart(firstGraphRow)}
            refreshRevision={refreshRevision}
          />
          {result.items.length === 0
            ? note(t('sourceControl.views.noCommits', 'No commits yet'))
            : null}
          <ScmCommitList
            result={result}
            files={commitFiles}
            listId={branch}
            depth={depth + 1}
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
              depth={depth + 1}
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
        </>
      ) : null}
    </div>
  )
}
