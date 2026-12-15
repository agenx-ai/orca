import type React from 'react'
import { dirname } from '@/lib/path'
import { cn } from '@/lib/class-names'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { FileExplorerRowContextMenu } from '../panel/file-explorer-row-context-menu'
import type { TreeNode } from '../tree/file-explorer-types'
import type { NameMatch } from './name-match-results'
import type { NameMatchRowActions } from './use-name-match-row-actions'

const noop = (): void => {}

function HighlightedName({ match }: { match: NameMatch }): React.JSX.Element {
  const parts: React.ReactNode[] = []
  let cursor = 0
  for (const [start, end] of match.ranges) {
    if (start > cursor) {
      parts.push(match.name.slice(cursor, start))
    }
    parts.push(
      <mark key={start} className="rounded-[2px] bg-annotation-highlight/30 px-0 text-foreground">
        {match.name.slice(start, end)}
      </mark>
    )
    cursor = end
  }
  if (cursor < match.name.length) {
    parts.push(match.name.slice(cursor))
  }
  return <>{parts}</>
}

export function CombinedSearchNameRow({
  match,
  node,
  optionProps,
  className,
  onDoubleClick,
  rowActions,
  workspaceId,
  onMenuClosed
}: {
  match: NameMatch
  node: TreeNode | null
  optionProps: React.ComponentPropsWithoutRef<'div'>
  className: string
  onDoubleClick: React.MouseEventHandler<HTMLDivElement>
  rowActions: NameMatchRowActions
  workspaceId: string | null
  onMenuClosed: () => void
}): React.JSX.Element {
  const content = (
    <div
      {...optionProps}
      title={match.relativePath}
      className={className}
      draggable={node !== null}
      onDragStart={node ? (event) => rowActions.dragStart(event, node, workspaceId) : undefined}
      onDoubleClick={onDoubleClick}
    >
      <FileTypeIcon
        filePath={match.relativePath}
        className="size-3.5 shrink-0 text-muted-foreground"
      />
      <span
        className={cn(
          'min-w-0 shrink truncate',
          match.ignored ? 'pr-0.5 italic text-muted-foreground' : 'text-foreground'
        )}
      >
        <HighlightedName match={match} />
      </span>
      {match.dir ? (
        <span className="min-w-0 flex-1 basis-0 truncate text-2xs text-muted-foreground">
          {match.dir}
        </span>
      ) : null}
    </div>
  )
  if (!node) {
    return content
  }
  return (
    <ContextMenu onOpenChange={(open) => !open && onMenuClosed()}>
      <ContextMenuTrigger asChild>{content}</ContextMenuTrigger>
      <FileExplorerRowContextMenu
        node={node}
        isExpanded={false}
        deleteShortcutLabel={rowActions.deleteShortcutLabel}
        connectionId={rowActions.connectionId}
        runtimeDownloadContext={rowActions.runtimeDownloadContext}
        canOpenInOrcaBrowser={rowActions.canOpenInOrcaBrowser(node.path)}
        canCollapseFolderSubtree={false}
        targetDir={dirname(node.path)}
        targetDepth={node.depth}
        selectionSize={1}
        onViewFile={() => rowActions.open(node, false)}
        onCopyPaths={(pathKind) => rowActions.copyPaths(node, pathKind)}
        onCut={rowActions.clipboard ? () => rowActions.clipboard?.cut(node, 'single') : undefined}
        onCopy={rowActions.clipboard ? () => rowActions.clipboard?.copy(node, 'single') : undefined}
        onPaste={rowActions.clipboard ? () => rowActions.clipboard?.paste(node) : undefined}
        canPaste={rowActions.clipboard?.canPaste ?? false}
        onStartNew={rowActions.startNew}
        onStartRename={rowActions.startRename}
        onDuplicate={rowActions.duplicate}
        onAddFolderAsProject={noop}
        canAddAsProject={false}
        onOpenInTerminal={noop}
        onRequestDelete={() => rowActions.requestDelete(node)}
        onCollapseFolderSubtree={noop}
        onFindInFolder={noop}
      />
    </ContextMenu>
  )
}
