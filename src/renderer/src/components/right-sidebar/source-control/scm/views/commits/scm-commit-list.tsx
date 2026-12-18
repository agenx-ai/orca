import { Fragment } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHistoryItemViewModel } from '../../../../../../../../shared/git/history/git-history-graph'
import type { GitHistoryResult } from '../../../../../../../../shared/git/history/git-history-types'
import type { useGitHistoryCommitFiles } from '../../../sync/use-git-history-commit-files'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { SCM_VIEW_INDENT_PX } from '../scm-view-tree-row'
import { CommitNode } from './commit-node'
import type { CommitNodeActions } from './commit-node-menu'
import { ScmCommitGraphContinuation } from './scm-commit-graph'

const MARKERS = [7, 25, 77] as const

export function ScmCommitList({
  result,
  files,
  listId,
  depth,
  graphRows,
  repo,
  actions,
  loadedAt,
  unpushed,
  menuUnpushed,
  inHeadHistory,
  showRelativeDates = true
}: {
  result: GitHistoryResult
  files: ReturnType<typeof useGitHistoryCommitFiles>
  listId: string
  depth: number
  graphRows?: readonly GitHistoryItemViewModel[]
  repo: ScmRepo
  actions: CommitNodeActions
  loadedAt: number
  unpushed?: ReadonlySet<string> | null
  menuUnpushed?: ReadonlySet<string>
  inHeadHistory?: boolean
  showRelativeDates?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const cutoffs = MARKERS.map((days) => {
    const date = new Date(loadedAt)
    return date.setDate(date.getDate() - days)
  })
  const labels = [
    t('sourceControl.views.overAWeekAgo', 'Over a week ago'),
    t('sourceControl.views.overAMonthAgo', 'Over a month ago'),
    t('sourceControl.views.overThreeMonthsAgo', 'Over 3 months ago')
  ]
  let nextMarker = 0
  const rows: React.JSX.Element[] = []
  for (const [index, item] of result.items.entries()) {
    const graph = graphRows?.[index]
    const timestamp = item.committerTimestamp ?? item.timestamp
    const day = timestamp === undefined ? Number.NaN : new Date(timestamp).setUTCHours(0, 0, 0, 0)
    const previousMarker = nextMarker
    // One marker per crossing, even if history jumps several buckets or later gets newer again.
    while (nextMarker < cutoffs.length && day <= cutoffs[nextMarker]) {
      nextMarker++
    }
    rows.push(
      <Fragment key={item.id}>
        {showRelativeDates && index > 0 && nextMarker > previousMarker ? (
          <div
            data-testid="scm-commit-date-marker"
            className="flex h-5.5 items-center truncate pr-1 text-2xs text-muted-foreground"
            style={{ paddingLeft: (graph ? 4 : 24) + depth * SCM_VIEW_INDENT_PX }}
          >
            {graph ? (
              <>
                <ScmCommitGraphContinuation lanes={graph.inputSwimlanes} />
                <span className="truncate pl-6">{labels[nextMarker - 1]}</span>
              </>
            ) : (
              labels[nextMarker - 1]
            )}
          </div>
        ) : null}
        <CommitNode
          item={item}
          currentUser={result.currentUser}
          currentRefId={result.currentRef?.id}
          loadCommitFiles={files.loadCommitFiles}
          listId={listId}
          depth={depth}
          graph={graph}
          firstGraphRow={index === 0}
          unpushed={unpushed === null ? undefined : (unpushed?.has(item.id) ?? false)}
          menuUnpushed={menuUnpushed?.has(item.id) ?? false}
          expanded={files.expanded.has(item.id)}
          files={files.filesByCommit[item.id]}
          loadedAt={loadedAt}
          repo={repo}
          actions={actions}
          inHeadHistory={inHeadHistory}
          onToggle={files.handleToggleExpand}
        />
      </Fragment>
    )
  }
  return <>{rows}</>
}
