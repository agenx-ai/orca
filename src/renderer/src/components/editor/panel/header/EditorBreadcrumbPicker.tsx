import { useCallback, useEffect, useMemo, useRef } from 'react'
import { ChevronRight, CircleAlert, Link, Loader2 } from 'lucide-react'
import { FileTypeIcon, FolderIcon } from '@/components/icons/FileTypeIcon'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isImeCompositionKeyDown } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import type { FilesystemPathFlavor } from '../../../../../../shared/file-access/filesystem-path-flavor'
import {
  findBreadcrumbRowIndexByPath,
  type BreadcrumbSegment,
  type BreadcrumbVisibleRow
} from './editor-path-breadcrumbs'
import { useEditorBreadcrumbPicker } from './use-editor-breadcrumb-picker'

type EditorBreadcrumbPickerProps = {
  activeFile: OpenFile
  viewStateId?: string
  ownerWorktreeId: string
  executionHostId?: ExecutionHostId
  worktreePath: string
  segment: BreadcrumbSegment
  /** The active file lies outside the project; every listed directory does too. */
  outsideProject?: boolean
  /** Owner environment for an outside-project file; its server directory browser lists the folders. */
  outsideProjectEnvironmentId?: string
  /** Spelling the owner host uses for paths, so server reads keep it. */
  outsideProjectPathFlavor?: FilesystemPathFlavor
  onClose: () => void
}

