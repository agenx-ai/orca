import React from 'react'
import { FileDiff } from 'lucide-react'
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import { GitHistoryCommitContextMenu } from '../../../sync/git-history-commit-context-menu'
import type { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import type { ScmRepo } from '../../repos/scm-repo-types'

export type CommitNodeActions = ReturnType<typeof useGitHistoryCommitActions>

/**
 * A commit row's context menu: Open Changes on top of the history panel's commit menu (open in
 * browser, copy hash, copy message, explain). `repo` is the commit's repository.
 */
export function CommitNodeMenu({
  item,
  repo: _repo,
  actions
}: {
  item: GitHistoryItem
  repo: ScmRepo
  actions: CommitNodeActions
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <GitHistoryCommitContextMenu item={item} onAction={actions.handleCommitAction}>
      <ContextMenuItem onSelect={() => void actions.openHistoryCommitDiff(item)}>
        <FileDiff className="size-3.5" />
        {t('sourceControl.views.openChanges', 'Open Changes')}
      </ContextMenuItem>
      <ContextMenuSeparator />
    </GitHistoryCommitContextMenu>
  )
}
