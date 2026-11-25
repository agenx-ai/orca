import React, { useMemo, useState } from 'react'
import { GitBranch } from 'lucide-react'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatUiCoarseRelativeTime } from '@/i18n/relative-time-format'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import { useGitHistoryCommitFiles } from '../../../sync/use-git-history-commit-files'
import type { ScmViewContentProps } from '../scm-view-registry'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { CommitNode } from './commit-node'
import { CommitsCompareNode } from './commits-compare-node'
import { unpushedCommitIds } from './commits-history-pages'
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
  const commitFiles = useGitHistoryCommitFiles(result, actions.loadCommitFiles)
  const unpushed = useMemo(() => (result ? unpushedCommitIds(result) : new Set()), [result])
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
            refreshRevision={refreshRevision}
          />
          {result.items.length === 0
            ? note(t('sourceControl.views.noCommits', 'No commits yet'))
            : null}
          {result.items.map((item) => (
            <CommitNode
              key={item.id}
              item={item}
              depth={depth + 1}
              unpushed={unpushed.has(item.id)}
              expanded={commitFiles.expanded.has(item.id)}
              files={commitFiles.filesByCommit[item.id]}
              loadedAt={history.loadedAt}
              repo={repo}
              actions={actions}
              inHeadHistory
              onToggle={() => commitFiles.handleToggleExpand(item)}
            />
          ))}
          {result.hasMore ? (
            <ScmViewTreeRow
              data-testid="scm-commits-load-more"
              depth={depth + 1}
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
