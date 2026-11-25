import React from 'react'
import { ArrowRightLeft, Check, GitBranch, GitCompare } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'
import type { FolderBranchCommitsState } from '../../../folder/folder-repo-branch-data'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmWriteGate } from '../../repos/scm-write-gate'
import type { CommitNodeActions } from '../commits/commit-node-menu'
import { ScmViewRefCommits } from '../scm-view-ref-commits'
import { ScmViewRowAction } from '../scm-view-row-action'
import { ScmViewTreeRow } from '../scm-view-tree-row'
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
  const gate = useScmWriteGate()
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
  const occupied = branch.worktreePath
    ? t('sourceControl.views.branches.inWorktree', 'Checked out in another worktree')
    : null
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
              current ? null : (
                <>
                  <ScmViewRowAction
                    data-testid="folder-branch-checkout"
                    data-branch={branch.name}
                    label={t('sourceControl.views.branches.switchTo', 'Switch to {{branch}}', {
                      branch: branch.name
                    })}
                    blockedReason={gate.reason ?? occupied}
                    disabled={actions.switchBusy}
                    onClick={() => actions.switchTo(branch)}
                  >
                    <ArrowRightLeft className="size-3" />
                  </ScmViewRowAction>
                  <ScmViewRowAction
                    data-testid="scm-branch-compare-head"
                    label={t('sourceControl.views.branches.compareWithHead', 'Compare with HEAD')}
                    blockedReason={actions.compareBlockedReason}
                    onClick={() => actions.compareWithHead(branch)}
                  >
                    <GitCompare className="size-3" />
                  </ScmViewRowAction>
                </>
              )
            }
          />
        </ContextMenuTrigger>
        <BranchNodeMenu branch={branch} current={current} actions={actions} />
      </ContextMenu>
      {expanded ? (
        <div data-testid="folder-branch-history" data-branch={branch.name}>
          <ScmViewRefCommits
            state={commits}
            repo={repo}
            actions={commitActions}
            depth={depth + 1}
            onLoadMore={onLoadMore}
          />
        </div>
      ) : null}
    </>
  )
}
