import { createElement, useMemo, useState } from 'react'
import type React from 'react'
import { STATUS_COLORS } from '../../../../lib/source-control/paths/git-path-decoration'
import { STATUS_LABELS } from '../../../../../../shared/git/status/git-status-labels'
import {
  flattenSourceControlTree,
  type SourceControlTreeDirectoryNode
} from '../../../../../../shared/source-control/listing/source-control-tree'
import { SOURCE_CONTROL_TREE_INDENT_PX } from '../listing/row-layout'
import { SourceControlTreeDirectoryHeader } from '../listing/tree-directory-rows'
import {
  toPermanentSourceControlRowOpenEvent,
  toSourceControlRowOpenEvent,
  type SourceControlRowOpenEvent
} from '../listing/split-open'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { basename, dirname } from '@/lib/path'
import { cn } from '@/lib/class-names'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  buildCommitFilesTree,
  resolveScmViewsFilesLayout,
  type ScmViewsFilesLayout
} from '@/lib/source-control/scm-view/scm-views-files-layout'
import { useScmViewsFilesLayout } from '../scm/views/scm-views-files-layout-context'
import { useScmViewRowSelection } from '../scm/views/scm-view-row-selection'
import { formatGitHistoryTimestamp } from './git-history-format'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import type { GitBranchChangeEntry } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitFileStatus } from '../../../../../../shared/git/status/git-status-types'

// Matches Changes tree geometry (file padding - dir padding === SOURCE_CONTROL_TREE_INDENT_PX),
// shifted right under the parent commit/stash row (flat list uses pl-9 = 36px).
const COMMIT_TREE_DIRECTORY_PADDING_PX = 24
const COMMIT_TREE_FILE_PADDING_PX = 36

/** A changed file; uncommitted ones (Worktrees) may also be untracked. */
type CommitFileEntry = Omit<GitBranchChangeEntry, 'status'> & { status: GitFileStatus }

export type GitHistoryCommitFilesState<E extends CommitFileEntry = GitBranchChangeEntry> =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; entries: E[] }

/** A file row's inline actions (on hover, focus or selection) and its context menu items. */
export type GitHistoryCommitFileActions<E> = {
  inline: (entry: E) => React.ReactNode
  menu: (entry: E) => React.ReactNode
}

function CommitFileDirectoryRow<E extends CommitFileEntry>({
  node,
  selectionPrefix,
  isCollapsed,
  onToggle
}: {
  node: SourceControlTreeDirectoryNode<E, 'commit'>
  selectionPrefix?: string
  isCollapsed: boolean
  onToggle: () => void
}): React.JSX.Element {
  const { selected, select } = useScmViewRowSelection(
    selectionPrefix === undefined ? undefined : `${selectionPrefix}:dir:${node.path}`
  )
  return (
    <SourceControlTreeDirectoryHeader
      node={node}
      isCollapsed={isCollapsed}
      basePaddingPx={COMMIT_TREE_DIRECTORY_PADDING_PX}
      selected={selected}
      hoverClassName={selectionPrefix === undefined ? 'hover:bg-accent/40' : 'hover:bg-accent'}
      title={node.path}
      testId="git-history-commit-dir"
      dirPath={node.path}
      onToggle={() => {
        select()
        onToggle()
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' && !isCollapsed) {
          event.preventDefault()
          onToggle()
        } else if (event.key === 'ArrowRight' && isCollapsed) {
          event.preventDefault()
          onToggle()
        }
      }}
    />
  )
}

function CommitFileRow<E extends CommitFileEntry>({
  entry,
  selectionPrefix,
  treeDepth,
  fileActions,
  disabledReason,
  onOpen
}: {
  entry: E
  selectionPrefix?: string
  treeDepth?: number
  fileActions?: GitHistoryCommitFileActions<E>
  disabledReason?: string | null
  onOpen: (entry: E, event: SourceControlRowOpenEvent) => void
}): React.JSX.Element {
  const { selected, select } = useScmViewRowSelection(
    selectionPrefix === undefined ? undefined : `${selectionPrefix}:file:${entry.path}`
  )
  const status = entry.status
  const fileName = basename(entry.path)
  const parentDir = dirname(entry.path)
  const dirPath = treeDepth !== undefined || parentDir === '.' ? '' : parentDir
  const disabled = Boolean(disabledReason)

  const row = (
    <button
      type="button"
      disabled={disabled}
      className={cn(
        'group flex w-full min-w-0 items-center gap-1 py-1 pr-3 text-left text-xs transition-colors',
        treeDepth === undefined && 'pl-9',
        disabled
          ? 'cursor-not-allowed opacity-50'
          : [
              'cursor-pointer',
              selectionPrefix === undefined ? 'hover:bg-accent/40' : 'hover:bg-accent'
            ],
        selected && !disabled && 'bg-accent'
      )}
      style={
        treeDepth === undefined
          ? undefined
          : {
              paddingLeft: `${COMMIT_TREE_FILE_PADDING_PX + treeDepth * SOURCE_CONTROL_TREE_INDENT_PX}px`
            }
      }
      data-current={selected || undefined}
      title={disabledReason ? `${entry.path}\n${disabledReason}` : entry.path}
      data-testid="git-history-commit-file"
      onClick={(event) => {
        if (disabled) {
          return
        }
        select()
        onOpen(entry, toSourceControlRowOpenEvent(event))
      }}
      onDoubleClick={(event) => {
        if (disabled) {
          return
        }
        onOpen(entry, toPermanentSourceControlRowOpenEvent(event))
      }}
    >
      {createElement(FileTypeIcon, {
        filePath: entry.path,
        className: 'size-3.5 shrink-0',
        style: { color: STATUS_COLORS[status] }
      })}
      <span className="flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className="min-w-0 truncate text-left text-foreground" dir="rtl">
          <bdi>{fileName}</bdi>
        </span>
        {dirPath && (
          <span
            className="min-w-0 flex-1 truncate text-left text-2xs text-muted-foreground"
            dir="rtl"
          >
            <bdi>{dirPath}</bdi>
          </span>
        )}
      </span>
      <span className="shrink-0 font-mono text-2xs text-[color:var(--git-decoration-added)]">
        {entry.added !== undefined ? `+${entry.added}` : ''}
      </span>
      <span className="shrink-0 font-mono text-2xs text-[color:var(--git-decoration-deleted)]">
        {entry.removed !== undefined ? `−${entry.removed}` : ''}
      </span>
      <span
        className="w-4 shrink-0 text-center text-[10px] font-bold"
        style={{ color: STATUS_COLORS[status] }}
      >
        {STATUS_LABELS[status]}
      </span>
    </button>
  )
  if (!fileActions) {
    return row
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className="group/scm-file relative min-w-0">
          {row}
          <div
            className={cn(
              'absolute inset-y-0 right-0 hidden items-center gap-0.5 bg-accent pr-1 pl-1 group-focus-within/scm-file:flex group-hover/scm-file:flex',
              selected && 'flex'
            )}
          >
            {fileActions.inline(entry)}
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-60">{fileActions.menu(entry)}</ContextMenuContent>
    </ContextMenu>
  )
}

