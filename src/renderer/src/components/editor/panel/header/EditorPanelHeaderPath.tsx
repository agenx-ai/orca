import { ImeInput } from '@/lib/text-input/ime/ime-text-field'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Eye, Pencil } from 'lucide-react'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { useShortcutLabel } from '@/lib/keyboard/useShortcutLabel'
import { isImeCompositionKeyDown } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import {
  getOpenFileExecutionHostId,
  hasOpenFileExecutionHostEvidence
} from '@/lib/workspace/ownership/unified-tab-host-ownership'
import { useTranslate } from '@/i18n/use-translate'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { isVirtualEditorFile } from '@/store/slices/editor/tabs/editor-tab-content-type'
import { useWorktreeById } from '@/store/workspaces/selection/use-selected-worktree'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import { workingFileOwner } from '../editor-working-file-owner'
import { useEditorHeaderFileRename } from './editor-header-file-rename'
import { getEditorHeaderCopyState } from './editor-header'
import { buildBreadcrumbSegments, getBreadcrumbFileSuffix } from './editor-path-breadcrumbs'
import { buildOutsideProjectBreadcrumbSegments } from './editor-path-breadcrumbs-outside'
import { splitPathForDisplay } from './editor-path-display'
import { useOutsideProjectBreadcrumb } from './use-outside-project-breadcrumb'
import { EditorBreadcrumbPicker } from './EditorBreadcrumbPicker'
import { EditorFileLocationMenuItems } from './EditorFileLocationMenuItems'

type EditorPanelHeaderPathProps = {
  activeFile: OpenFile
  viewStateId?: string
  copiedPathVisible: boolean
  canShowMarkdownPreview: boolean
  onCopyPath: () => void
  onOpenMarkdownPreview: () => void
}

type OpenBreadcrumbTarget = {
  fileId: string
  index: number
}

