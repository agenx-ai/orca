import React from 'react'
import { Cherry, FileDiff, GitBranchPlus, History, Tag, Undo, Undo2 } from 'lucide-react'
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger
} from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { GitResetMode } from '../../../../../../../../shared/git/commands/git-ref-actions'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import { GitHistoryCommitContextMenu } from '../../../sync/git-history-commit-context-menu'
import type { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { commitWriteOffers, commitWriteReasons } from '../scm-view-write-rules'
import { useScmViewWriteSupport } from '../use-scm-view-write-support'
import { useCommitWriteActions, type CommitWriteActions } from './commit-write-actions'

export type CommitNodeActions = ReturnType<typeof useGitHistoryCommitActions>

type Icon = React.ComponentType<{ className?: string }>

function WriteItem({
  icon: ItemIcon,
  label,
  reason,
  disabled,
  destructive,
  testId,
  onSelect
}: {
  icon?: Icon
  label: string
  reason: string | null
  disabled: boolean
  destructive?: boolean
  testId: string
  onSelect: () => void
}): React.JSX.Element {
  return (
    <MenuItemBlockedReason
      reason={reason}
      label={label}
      side="right"
      render={(props) => (
        <ContextMenuItem
          data-testid={testId}
          variant={destructive ? 'destructive' : 'default'}
          disabled={props.disabled || disabled}
          aria-label={props['aria-label']}
          onSelect={onSelect}
        >
          {ItemIcon ? <ItemIcon className="size-3.5" /> : null}
          {label}
        </ContextMenuItem>
      )}
    />
  )
}

/** Undo, cherry-pick, revert, reset and branch/tag here; mounted with the open menu so host probes run then. */
function CommitWriteItems({
  item,
  repo,
  unpushed,
  inHeadHistory,
  writes
}: {
  item: GitHistoryItem
  repo: ScmRepo
  unpushed: boolean
  inHeadHistory: boolean
  writes: CommitWriteActions
}): React.JSX.Element {
  const t = useTranslate()
  const head = useAppStoreKey(
    'gitStatusHeadByWorktree',
    (gitStatusHeadByWorktree) => gitStatusHeadByWorktree[repo.worktreeId] ?? null
  )
  const reasons = commitWriteReasons(useScmViewWriteSupport(repo))
  const offers = commitWriteOffers({ commitId: item.id, head, inHeadHistory })
  const busy = writes.busy
  const resetModes: { mode: GitResetMode; label: string }[] = [
    {
      mode: 'soft',
      label: t('sourceControl.views.commits.resetSoft', 'Soft (keep changes staged)')
    },
    {
      mode: 'mixed',
      label: t('sourceControl.views.commits.resetMixed', 'Mixed (keep changes unstaged)')
    },
    { mode: 'hard', label: t('sourceControl.views.commits.resetHard', 'Hard (discard changes)…') }
  ]
  const resetLabel = t('sourceControl.views.commits.reset', 'Reset Current Branch to Commit')
  return (
    <>
      {offers.undo ? (
        <WriteItem
          icon={Undo2}
          label={t('sourceControl.views.commits.undo', 'Undo Commit')}
          reason={reasons.undo}
          disabled={busy}
          testId="scm-commit-menu-undo"
          onSelect={() => void writes.undo(item, unpushed)}
        />
      ) : null}
      {offers.cherryPick ? (
        <WriteItem
          icon={Cherry}
          label={t('sourceControl.views.commits.cherryPick', 'Cherry Pick Commit')}
          reason={reasons.cherryPick}
          disabled={busy}
          testId="scm-commit-menu-cherry-pick"
          onSelect={() => writes.cherryPick(item)}
        />
      ) : null}
      <WriteItem
        icon={Undo}
        label={t('sourceControl.views.commits.revert', 'Revert Commit')}
        reason={reasons.revert}
        disabled={busy}
        testId="scm-commit-menu-revert"
        onSelect={() => writes.revert(item)}
      />
      {reasons.reset ? (
        <WriteItem
          icon={History}
          label={resetLabel}
          reason={reasons.reset}
          disabled
          testId="scm-commit-menu-reset"
          onSelect={() => {}}
        />
      ) : (
        <ContextMenuSub>
          <ContextMenuSubTrigger data-testid="scm-commit-menu-reset" disabled={busy}>
            <History className="size-3.5" />
            {resetLabel}
          </ContextMenuSubTrigger>
          <ContextMenuSubContent className="min-w-[200px]">
            {resetModes.map(({ mode, label }) => (
              <WriteItem
                key={mode}
                label={label}
                reason={null}
                disabled={busy}
                destructive={mode === 'hard'}
                testId={`scm-commit-menu-reset-${mode}`}
                onSelect={() => void writes.reset(item, mode)}
              />
            ))}
          </ContextMenuSubContent>
        </ContextMenuSub>
      )}
      <ContextMenuSeparator />
      <WriteItem
        icon={GitBranchPlus}
        label={t('sourceControl.views.commits.createBranch', 'Create Branch Here…')}
        reason={reasons.createBranch}
        disabled={busy}
        testId="scm-commit-menu-create-branch"
        onSelect={() => void writes.createBranch(item)}
      />
      <WriteItem
        icon={Tag}
        label={t('sourceControl.views.commits.createTag', 'Create Tag Here…')}
        reason={reasons.createTag}
        disabled={busy}
        testId="scm-commit-menu-create-tag"
        onSelect={() => void writes.createTag(item)}
      />
      <ContextMenuSeparator />
    </>
  )
}

/**
 * A commit row's context menu: Open Changes, the writes on the commit when the row sits in a
 * repository's views, then the history panel's commit menu (open in browser, copy, explain).
 * `repo` is the commit's repository; `inHeadHistory` rows list HEAD's own history.
 */
export function CommitNodeMenu({
  item,
  repo,
  actions,
  unpushed = false,
  inHeadHistory = false
}: {
  item: GitHistoryItem
  repo: ScmRepo
  actions: CommitNodeActions
  unpushed?: boolean
  inHeadHistory?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const writes = useCommitWriteActions()
  return (
    <GitHistoryCommitContextMenu item={item} onAction={actions.handleCommitAction}>
      <ContextMenuItem onSelect={() => void actions.openHistoryCommitDiff(item)}>
        <FileDiff className="size-3.5" />
        {t('sourceControl.views.openChanges', 'Open Changes')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      {writes ? (
        <CommitWriteItems
          item={item}
          repo={repo}
          unpushed={unpushed}
          inHeadHistory={inHeadHistory}
          writes={writes}
        />
      ) : null}
    </GitHistoryCommitContextMenu>
  )
}