function CommitFilesBody<E extends CommitFileEntry>({
  state,
  selectionPrefix,
  filesLayout,
  fileActions,
  getDisabledReason,
  onOpenFile
}: {
  state: GitHistoryCommitFilesState<E>
  selectionPrefix?: string
  filesLayout: ScmViewsFilesLayout
  fileActions?: GitHistoryCommitFileActions<E>
  getDisabledReason?: (entry: E) => string | null
  onOpenFile: (entry: E, event: SourceControlRowOpenEvent) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [collapsedDirs, setCollapsedDirs] = useState<ReadonlySet<string>>(() => new Set())
  const readyEntries = state.status === 'ready' ? state.entries : null
  const resolvedLayout = readyEntries
    ? resolveScmViewsFilesLayout(filesLayout, readyEntries.length)
    : 'list'
  const treeRoots = useMemo(
    () => (readyEntries && resolvedLayout === 'tree' ? buildCommitFilesTree(readyEntries) : null),
    [readyEntries, resolvedLayout]
  )
  const visibleTreeNodes = useMemo(
    () => (treeRoots ? flattenSourceControlTree(treeRoots, collapsedDirs) : null),
    [treeRoots, collapsedDirs]
  )

  const toggleDir = (key: string): void => {
    setCollapsedDirs((prev) => {
      const next = new Set(prev)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  if (state.status === 'loading') {
    return <div className="h-6" />
  }

  if (state.status === 'error') {
    return (
      <div className="py-1 pl-9 pr-3 text-[11px] text-destructive" title={state.error}>
        {state.error}
      </div>
    )
  }

  if (state.entries.length === 0) {
    return (
      <div className="py-1 pl-9 pr-3 text-[11px] text-muted-foreground">
        {t(
          'auto.components.right.sidebar.GitHistoryCommitFiles.b2c3d4e5f6',
          'No file changes in this commit'
        )}
      </div>
    )
  }

  if (visibleTreeNodes) {
    return (
      <>
        {visibleTreeNodes.map((node) =>
          node.type === 'directory' ? (
            <CommitFileDirectoryRow
              key={node.key}
              node={node}
              selectionPrefix={selectionPrefix}
              isCollapsed={collapsedDirs.has(node.key)}
              onToggle={() => toggleDir(node.key)}
            />
          ) : (
            <CommitFileRow
              key={node.key}
              entry={node.entry}
              selectionPrefix={selectionPrefix}
              treeDepth={node.depth}
              fileActions={fileActions}
              disabledReason={getDisabledReason?.(node.entry) ?? null}
              onOpen={onOpenFile}
            />
          )
        )}
      </>
    )
  }

  return (
    <>
      {state.entries.map((entry) => (
        <CommitFileRow
          key={entry.path}
          entry={entry}
          selectionPrefix={selectionPrefix}
          fileActions={fileActions}
          disabledReason={getDisabledReason?.(entry) ?? null}
          onOpen={onOpenFile}
        />
      ))}
    </>
  )
}

export function GitHistoryCommitFiles<E extends CommitFileEntry = GitBranchChangeEntry>({
  state,
  selectionPrefix,
  author,
  timestamp,
  fileActions,
  getDisabledReason,
  onOpenFile
}: {
  state: GitHistoryCommitFilesState<E>
  selectionPrefix?: string
  author?: string
  timestamp?: number
  fileActions?: GitHistoryCommitFileActions<E>
  getDisabledReason?: (entry: E) => string | null
  onOpenFile: (entry: E, event: SourceControlRowOpenEvent) => void
}): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const filesLayout = useScmViewsFilesLayout()
  const meta = [author, formatGitHistoryTimestamp(timestamp, intlLocale)]
    .filter(Boolean)
    .join(' · ')
  return (
    <div className="border-l border-border/60 bg-muted/20">
      {meta && <div className="py-1 pl-9 pr-3 text-[11px] text-muted-foreground">{meta}</div>}
      <CommitFilesBody
        state={state}
        selectionPrefix={selectionPrefix}
        filesLayout={filesLayout}
        fileActions={fileActions}
        getDisabledReason={getDisabledReason}
        onOpenFile={onOpenFile}
      />
    </div>
  )
}
