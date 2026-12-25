import React, { useState } from 'react'
import { Folder, RefreshCw } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { joinPath } from '@/lib/path'
import { useAppStore } from '@/store/index'
import { detectLanguage } from '../../../../../../../../shared/editor-language/editor-language-detect'
import { isLinkedWorktreeGitSelector } from '../../../../../../../../shared/git/worktrees/git-linked-worktree-selector'
import type { GitStatusEntry } from '../../../../../../../../shared/git/status/git-status-types'
import { openUncommittedEntry } from '../../../listing/open-uncommitted-entry'
import type { SourceControlRowOpenEvent } from '../../../listing/split-open'
import { GitHistoryCommitFiles } from '../../../sync/git-history-commit-files'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmInlineActionContext } from '../scm-inline-action-context'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { ScmViewRowAction } from '../scm-view-row-action'
import { useWorktreeFileOpening } from './use-worktree-file-opening'

const HEAD_REF = 'HEAD'

/**
 * A worktree's uncommitted files, or why they could not be read. `headOid` is HEAD's full object
 * id, null before the first commit.
 */
export type WorktreeChanges =
  | { status: 'ready'; files: readonly GitStatusEntry[]; headOid: string | null }
  | { status: 'error'; error: string }

/**
 * GitLens' "Uncommitted changes" under a worktree: one row per changed file, opening HEAD ↔ working
 * tree in this workspace's editor. `worktree` routes the worktree's Git reads on its own host.
 */
export function WorktreeUncommittedNode({
  repo,
  worktree,
  changes,
  depth,
  onRetry
}: {
  repo: ScmRepo
  worktree: ScmRepo
  changes: WorktreeChanges
  depth: number
  onRetry: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(false)
  const opening = useWorktreeFileOpening(repo, worktree)
  // The runtime Git provider behind HEAD ↔ working tree does not serve a directly connected SSH
  // checkout, so those rows open the Changes diff; an older paired host is told to update.
  const directSsh = worktree.target?.kind === 'local' && Boolean(worktree.connectionId)
  const { compareWorkingBlocked } = useScmInlineActionContext()
  const upgradeBlocked = directSsh ? null : compareWorkingBlocked
  const nodeId = JSON.stringify(['changes', worktree.worktreePath])
  const label = t('sourceControl.views.worktrees.uncommitted', 'Uncommitted changes')
  if (changes.status === 'error') {
    const retry = t('sourceControl.views.worktrees.retry', 'Retry')
    return (
      <ScmViewTreeRow
        nodeId={nodeId}
        data-testid="scm-worktree-changes-error"
        depth={depth}
        icon={<Folder className="size-3.5 text-muted-foreground" />}
        label={
          <span className="text-destructive">
            {t('sourceControl.views.worktrees.statusFailed', 'Failed to read uncommitted changes')}
          </span>
        }
        tooltip={changes.error}
        onActivate={onRetry}
        actions={
          <ScmViewRowAction label={retry} blockedReason={null} onClick={onRetry}>
            <RefreshCw className="size-3" />
          </ScmViewRowAction>
        }
      />
    )
  }
  const { files, headOid } = changes
  const isExternalWorktree = isLinkedWorktreeGitSelector(worktree.worktreeId)
  const getDisabledReason = isExternalWorktree
    ? (entry: GitStatusEntry): string | null =>
        entry.conflictKind || entry.conflictStatus
          ? t(
              'sourceControl.views.worktrees.externalConflictDisabled',
              'Conflicted files in external worktrees cannot be opened in read-only diff'
            )
          : null
    : undefined
  const open = (entry: GitStatusEntry, event: SourceControlRowOpenEvent): void => {
    if (isExternalWorktree) {
      if (entry.conflictKind || entry.conflictStatus) {
        return
      }
      // External worktrees are strictly read-only; never route to conflict/edit file tabs.
      if (!headOid) {
        useAppStore
          .getState()
          .openDiff(
            worktree.worktreeId,
            joinPath(worktree.worktreePath, entry.path),
            entry.path,
            detectLanguage(entry.path),
            entry.area === 'staged',
            {
              ...opening.options(event),
              ...(entry.area === 'staged' && entry.status === 'renamed'
                ? { oldPath: entry.oldPath }
                : {})
            }
          )
        return
      }
      opening.openAgainstRef(entry, { ref: HEAD_REF, label: HEAD_REF, commitOid: headOid }, event)
      return
    }
    // Before the first commit there is no HEAD side to read, so the Changes diff shows the file.
    if (entry.conflictKind || directSsh || !headOid) {
      openUncommittedEntry(
        useAppStore.getState(),
        worktree.worktreeId,
        worktree.worktreePath,
        entry,
        opening.options(event)
      )
      return
    }
    // The tab names the ref itself, as Git does.
    opening.openAgainstRef(entry, { ref: HEAD_REF, label: HEAD_REF, commitOid: headOid }, event)
  }
  return (
    <>
      <ScmViewTreeRow
        nodeId={nodeId}
        data-testid="scm-worktree-changes"
        depth={depth}
        expanded={expanded}
        icon={<Folder className="size-3.5 text-muted-foreground" />}
        label={label}
        description={String(files.length)}
        onActivate={() => setExpanded(!expanded)}
      />
      {expanded && upgradeBlocked ? (
        <div
          data-testid="scm-worktree-changes-blocked"
          className="py-1 pr-3 text-xs text-muted-foreground"
          style={{ paddingLeft: 24 + (depth + 1) * SCM_VIEW_INDENT_PX }}
        >
          {upgradeBlocked}
        </div>
      ) : expanded ? (
        <div style={{ paddingLeft: depth * SCM_VIEW_INDENT_PX }}>
          <GitHistoryCommitFiles
            selectionPrefix={nodeId}
            state={{ status: 'ready', entries: [...files] }}
            getDisabledReason={getDisabledReason}
            onOpenFile={open}
          />
        </div>
      ) : null}
    </>
  )
}
