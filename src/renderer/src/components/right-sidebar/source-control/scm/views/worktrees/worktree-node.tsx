import React from 'react'
import { Check, FolderGit2, FolderOpen } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { FolderBranchCommitsState } from '../../../folder/folder-repo-branch-data'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { CommitNodeActions } from '../commits/commit-node-menu'
import { CommitsCompareNode, type CommitsCompareWorking } from '../commits/commits-compare-node'
import { useScmInlineActionContext } from '../scm-inline-action-context'
import { ScmViewRefCommits } from '../scm-view-ref-commits'
import { ScmViewRowAction } from '../scm-view-row-action'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { useRefCommitPages } from '../use-ref-commit-pages'
import { useWorktreeFileOpening } from './use-worktree-file-opening'
import { WorktreeNodeMenu, type WorktreeNodeActions } from './worktree-node-menu'
import { WorktreeUncommittedNode, type WorktreeChanges } from './worktree-uncommitted-node'
import { worktreeChildKinds, worktreeRowDescription, type WorktreeRow } from './worktree-rows'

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

/** The branch comparison of a worktree its reads reach: the picked ref ↔ its working tree. */
function WorktreeCompareNode({
  worktree,
  changes,
  ...props
}: Omit<React.ComponentProps<typeof CommitsCompareNode>, 'working'> & {
  worktree: ScmRepo
  changes: WorktreeChanges | null
}): React.JSX.Element {
  const { compareWorkingBlocked } = useScmInlineActionContext()
  const opening = useWorktreeFileOpening(props.repo, worktree)
  const working: CommitsCompareWorking = {
    repo: worktree,
    blockedReason: compareWorkingBlocked,
    revision:
      changes?.status === 'ready'
        ? changes.files.map((file) => `${file.status}:${file.path}`).join('\0')
        : '',
    onOpenFile: opening.openAgainstRef
  }
  return <CommitsCompareNode {...props} working={working} />
}

/**
 * One worktree: name, branch (short SHA when detached), tracking and changes. Expanded, it lists
 * its uncommitted changes, the comparison of its branch and the commits from its HEAD; a detached
 * one lists commits only when `detachedCommits`.
 */
export function WorktreeNode({
  row,
  depth,
  expanded,
  dirty,
  changes,
  statusRepo,
  changesUpgradeReason,
  onRetryChanges,
  branch,
  compareBlockedReason,
  commits,
  repo,
  refreshRevision,
  detachedCommits,
  commitActions,
  actions,
  onToggle,
  onLoadMore
}: {
  row: WorktreeRow
  depth: number
  expanded: boolean
  /** Null when its uncommitted changes are unknown. */
  dirty: boolean | null
  /** Its uncommitted files; null while unknown or when nothing reaches the worktree. */
  changes: WorktreeChanges | null
  /** Routes the worktree's own reads and diffs. */
  statusRepo: ScmRepo | null
  /** Shown when the host lacks external linked-worktree status support. */
  changesUpgradeReason?: string | null
  onRetryChanges: () => void
  /** The checked-out branch's ref; null when detached. */
  branch: GitHistoryItemRef | null
  /** Why the host cannot compare another worktree's branch; null when it can. */
  compareBlockedReason: string | null
  commits: FolderBranchCommitsState | undefined
  repo: ScmRepo
  refreshRevision: number
  /** The host lists commits of a commit OID (older hosts do not), so detached rows expand. */
  detachedCommits: boolean
  commitActions: CommitNodeActions
  actions: WorktreeNodeActions
  onToggle: () => void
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
        : null,
    dirty === null && changesUpgradeReason ? changesUpgradeReason : null
  ]
    .filter(Boolean)
    .join('\n')
  const upstream = branch?.upstream
  const listsCommits = branch !== null || detachedCommits
  // A failed read keeps the node's place to show the error and retry.
  const changeCount = changes ? (changes.status === 'error' ? 1 : changes.files.length) : 0
  // A detached row on a host that cannot list its commits still shows its changes, and expands
  // to read them while they are unknown or explain why the host needs an update.
  const expandable =
    listsCommits ||
    changeCount > 0 ||
    (statusRepo !== null && dirty === null) ||
    Boolean(!statusRepo && changesUpgradeReason)
  const children = expanded
    ? worktreeChildKinds({ changeCount, compare: branch !== null, commits: listsCommits })
    : []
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
            description={
              worktreeRowDescription(row, upstream, dirty, (name) =>
                t('sourceControl.views.branches.upstreamGone', '⇄ {{upstream}} (gone)', {
                  upstream: name
                })
              ) || undefined
            }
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
      {expanded && !statusRepo && changesUpgradeReason ? (
        <div
          data-testid="scm-worktree-changes-upgrade"
          className="py-1 pr-3 text-xs text-muted-foreground"
          style={{ paddingLeft: 24 + (depth + 1) * SCM_VIEW_INDENT_PX }}
        >
          {changesUpgradeReason}
        </div>
      ) : null}
      {children.map((kind) => {
        if (kind === 'changes' && changes && statusRepo) {
          return (
            <WorktreeUncommittedNode
              key={kind}
              repo={repo}
              worktree={statusRepo}
              changes={changes}
              depth={depth + 1}
              onRetry={onRetryChanges}
            />
          )
        }
        if (kind === 'compare' && branch) {
          return compareBlockedReason ? (
            <div
              key={kind}
              data-testid="scm-worktree-compare-upgrade"
              className="py-1 pr-3 text-xs text-muted-foreground"
              style={{ paddingLeft: 24 + (depth + 1) * SCM_VIEW_INDENT_PX }}
            >
              {compareBlockedReason}
            </div>
          ) : statusRepo ? (
            <WorktreeCompareNode
              key={kind}
              worktree={statusRepo}
              changes={changes}
              repo={repo}
              branch={branch.name}
              headRef={row.current ? undefined : branch.id}
              nodeKey={row.path}
              depth={depth + 1}
              refreshRevision={refreshRevision}
            />
          ) : (
            // Nothing reaches this worktree's files, so it compares its branch's commits.
            <CommitsCompareNode
              key={kind}
              repo={repo}
              branch={branch.name}
              headRef={row.current ? undefined : branch.id}
              nodeKey={row.path}
              depth={depth + 1}
              refreshRevision={refreshRevision}
            />
          )
        }
        if (kind === 'commits') {
          return branch ? (
            <ScmViewRefCommits
              key={kind}
              state={commits}
              localBranch={branch}
              showRelativeDates={false}
              listId={JSON.stringify([row.path, branch.id])}
              repo={repo}
              actions={commitActions}
              inHeadHistory={row.current}
              depth={depth + 1}
              onLoadMore={onLoadMore}
            />
          ) : (
            <DetachedCommits
              key={kind}
              row={row}
              repo={repo}
              depth={depth + 1}
              refreshRevision={refreshRevision}
              commitActions={commitActions}
            />
          )
        }
        return null
      })}
    </>
  )
}
