import { GitCompare } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import { editorViewTab } from '@/store/slices/editor/tabs/editor-view-placement'
import { joinPath } from '@/lib/path'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openUncommittedEntry } from '@/components/right-sidebar/source-control/listing/open-uncommitted-entry'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import type { GitStatusEntry } from '../../../../../shared/git/status/git-status-types'
import { findDiffTabStatusEntry, findOpenChangesEntry } from './editor-git-entry-route'
import type { GitBlameTarget } from '../blame/git-blame-target'
import { useDiffTabGitActions } from './use-editor-git-entry-actions'
import { EditorGitEntryButtons } from './EditorGitEntryButtons'

/** Stage / Unstage / Discard in a single-file uncommitted diff's title bar. */
export function EditorDiffGitActions({ file }: { file: OpenFile }): React.JSX.Element | null {
  const { entries, actions } = useDiffTabGitActions(file, true)
  const entry = findDiffTabStatusEntry(entries, file)
  return (
    <>
      {entry ? <EditorGitEntryButtons entry={entry} actions={actions} variant="header" /> : null}
      {actions.dialog}
    </>
  )
}

/**
 * Source Control's row open, except that a new Markdown file opens its working diff too: the
 * editor already shows the file itself.
 */
export function openEntryChanges(
  state: AppState,
  worktreeId: string,
  worktreePath: string,
  entry: GitStatusEntry,
  options: Parameters<AppState['openDiff']>[5]
): void {
  if (entry.conflictKind && entry.conflictStatus) {
    openUncommittedEntry(state, worktreeId, worktreePath, entry, options)
    return
  }
  const staged = entry.area === 'staged'
  state.openDiff(
    worktreeId,
    joinPath(worktreePath, entry.path),
    entry.path,
    detectLanguage(entry.path),
    staged,
    { ...options, ...(staged && entry.status === 'renamed' ? { oldPath: entry.oldPath } : {}) }
  )
}

/** VS Code's git.openChange in an editor title: open this file's uncommitted diff. */
export function EditorOpenChangesButton({
  file,
  viewStateId,
  target
}: {
  file: OpenFile
  viewStateId: string
  /** From `useOpenChangesTarget`. */
  target: GitBlameTarget | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const git = target?.git
  const worktreeId = git?.worktreeId ?? null
  const entry = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    worktreeId && target
      ? findOpenChangesEntry(gitStatusByWorktree[worktreeId], target.relativePath)
      : null
  )
  if (!git || !worktreeId || !entry) {
    return null
  }
  const label = t('editor.gitBlame.hover.openWorkingChanges', 'Open Changes')
  const open = (): void => {
    const state = useAppStore.getState()
    const tab = editorViewTab(state, file.id, viewStateId)
    // Beside this view, on the host that answered the status; as the blame hover's Open Changes.
    openEntryChanges(state, worktreeId, git.worktreePath, entry, {
      ...listingHost(git),
      placementWorkspaceId: tab?.worktreeId ?? file.worktreeId,
      targetGroupId: tab?.groupId
    })
  }
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors flex-shrink-0"
            onClick={open}
            aria-label={label}
          >
            <GitCompare size={14} />
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