export function EditorPanelHeaderPath({
  activeFile,
  viewStateId,
  copiedPathVisible,
  canShowMarkdownPreview,
  onCopyPath,
  onOpenMarkdownPreview
}: EditorPanelHeaderPathProps): React.JSX.Element {
  const t = useTranslate()
  const [pathMenuOpen, setPathMenuOpen] = useState(false)
  const [pathMenuPoint, setPathMenuPoint] = useState({ x: 0, y: 0 })
  const [openTarget, setOpenTarget] = useState<OpenBreadcrumbTarget | null>(null)
  const skipMenuFocusRestoreRef = useRef(false)
  const breadcrumbNavRef = useRef<HTMLElement | null>(null)
  const headerCopyState = getEditorHeaderCopyState(activeFile, t)
  const displayPath = splitPathForDisplay(headerCopyState.pathLabel)
  const canCopyHeaderPath = headerCopyState.copyText !== null
  // Why: virtual editor tabs use synthetic ids instead of on-disk paths.
  const isVirtualEditorTab = isVirtualEditorFile(activeFile)
  const owner = workingFileOwner(activeFile)
  const executionHostId = hasOpenFileExecutionHostEvidence(activeFile)
    ? getOpenFileExecutionHostId(activeFile)
    : undefined
  const worktree = useWorktreeById(owner.worktreeId, executionHostId)
  const worktreePath = worktree?.path ?? null
  const {
    normalizedFilePath,
    outsideProjectPathSupported,
    outsideProjectPathFlavor,
    outsideProjectEnvironmentId,
    eligibleForBreadcrumbs
  } = useOutsideProjectBreadcrumb({ activeFile, worktreePath })
  const breadcrumbSegments = useMemo(() => {
    if (!eligibleForBreadcrumbs) {
      return null
    }
    if (!outsideProjectPathSupported) {
      return buildBreadcrumbSegments(worktreePath, normalizedFilePath)
    }
    return outsideProjectPathFlavor === null
      ? null
      : buildOutsideProjectBreadcrumbSegments(normalizedFilePath, outsideProjectPathFlavor)
  }, [
    eligibleForBreadcrumbs,
    normalizedFilePath,
    outsideProjectPathFlavor,
    outsideProjectPathSupported,
    worktreePath
  ])
  const lastSegment = breadcrumbSegments?.at(-1)
  const lastSegmentPath = lastSegment?.path ?? null
  const fileSuffix = lastSegment ? getBreadcrumbFileSuffix(activeFile, lastSegment.name, t) : ''
  const openSegmentIndex =
    openTarget !== null && openTarget.fileId === activeFile.id ? openTarget.index : null
  const markdownPreviewShortcutLabel = useShortcutLabel('editor.markdownPreview')
  const {
    canRename,
    currentFileName,
    isRenaming,
    renameInputRef,
    openRenameInput,
    commitRename,
    cancelRename
  } = useEditorHeaderFileRename(activeFile)

  useEffect(() => {
    if (!pathMenuOpen && openSegmentIndex === null) {
      return
    }
    const closeMenu = (): void => {
      setPathMenuOpen(false)
      setOpenTarget(null)
    }
    window.addEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
    return () => window.removeEventListener(CLOSE_ALL_CONTEXT_MENUS_EVENT, closeMenu)
  }, [pathMenuOpen, openSegmentIndex])

  // Why: switching tabs closes the picker, so returning to this file does not reopen it.
  const [openTargetScopeId, setOpenTargetScopeId] = useState(activeFile.id)
  if (openTargetScopeId !== activeFile.id) {
    setOpenTargetScopeId(activeFile.id)
    setOpenTarget(null)
  }

  useEffect(() => {
    const nav = breadcrumbNavRef.current
    if (nav) {
      nav.scrollLeft = nav.scrollWidth
    }
  }, [activeFile.id, activeFile.filePath, worktreePath, lastSegmentPath])

  return (
    <div className="editor-header-text">
      <div
        className="editor-header-path-row"
        onContextMenuCapture={(event) => {
          event.preventDefault()
          window.dispatchEvent(new Event(CLOSE_ALL_CONTEXT_MENUS_EVENT))
          setOpenTarget(null)
          setPathMenuPoint({ x: event.clientX, y: event.clientY })
          setPathMenuOpen(true)
        }}
      >
        {isRenaming ? (
          <ImeInput
            ref={renameInputRef}
            data-editor-header-rename-input="true"
            aria-label={t(
              'auto.components.editor.EditorPanelHeader.1bb1e226ec',
              'Rename file {{value0}}',
              { value0: currentFileName }
            )}
            defaultValue={currentFileName}
            // Span header for long-path rename space instead of sizing to filename.
            className="h-6 w-full min-w-0 max-w-full rounded-md border border-accent/40 bg-input/40 px-1.5 font-mono text-xs text-foreground outline-none focus:border-accent focus:ring-1 focus:ring-ring"
            spellCheck={false}
            onPointerDown={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              // IME candidate-confirming Enter must not commit rename; wait until composition ends.
              if (isImeCompositionKeyDown(event)) {
                return
              }
              if (event.key === 'Enter') {
                event.preventDefault()
                event.stopPropagation()
                commitRename()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                event.stopPropagation()
                cancelRename()
              }
            }}
            onBlur={commitRename}
          />
        ) : breadcrumbSegments !== null && worktreePath !== null ? (
          <nav
            ref={breadcrumbNavRef}
            aria-label={t('editor.breadcrumbs.navigation', 'File path navigation')}
            className="editor-header-path editor-header-breadcrumbs"
            title={headerCopyState.pathTitle}
            onWheel={(event) => {
              const nav = breadcrumbNavRef.current
              if (
                nav &&
                nav.scrollWidth > nav.clientWidth &&
                Math.abs(event.deltaY) > Math.abs(event.deltaX)
              ) {
                nav.scrollLeft += event.deltaY
              }
            }}
          >
            {breadcrumbSegments.map((segment, index) => {
              const isOpen = openSegmentIndex === index
              return (
                <Fragment key={segment.path}>
                  {index > 0 ? (
                    <ChevronRight
                      aria-hidden="true"
                      className="size-3 shrink-0 text-muted-foreground/70"
                    />
                  ) : null}
                  <Popover
                    open={isOpen}
                    onOpenChange={(nextOpen) => {
                      setOpenTarget((current) => {
                        if (nextOpen) {
                          return { fileId: activeFile.id, index }
                        }
                        if (
                          current &&
                          current.fileId === activeFile.id &&
                          current.index === index
                        ) {
                          return null
                        }
                        return current
                      })
                    }}
                  >
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        data-editor-breadcrumb-segment=""
                        data-breadcrumb-segment-path={segment.path}
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1 rounded-sm px-1 py-0.5 transition-colors hover:bg-accent/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
                          isOpen && 'bg-accent text-foreground',
                          segment.isFile && 'text-foreground'
                        )}
                      >
                        {segment.isFile ? (
                          <FileTypeIcon filePath={segment.path} className="size-3.5 shrink-0" />
                        ) : null}
                        <span className={segment.isFile ? 'editor-header-path-file' : undefined}>
                          {segment.name}
                        </span>
                        {segment.isFile && fileSuffix ? (
                          <span className="text-muted-foreground">{fileSuffix}</span>
                        ) : null}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent
                      tone="menu"
                      density="flush"
                      wheelScroll
                      align="start"
                      side="bottom"
                      sideOffset={4}
                      className="w-64"
                    >
                      {isOpen ? (
                        <EditorBreadcrumbPicker
                          key={`${owner.worktreeId}:${executionHostId ?? ''}:${segment.parentDirPath}:${segment.path}`}
                          activeFile={activeFile}
                          viewStateId={viewStateId}
                          ownerWorktreeId={owner.worktreeId}
                          executionHostId={executionHostId}
                          worktreePath={worktreePath}
                          segment={segment}
                          outsideProject={outsideProjectPathSupported}
                          {...(outsideProjectEnvironmentId === null
                            ? {}
                            : { outsideProjectEnvironmentId })}
                          {...(outsideProjectPathSupported && outsideProjectPathFlavor !== null
                            ? { outsideProjectPathFlavor }
                            : {})}
                          onClose={() => setOpenTarget(null)}
                        />
                      ) : null}
                    </PopoverContent>
                  </Popover>
                </Fragment>
              )
            })}
          </nav>
        ) : (
          <button
            type="button"
            className={`editor-header-path${canCopyHeaderPath ? '' : ' editor-header-path--static'}`}
            onClick={canCopyHeaderPath ? onCopyPath : undefined}
            disabled={!canCopyHeaderPath}
            title={headerCopyState.pathTitle}
          >
            <span className="editor-header-path-prefix">{displayPath.prefix}</span>
            <span className="editor-header-path-file">{displayPath.fileName}</span>
          </button>
        )}
        {/* Unmount opacity-hidden toast while renaming or it reserves ~100px for an impossible message. */}
        {!isRenaming && (
          <span
            className={`editor-header-copy-toast${copiedPathVisible ? ' is-visible' : ''}`}
            aria-live="polite"
          >
            {headerCopyState.copyToastLabel}
          </span>
        )}
      </div>
      <DropdownMenu open={pathMenuOpen} onOpenChange={setPathMenuOpen} modal={false}>
        <DropdownMenuTrigger asChild>
          <button
            aria-hidden
            tabIndex={-1}
            className="pointer-events-none fixed size-px opacity-0"
            style={{ left: pathMenuPoint.x, top: pathMenuPoint.y }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          className="min-w-56"
          sideOffset={0}
          align="start"
          onCloseAutoFocus={(event) => {
            if (!skipMenuFocusRestoreRef.current) {
              return
            }
            skipMenuFocusRestoreRef.current = false
            event.preventDefault()
          }}
        >
          <DropdownMenuItem
            disabled={!canRename}
            onSelect={() => {
              skipMenuFocusRestoreRef.current = true
              setOpenTarget(null)
              openRenameInput()
            }}
          >
            <Pencil className="w-3.5 h-3.5 mr-1.5" />
            {t('auto.components.editor.EditorPanelHeader.84cdc0794b', 'Rename')}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {!isVirtualEditorTab && (
            <EditorFileLocationMenuItems file={activeFile} onCopyPath={onCopyPath} />
          )}
          {canShowMarkdownPreview && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={onOpenMarkdownPreview}>
                <Eye className="w-3.5 h-3.5 mr-1.5" />
                {t('auto.components.editor.EditorPanelHeader.4157f3cbf3', 'Open Markdown Preview')}
                <DropdownMenuShortcut>{markdownPreviewShortcutLabel}</DropdownMenuShortcut>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
