import React from 'react'
import { Check, FolderGit2, FolderOpen, GitBranch } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { FolderBranchCommitsState } from '../../../folder/folder-repo-branch-data'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { CommitNodeActions } from '../commits/commit-node-menu'
import { ScmViewRefCommits } from '../scm-view-ref-commits'
import { ScmViewRowAction } from '../scm-view-row-action'
import { ScmViewTreeRow } from '../scm-view-tree-row'
import { useRefCommitPages } from '../use-ref-commit-pages'
import { WorktreeNodeMenu, type WorktreeNodeActions } from './worktree-node-menu'
import { worktreeRowDescription, type WorktreeRow } from './worktree-rows'

function DetachedCommits({
  row,
  repo,
  depth,
  refreshRevision,
  commitActions
}: {
  row: WorktreeRow
  repo: ScmRepo
  depth: number
  refreshRevision: number
  commitActions: CommitNodeActions
}): React.JSX.Element {
  const commits = useRefCommitPages(repo, row.head, refreshRevision)
  return (
    <ScmViewRefCommits
      state={commits.state}
      showRelativeDates={false}
      listId={row.path}
      repo={repo}
      actions={commitActions}
      inHeadHistory={row.current}
      depth={depth}
      onLoadMore={commits.loadMore}
    />
  )
}

/**
 * One worktree: name, branch (short SHA when detached), tracking and changes; expands to its
 * branch, then commits. A detached one expands straight to its commits when `detachedCommits`.
 */
export function WorktreeNode({
  row,
  depth,
  expanded,
  dirty,
  branch,
  branchExpanded,
  commits,
  repo,
  refreshRevision,
  detachedCommits,
  commitActions,
  actions,
  onToggle,
  onToggleBranch,
  onLoadMore
}: {
  row: WorktreeRow
  depth: number
  expanded: boolean
  /** Null when its uncommitted changes are unknown. */
  dirty: boolean | null
  /** The checked-out branch's ref; null when detached. */
  branch: GitHistoryItemRef | null
  branchExpanded: boolean
  commits: FolderBranchCommitsState | undefined
  repo: ScmRepo
  refreshRevision: number
  /** The host lists commits of a commit OID (older hosts do not), so detached rows expand. */
  detachedCommits: boolean
  commitActions: CommitNodeActions
  actions: WorktreeNodeActions
  onToggle: () => void
  onToggleBranch: () => void
  onLoadMore: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const openBlockedReason = t(
    'sourceControl.views.worktrees.notOpenable',
    'Not a repository of this workspace or an Orca workspace'
  )
  const tooltip = [
    row.path,
    row.current ? t('sourceControl.views.worktrees.current', 'Current worktree') : null,
    row.main ? t('sourceControl.views.worktrees.main', 'Main worktree') : null,
    branch ? null : t('sourceControl.views.worktrees.detached', 'Detached HEAD'),
    dirty === null
      ? t('sourceControl.views.worktrees.dirtyUnknown', 'Uncommitted changes unknown')
      : dirty
        ? t('sourceControl.views.worktrees.dirty', 'Uncommitted changes')
        : null
  ]
    .filter(Boolean)
    .join('\n')
  const upstream = branch?.upstream
  const expandable = branch !== null || detachedCommits
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <ScmViewTreeRow
            nodeId={`worktree:${row.path}`}
            data-testid="scm-worktree-row"
            data-worktree-path={row.path}
            data-dirty={dirty === null ? 'unknown' : dirty ? 'true' : undefined}
            aria-current={row.current ? 'true' : undefined}
            depth={depth}
            expanded={expandable ? expanded : undefined}
            icon={
              row.current ? (
                <Check className="size-3.5 text-foreground" />
              ) : (
                <FolderGit2 className="size-3.5 text-muted-foreground" />
              )
            }
            label={row.current ? <span className="font-semibold">{row.name}</span> : row.name}
            description={worktreeRowDescription(row, upstream, dirty) || undefined}
            tooltip={tooltip}
            onActivate={expandable ? onToggle : undefined}
            actions={
              <ScmViewRowAction
                data-testid="scm-worktree-open"
                label={t('sourceControl.views.worktrees.open', 'Open Worktree')}
                blockedReason={actions.open ? null : openBlockedReason}
                onClick={() => actions.open?.()}
              >
                <FolderOpen className="size-3" />
              </ScmViewRowAction>
            }
          />
        </ContextMenuTrigger>
        <WorktreeNodeMenu actions={actions} openBlockedReason={openBlockedReason} />
      </ContextMenu>
      {expanded && branch ? (
        <>
          <ScmViewTreeRow
            nodeId={JSON.stringify([row.path, branch.id])}
            data-testid="scm-worktree-branch"
            data-branch={branch.name}
            depth={depth + 1}
            expanded={branchExpanded}
            icon={<GitBranch className="size-3.5 text-muted-foreground" />}
            label={branch.name}
            description={
              upstream
                ? upstream.gone
                  ? t('sourceControl.views.branches.upstreamGone', '⇄ {{upstream}} (gone)', {
                      upstream: upstream.name
                    })
                  : `⇄ ${upstream.name}`
                : undefined
            }
            tooltip={branch.name}
            onActivate={onToggleBranch}
          />
          {branchExpanded ? (
            <ScmViewRefCommits
              state={commits}
              localBranch={branch}
              showRelativeDates={false}
              listId={JSON.stringify([row.path, branch.id])}
              repo={repo}
              actions={commitActions}
              inHeadHistory={row.current}
              depth={depth + 2}
              onLoadMore={onLoadMore}
            />
          ) : null}
        </>
      ) : null}
      {expanded && !branch && detachedCommits ? (
        <DetachedCommits
          row={row}
          repo={repo}
          depth={depth + 1}
          refreshRevision={refreshRevision}
          commitActions={commitActions}
        />
      ) : null}
    </>
  )
}
