import type React from 'react'
import { useState } from 'react'
import { Eye, EyeOff, FileClock, FileInput, Minus, Plus, Trash, Undo2 } from 'lucide-react'
import { ContextMenuItem, ContextMenuSeparator } from '@/components/ui/context-menu'
import { MenuItemBlockedReason } from '@/components/ui/menu-item-blocked-reason'
import { useTranslate } from '@/i18n/use-translate'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import {
  canDiscardStatusEntry,
  canStageStatusEntry,
  canUnstageStatusEntry
} from '../../../../../../shared/source-control/listing/source-control-entry-actions'
import { getDiscardAllPaths } from '../../../../../../shared/source-control/listing/source-control-discard-all-sequence'
import { useScmWriteGate } from '../scm/repos/scm-write-gate'
import {
  canIgnoreStatusEntry,
  entryHeadPath,
  useSourceControlEntryBatchActions,
  type SourceControlEntryBatchActions
} from './entry-batch-actions'
import type { SourceControlRowOpenEvent } from './split-open'

/** Several files open as tabs of their own instead of replacing one preview. */
const OPEN_EACH: SourceControlRowOpenEvent = {
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  openAsPermanent: true
}

export type SourceControlEntryMenuTarget = {
  entry: GitStatusEntry
  selected: boolean
  /** Another entry shows this path gone from the working tree (for a staged edit deleted afterwards). */
  workingFileAbsent?: boolean
  onOpen: (entry: GitStatusEntry, event?: SourceControlRowOpenEvent) => void
  onOpenFile?: (entry: GitStatusEntry, event?: SourceControlRowOpenEvent) => void
  onStage: (filePath: string) => Promise<void>
  onUnstage: (filePath: string, oldPath?: string) => Promise<void>
  onDiscard: (entry: GitStatusEntry) => void
}

const EMPTY_WORKING_TREE_ABSENT_PATHS: ReadonlySet<string> = new Set()

function hasWorkingFile(entry: GitStatusEntry, workingFileAbsent = false): boolean {
  return entry.status !== 'deleted' && !entry.submodule && !workingFileAbsent
}

/** The whole selection when the clicked row is part of it, otherwise that row alone. */
export function entryMenuTargets(
  entry: GitStatusEntry,
  selected: boolean,
  batch: SourceControlEntryBatchActions | null
): readonly GitStatusEntry[] {
  return selected && batch && batch.selectedEntries.length > 1 ? batch.selectedEntries : [entry]
}

/**
 * VS Code's scm/resourceState/context for a Changes file: the clicked row's group picks the items,
 * and each applies to the whole selection when the row is part of it. The targets are fixed when
 * the menu opens: clicking an item lands outside the panel, which clears the selection first.
 */
export function SourceControlEntryMenuItems({
  target
}: {
  target: SourceControlEntryMenuTarget
}): React.JSX.Element {
  const t = useTranslate()
  const batch = useSourceControlEntryBatchActions()
  const { writable } = useScmWriteGate()
  const { entry, onOpen, onOpenFile, workingFileAbsent = false } = target
  const [entries] = useState(() => entryMenuTargets(entry, target.selected, batch))
  const [workingTreeAbsentPaths] = useState<ReadonlySet<string>>(
    () => batch?.workingTreeAbsentPaths ?? EMPTY_WORKING_TREE_ABSENT_PATHS
  )
  const multi = entries.length > 1
  const openEach = (open: (entry: GitStatusEntry, event?: SourceControlRowOpenEvent) => void) =>
    multi ? entries.forEach((each) => open(each, OPEN_EACH)) : open(entry)
  const workingFiles = entries.filter((each) =>
    hasWorkingFile(
      each,
      workingTreeAbsentPaths.has(each.path) || (each.path === entry.path && workingFileAbsent)
    )
  )
  const discardable = entries.filter(canDiscardStatusEntry)
  const headLabel = t('sourceControl.changes.openFileHead', 'Open File (HEAD)')
  const writeGroup =
    canStageStatusEntry(entry) ||
    canUnstageStatusEntry(entry) ||
    canDiscardStatusEntry(entry) ||
    (batch !== null && canIgnoreStatusEntry(entry))
  return (
    <>
      <ContextMenuItem onSelect={() => openEach(onOpen)}>
        <Eye className="size-3.5" />
        {t('sourceControl.views.openChanges', 'Open Changes')}
      </ContextMenuItem>
      {onOpenFile && workingFiles.length > 0 ? (
        <ContextMenuItem
          onSelect={() =>
            multi ? workingFiles.forEach((each) => onOpenFile(each, OPEN_EACH)) : onOpenFile(entry)
          }
        >
          <FileInput className="size-3.5" />
          {t('sourceControl.changes.openFile', 'Open File')}
        </ContextMenuItem>
      ) : null}
      {batch?.openAtHead && entryHeadPath(entry) ? (
        <MenuItemBlockedReason
          reason={batch.openAtHeadBlocked}
          label={headLabel}
          side="right"
          render={(props) => (
            <ContextMenuItem
              disabled={props.disabled}
              aria-label={props['aria-label']}
              onSelect={() => batch.openAtHead?.(entries)}
            >
              <FileClock className="size-3.5" />
              {headLabel}
            </ContextMenuItem>
          )}
        />
      ) : null}
      {writeGroup ? <ContextMenuSeparator /> : null}
      {canStageStatusEntry(entry) ? (
        <ContextMenuItem
          disabled={!writable}
          onSelect={() =>
            multi ? void batch?.stageEntries(entries) : void target.onStage(entry.path)
          }
        >
          <Plus className="size-3.5" />
          {t('sourceControl.changes.stageChanges', 'Stage Changes')}
        </ContextMenuItem>
      ) : null}
      {canUnstageStatusEntry(entry) ? (
        <ContextMenuItem
          disabled={!writable}
          onSelect={() =>
            multi
              ? void batch?.unstageEntries(entries)
              : void target.onUnstage(
                  entry.path,
                  entry.status === 'renamed' ? entry.oldPath : undefined
                )
          }
        >
          <Minus className="size-3.5" />
          {t('sourceControl.changes.unstageChanges', 'Unstage Changes')}
        </ContextMenuItem>
      ) : null}
      {canDiscardStatusEntry(entry) ? (
        <ContextMenuItem
          disabled={!writable}
          onSelect={() =>
            multi
              ? batch?.requestDiscardPaths(
                  discardable.every((each) => each.area === 'untracked') ? 'untracked' : 'unstaged',
                  getDiscardAllPaths(discardable, 'unstaged')
                )
              : target.onDiscard(entry)
          }
        >
          {entry.area === 'untracked' ? (
            <Trash className="size-3.5" />
          ) : (
            <Undo2 className="size-3.5" />
          )}
          {t('sourceControl.changes.discardChanges', 'Discard Changes')}
        </ContextMenuItem>
      ) : null}
      {batch && canIgnoreStatusEntry(entry) ? (
        <ContextMenuItem disabled={!writable} onSelect={() => batch.addToGitignore(entries)}>
          <EyeOff className="size-3.5" />
          {t('sourceControl.changes.addToGitignore', 'Add to .gitignore')}
        </ContextMenuItem>
      ) : null}
    </>
  )
}