export function EditorBreadcrumbPicker({
  activeFile,
  viewStateId,
  ownerWorktreeId,
  executionHostId,
  worktreePath,
  segment,
  outsideProject = false,
  outsideProjectEnvironmentId,
  outsideProjectPathFlavor,
  onClose
}: EditorBreadcrumbPickerProps): React.JSX.Element {
  const t = useTranslate()
  const {
    dirCache,
    expandedDirs,
    focusedPath,
    setFocusedPath,
    rootLoading,
    rows,
    toggleFolder,
    activateNode,
    loadMoreDirectory
  } = useEditorBreadcrumbPicker({
    activeFile,
    viewStateId,
    ownerWorktreeId,
    executionHostId,
    worktreePath,
    segment,
    outsideProject,
    ...(outsideProjectEnvironmentId === undefined ? {} : { outsideProjectEnvironmentId }),
    ...(outsideProjectPathFlavor === undefined ? {} : { outsideProjectPathFlavor }),
    onClose
  })
  const listRef = useRef<HTMLDivElement | null>(null)
  const rowRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const didInitialScrollRef = useRef(false)
  const normalizedSegmentPath = useMemo(
    () => normalizeRuntimePathForComparison(segment.path),
    [segment.path]
  )

  useEffect(() => {
    if (rootLoading || didInitialScrollRef.current) {
      return
    }
    didInitialScrollRef.current = true
    const activeIndex = findBreadcrumbRowIndexByPath(rows, segment.path)
    const targetRow = activeIndex >= 0 ? rows[activeIndex] : undefined
    const targetEl =
      targetRow?.kind === 'node' ? rowRefs.current.get(targetRow.node.path) : undefined
    if (targetEl) {
      targetEl.scrollIntoView({ block: 'nearest' })
      targetEl.focus({ preventScroll: true })
    } else {
      listRef.current?.focus({ preventScroll: true })
    }
  }, [rootLoading, rows, segment.path])

  const focusNodeAt = useCallback(
    (nextPath: string): void => {
      setFocusedPath(nextPath)
      const el = rowRefs.current.get(nextPath)
      if (el) {
        el.scrollIntoView({ block: 'nearest' })
        el.focus({ preventScroll: true })
      }
    },
    [setFocusedPath]
  )

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (isImeCompositionKeyDown(event)) {
      return
    }
    const isLoadMoreTarget =
      event.target instanceof HTMLElement && event.target.hasAttribute('data-breadcrumb-load-more')
    if (
      isLoadMoreTarget &&
      (event.key === 'Enter' ||
        event.key === ' ' ||
        event.key === 'ArrowLeft' ||
        event.key === 'ArrowRight')
    ) {
      return
    }
    const nodeRows = rows.filter(
      (row): row is Extract<BreadcrumbVisibleRow, { kind: 'node' }> => row.kind === 'node'
    )
    if (nodeRows.length === 0) {
      return
    }
    const currentIndex = findBreadcrumbRowIndexByPath(nodeRows, focusedPath)
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      const next = nodeRows[currentIndex < nodeRows.length - 1 ? currentIndex + 1 : 0]
      focusNodeAt(next.node.path)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      const prev = nodeRows[currentIndex > 0 ? currentIndex - 1 : nodeRows.length - 1]
      focusNodeAt(prev.node.path)
      return
    }
    if (event.key === 'Home') {
      event.preventDefault()
      focusNodeAt(nodeRows[0].node.path)
      return
    }
    if (event.key === 'End') {
      event.preventDefault()
      const last = nodeRows.at(-1)
      if (last) {
        focusNodeAt(last.node.path)
      }
      return
    }
    const currentRow = currentIndex >= 0 ? nodeRows[currentIndex] : undefined
    if (!currentRow) {
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      void activateNode(currentRow.node)
      return
    }
    if (event.key === 'ArrowRight' && currentRow.node.isDirectory) {
      event.preventDefault()
      if (!expandedDirs.has(currentRow.node.path)) {
        toggleFolder(currentRow.node)
      } else {
        const firstChild = dirCache[currentRow.node.path]?.children[0]
        if (firstChild) {
          focusNodeAt(firstChild.path)
        }
      }
      return
    }
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      if (currentRow.node.isDirectory && expandedDirs.has(currentRow.node.path)) {
        toggleFolder(currentRow.node)
      } else if (currentRow.parentPath !== segment.parentDirPath) {
        focusNodeAt(currentRow.parentPath)
      }
    }
  }

  return (
    <div
      ref={listRef}
      role="tree"
      tabIndex={0}
      aria-label={t('editor.breadcrumbs.entriesLabel', 'Directory entries')}
      data-editor-breadcrumb-picker=""
      className="scrollbar-sleek max-h-72 overflow-y-auto py-1 outline-none"
      onKeyDown={handleKeyDown}
    >
      {rootLoading && rows.length === 0 ? (
        <div className="flex items-center gap-1.5 px-2.5 py-2 text-xs text-muted-foreground">
          <Loader2 className="size-3 shrink-0 animate-spin" />
          <span>{t('editor.breadcrumbs.loading', 'Loading...')}</span>
        </div>
      ) : (
        rows.map((row) => {
          if (row.kind === 'empty') {
            return (
              <div
                key={`empty:${row.dirPath}`}
                className="py-1 pr-2 text-xs text-muted-foreground"
                style={{ paddingLeft: `${row.depth * 14 + 24}px` }}
              >
                {t('editor.breadcrumbs.emptyFolder', 'Empty folder')}
              </div>
            )
          }
          if (row.kind === 'error') {
            return (
              <div
                key={`error:${row.dirPath}`}
                className="flex items-center gap-1.5 py-1 pr-2 text-xs text-destructive"
                style={{ paddingLeft: `${row.depth * 14 + 10}px` }}
              >
                <CircleAlert className="size-3 shrink-0" />
                <span className="truncate">{row.message}</span>
              </div>
            )
          }
          if (row.kind === 'load-more') {
            const loadingMore = dirCache[row.dirPath]?.loading === true
            return (
              <button
                key={`more:${row.dirPath}`}
                type="button"
                data-breadcrumb-load-more=""
                disabled={loadingMore}
                className="flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
                style={{ paddingLeft: `${row.depth * 14 + 24}px` }}
                onClick={() => void loadMoreDirectory(row.dirPath, row.depth)}
              >
                {loadingMore ? <Loader2 className="size-3 shrink-0 animate-spin" /> : null}
                <span>{t('editor.breadcrumbs.loadMore', 'Load more...')}</span>
              </button>
            )
          }

          const { node } = row
          const isExpanded = node.isDirectory && expandedDirs.has(node.path)
          const isLoadingDir = node.isDirectory && dirCache[node.path]?.loading === true
          const isFocused =
            focusedPath !== null &&
            normalizeRuntimePathForComparison(focusedPath) ===
              normalizeRuntimePathForComparison(node.path)
          const isCurrentSegment =
            normalizeRuntimePathForComparison(node.path) === normalizedSegmentPath

          return (
            <button
              key={node.path}
              ref={(el) => {
                if (el) {
                  rowRefs.current.set(node.path, el)
                } else {
                  rowRefs.current.delete(node.path)
                }
              }}
              type="button"
              role="treeitem"
              aria-expanded={node.isDirectory ? isExpanded : undefined}
              aria-selected={isFocused}
              data-breadcrumb-picker-item=""
              data-breadcrumb-item-kind={node.isDirectory ? 'directory' : 'file'}
              data-breadcrumb-item-path={node.path}
              className={cn(
                'flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs transition-colors',
                isFocused
                  ? 'bg-accent text-accent-foreground'
                  : 'text-foreground hover:bg-accent/70',
                isCurrentSegment && 'font-medium'
              )}
              style={{ paddingLeft: `${node.depth * 14 + 8}px` }}
              onFocus={() => setFocusedPath(node.path)}
              onMouseEnter={() => setFocusedPath(node.path)}
              onClick={() => void activateNode(node)}
            >
              {node.isDirectory ? (
                <>
                  <ChevronRight
                    className={cn(
                      'size-3 shrink-0 text-muted-foreground transition-transform',
                      isExpanded && 'rotate-90'
                    )}
                  />
                  {isLoadingDir ? (
                    <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
                  ) : (
                    <FolderIcon
                      folderPath={node.name}
                      open={isExpanded}
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                  )}
                </>
              ) : (
                <>
                  <span className="size-3 shrink-0" />
                  {node.isSymlink ? (
                    <Link className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <FileTypeIcon
                      filePath={node.relativePath || node.name}
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                  )}
                </>
              )}
              <span className="min-w-0 flex-1 truncate">{node.name}</span>
            </button>
          )
        })
      )}
    </div>
  )
}
