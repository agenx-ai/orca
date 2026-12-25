import React, { useCallback, useMemo, useRef } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { listRuntimeGitStashes } from '@/runtime/source-control/git/runtime-git-stash-client'
import type { GitBranchChangeEntry } from '../../../../../../../../shared/git/diff/git-diff-compare-types'
import type {
  GitHistoryItem,
  GitHistoryResult
} from '../../../../../../../../shared/git/history/git-history-types'
import type { GitStashEntry } from '../../../../../../../../shared/git/stash/git-stash'
import type { GitStatusEntry } from '../../../../../../../../shared/git/status/git-status-types'
import type { SourceControlRowOpenEvent } from '../../../listing/split-open'
import { FolderStashDropDialog } from '../../../folder/folder-stash-drop-dialog'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import { useGitHistoryCommitFiles } from '../../../sync/use-git-history-commit-files'
import { useScmStashRevision } from '../../repos/scm-stash-revision'
import type { ScmViewContentProps } from '../scm-view-registry'
import { SCM_VIEW_INDENT_PX } from '../scm-view-tree-row'
import { useScmViewRepoRead } from '../use-scm-view-repo-read'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { StashNode } from './stash-node'
import { stashHistoryItem, stashUntrackedItem } from './stash-rows'
import { useStashActions } from './use-stash-actions'
import type { CommitFileRevision } from '../commits/use-commit-file-actions'

const statusReadIds = new WeakMap<readonly GitStatusEntry[], number>()
let lastStatusReadId = 0

/** One number per status entries list; the store keeps the list while a read finds no change. */
function statusReadIdentity(entries: readonly GitStatusEntry[] | undefined): number {
  if (!entries) {
    return 0
  }
  let id = statusReadIds.get(entries)
  if (id === undefined) {
    id = ++lastStatusReadId
    statusReadIds.set(entries, id)
  }
  return id
}

/** Stashes view for one repository: each stash expands to its files; Apply, Pop and Drop act on it. */
export function StashesView({
  repo,
  refreshRevision,
  depth
}: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  // Also follow worktree changes for a faster reload on stash push/pop than the refs sample.
  const workingTree = useAppStoreKey(
    'gitStatusByWorktree',
    (gitStatusByWorktree) => gitStatusByWorktree[repo.worktreeId]
  )
  const stashRevision = useScmStashRevision(repo.key)
  const stashes = useScmViewRepoRead(
    repo,
    refreshRevision,
    listRuntimeGitStashes,
    t('sourceControl.views.stashes.loadFailed', 'Failed to load stashes'),
    `${statusReadIdentity(workingTree)}:${stashRevision}`
  )
  const actions = useStashActions(repo)
  const { resolveSplitTargetGroupId } = useScmViewRowOpening(repo)
  const commitActions = useGitHistoryCommitActions({
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    activeRepoTarget: repo.target,
    ownerConnectionId: repo.connectionId,
    resolveSplitTargetGroupId
  })
  const entries = stashes.data
  // The commit files hook prunes expansions against a history result; stashes stand in as its items.
  const result = useMemo<GitHistoryResult | null>(
    () =>
      entries
        ? {
            items: entries.map(stashHistoryItem),
            hasIncomingChanges: false,
            hasOutgoingChanges: false,
            hasMore: false,
            limit: entries.length
          }
        : null,
    [entries]
  )
  // Tracked changes compare with the stash's first parent; `-u` files sit in its untracked commit.
  const untrackedFiles = useRef(new WeakSet<GitBranchChangeEntry>())
  const { loadCommitFiles, openCommitFile } = commitActions
  const loadStashFiles = useCallback(
    async (item: GitHistoryItem): Promise<GitBranchChangeEntry[]> => {
      const entry = entries?.find((candidate) => candidate.commit === item.id)
      const untrackedItem = entry ? stashUntrackedItem(entry, item) : null
      const [tracked, untracked] = await Promise.all([
        loadCommitFiles(item),
        untrackedItem ? loadCommitFiles(untrackedItem) : []
      ])
      for (const file of untracked) {
        untrackedFiles.current.add(file)
      }
      return [...tracked, ...untracked]
    },
    [entries, loadCommitFiles]
  )
  const openStashFile = (
    entry: GitStashEntry,
    item: GitHistoryItem,
    file: GitBranchChangeEntry,
    event?: SourceControlRowOpenEvent
  ): void => {
    const untrackedItem = untrackedFiles.current.has(file) ? stashUntrackedItem(entry, item) : null
    openCommitFile(untrackedItem ?? item, file, event)
  }
  const stashFileRevision = (
    entry: GitStashEntry,
    item: GitHistoryItem,
    file: GitBranchChangeEntry
  ): CommitFileRevision => ({
    oid:
      (untrackedFiles.current.has(file) ? stashUntrackedItem(entry, item)?.id : undefined) ??
      item.id,
    label: entry.selector
  })
  const commitFiles = useGitHistoryCommitFiles(result, loadStashFiles)
  const note = (text: string, tone = 'text-muted-foreground'): React.JSX.Element => (
    <div
      className={`py-1 pr-3 text-xs ${tone}`}
      style={{ paddingLeft: 24 + depth * SCM_VIEW_INDENT_PX }}
    >
      {text}
    </div>
  )

  return (
    <div data-testid="scm-stashes-view" aria-busy={stashes.loading || undefined}>
      {stashes.error ? note(stashes.error, 'text-destructive') : null}
      {!entries || !result
        ? stashes.error
          ? null
          : note(t('sourceControl.views.loading', 'Loading…'))
        : entries.length === 0
          ? note(t('sourceControl.views.stashes.empty', 'No stashes'))
          : entries.map((entry, index) => {
              const item = result.items[index]
              return (
                <StashNode
                  key={entry.commit}
                  entry={entry}
                  item={item}
                  depth={depth}
                  expanded={commitFiles.expanded.has(item.id)}
                  files={commitFiles.filesByCommit[item.id]}
                  loadedAt={stashes.loadedAt}
                  actions={actions}
                  commitActions={commitActions}
                  onToggle={() => commitFiles.handleToggleExpand(item)}
                  repo={repo}
                  onOpenFile={(file, event) => openStashFile(entry, item, file, event)}
                  revisionOf={(file) => stashFileRevision(entry, item, file)}
                />
              )
            })}
      <FolderStashDropDialog
        entry={actions.pendingDrop}
        busy={actions.busy || actions.blocked !== null}
        onCancel={actions.cancelDrop}
        onConfirm={actions.drop}
      />
    </div>
  )
}
