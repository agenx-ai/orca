import React from 'react'
import { Check, GitBranch } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { FolderBranchCommitsState } from '../../../folder/folder-repo-branch-data'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { CommitNodeActions } from '../commits/commit-node-menu'
import { ScmViewRefCommits } from '../scm-view-ref-commits'
import { ScmViewTreeRow } from '../scm-view-tree-row'
import { BranchInlineActions } from './branch-inline-actions'
import { BranchNodeMenu, type BranchNodeActions } from './branch-node-menu'
import { branchTrackingCounts } from './branch-tree'

/** One local branch: name, `N↓ M↑` and upstream; expands to its commits. */
export function BranchNode({
  branch,
  label,
  current,
  depth,
  expanded,
  commits,
  repo,
  commitActions,
  actions,
  onToggle,
  onLoadMore
}: {
  branch: GitHistoryItemRef
  label: string
  current: boolean
  depth: number
  expanded: boolean
  commits: FolderBranchCommitsState | undefined
  repo: ScmRepo
  commitActions: CommitNodeActions
  actions: BranchNodeActions
  onToggle: () => void
  onLoadMore: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const upstream = branch.upstream
  const description = [
    branchTrackingCounts(upstream),
    upstream
      ? upstream.gone
        ? t('sourceControl.views.branches.upstreamGone', '⇄ {{upstream}} (gone)', {
            upstream: upstream.name
          })
        : `⇄ ${upstream.name}`
      : null,
    branch.worktreePath && !current
      ? t('sourceControl.views.branches.worktreeBadge', 'worktree')
      : null
  ]
    .filter(Boolean)
    .join('  ')
  const tooltip = [
    branch.name,
    current ? t('sourceControl.views.branches.current', 'Current branch') : null,
    branch.worktreePath && !current ? branch.worktreePath : null
  ]
    .filter(Boolean)
    .join('\n')
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <ScmViewTreeRow
            nodeId={branch.id}
            data-testid="folder-branch-row"
            data-branch={branch.name}
            aria-current={current ? 'true' : undefined}
            depth={depth}
            expanded={expanded}
            icon={
              current ? (
                <Check className="size-3.5 text-foreground" />
              ) : (
                <GitBranch className="size-3.5 text-muted-foreground" />
              )
            }
            label={current ? <span className="font-semibold">{label}</span> : label}
            description={description || undefined}
            tooltip={tooltip}
            onActivate={onToggle}
            actions={
              <BranchInlineActions
                branch={branch}
                repo={repo}
                source={{ kind: 'local', current, actions }}
              />
            }
          />
        </ContextMenuTrigger>
        <BranchNodeMenu branch={branch} current={current} repo={repo} actions={actions} />
      </ContextMenu>
      {expanded ? (
        <div data-testid="folder-branch-history" data-branch={branch.name}>
          <ScmViewRefCommits
            state={commits}
            localBranch={branch}
            listId={branch.id}
            repo={repo}
            actions={commitActions}
            inHeadHistory={current}
            depth={depth + 1}
            onLoadMore={onLoadMore}
          />
        </div>
      ) : null}
    </>
  )
}
