import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { listRuntimeGitTags } from '@/runtime/source-control/git/runtime-git-tag-client'
import { FolderTagDeleteDialog } from '../../../folder/folder-tag-delete-dialog'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import type { ScmViewContentProps } from '../scm-view-registry'
import { SCM_VIEW_INDENT_PX } from '../scm-view-tree-row'
import { useScmViewRepoRead } from '../use-scm-view-repo-read'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { TagNode } from './tag-node'
import { useTagActions } from './use-tag-actions'

/** Tags view for one repository: each tag expands to its commits; Switch, Push and Delete act on it. */
export function TagsView({ repo, refreshRevision, depth }: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  const tags = useScmViewRepoRead(
    repo,
    refreshRevision,
    listRuntimeGitTags,
    t('sourceControl.views.tags.loadFailed', 'Failed to load tags')
  )
  const actions = useTagActions(repo)
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const { resolveSplitTargetGroupId } = useScmViewRowOpening(repo)
  const commitActions = useGitHistoryCommitActions({
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    activeRepoTarget: repo.target,
    ownerConnectionId: repo.connectionId,
    resolveSplitTargetGroupId
  })
  const note = (text: string, tone = 'text-muted-foreground'): React.JSX.Element => (
    <div
      className={`py-1 pr-3 text-xs ${tone}`}
      style={{ paddingLeft: 24 + depth * SCM_VIEW_INDENT_PX }}
    >
      {text}
    </div>
  )
  const toggle = (name: string): void => {
    const next = new Set(expanded)
    if (!next.delete(name)) {
      next.add(name)
    }
    setExpanded(next)
  }
  const list = tags.data

  return (
    <div data-testid="scm-tags-view" aria-busy={tags.loading || undefined}>
      {tags.error ? note(tags.error, 'text-destructive') : null}
      {!list
        ? tags.error
          ? null
          : note(t('sourceControl.views.loading', 'Loading…'))
        : list.length === 0
          ? note(t('sourceControl.views.tags.empty', 'No tags'))
          : list.map((tag) => (
              <TagNode
                key={tag.name}
                tag={tag}
                repo={repo}
                depth={depth}
                expanded={expanded.has(tag.name)}
                loadedAt={tags.loadedAt}
                refreshRevision={refreshRevision}
                actions={actions}
                commitActions={commitActions}
                onToggle={() => toggle(tag.name)}
              />
            ))}
      {actions.pushDialog}
      <FolderTagDeleteDialog
        tag={actions.pendingDelete}
        busy={actions.busy || actions.blocked !== null}
        onCancel={actions.cancelDelete}
        onConfirm={actions.remove}
      />
    </div>
  )
}
