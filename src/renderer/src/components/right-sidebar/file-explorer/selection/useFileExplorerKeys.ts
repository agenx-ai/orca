import { useEffect, useLayoutEffect, useRef } from 'react'
import { getExplorerTreeView } from '@/store/slices/right-sidebar/right-sidebar-route'
import type React from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getShortcutPlatform } from '@/lib/keyboard/shortcut-platform'
import type { InlineInput } from '../mutations/file-explorer-inline-input-row'
import type { TreeNode } from '../tree/file-explorer-types'
import type { FileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import { formatFileExplorerPathsForClipboard } from './file-explorer-selection'
import type { LocalPathOpenOwner } from '@/lib/files/os-open/local-path-open-guard'
import {
  applyFileExplorerNavigation,
  createFileExplorerRowFocusController,
  type SelectionMode
} from './file-explorer-keyboard-navigation'
import { keybindingMatchesAction } from '../../../../../../shared/keybindings/matching'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import { tryHandleFileExplorerDotfilesShortcut } from './file-explorer-dotfiles-shortcut'
import {
  tryHandleFileExplorerFindShortcut,
  tryHandleFileExplorerSearchShortcut,
  type OpenExplorerSearchOptions
} from './file-explorer-search-shortcut'
import {
  createFileExplorerRenameShortcut,
  fileExplorerKeyTarget,
  findFileExplorerFocusedIndex,
  getFileExplorerRowKeyFocus,
  isFileExplorerBareEnter,
  tryHandleFileExplorerTreeKeys,
  tryHandleFileExplorerUndoRedo,
  type FileExplorerKeyClipboard
} from './file-explorer-key-commands'

export function shouldIgnoreFileExplorerKeyTarget(target: EventTarget | null): boolean {
  return (
    isEditableTarget(target) ||
    (target instanceof Element &&
      target.closest('[data-ignore-file-explorer-keys="true"]') !== null)
  )
}

/** Scope all explorer shortcuts to its focused container so editor/terminal input remains untouched. */
export function useFileExplorerKeys(opts: {
  containerRef: React.RefObject<HTMLDivElement | null>
  /** The tree viewport holding the rows; type navigation answers only here. */
  treeRef: React.RefObject<HTMLDivElement | null>
  rowProjection: FileExplorerRowProjection
  expandedPaths: Set<string>
  canToggleDirectories: boolean
  inlineInput: InlineInput | null
  selectedPaths: Set<string>
  selectedNode: TreeNode | null
  activateNode: (node: TreeNode) => void
  moveSelection: (targetPath: string, mode: SelectionMode) => void
  toggleDir: (worktreeId: string, dirPath: string) => void
  startRename: (node: TreeNode) => void
  requestDelete: (node: TreeNode) => void
  requestDeleteAll: (nodes: TreeNode[]) => void
  scrollToIndex: (index: number) => void
  onOpenSearch?: (options?: OpenExplorerSearchOptions) => void
  activeWorktreeId: string | null
  pathOwner: LocalPathOpenOwner
  clipboard?: FileExplorerKeyClipboard
}): void {
  const rightSidebarOpen = useAppStoreKey('rightSidebarOpen')
  const rightSidebarTab = useAppStoreKey('rightSidebarTab')
  const rightSidebarExplorerView = useAppStore(getExplorerTreeView)
  const keybindings = useAppStoreKey('keybindings')

  const rowProjectionRef = useRef(opts.rowProjection)
  rowProjectionRef.current = opts.rowProjection
  const expandedPathsRef = useRef(opts.expandedPaths)
  expandedPathsRef.current = opts.expandedPaths
  const canToggleDirectoriesRef = useRef(opts.canToggleDirectories)
  canToggleDirectoriesRef.current = opts.canToggleDirectories
  const inlineInputRef = useRef(opts.inlineInput)
  inlineInputRef.current = opts.inlineInput
  const selectedPathsRef = useRef(opts.selectedPaths)
  selectedPathsRef.current = opts.selectedPaths
  const selectedNodeRef = useRef(opts.selectedNode)
  selectedNodeRef.current = opts.selectedNode
  const pathOwnerRef = useRef(opts.pathOwner)
  const onOpenSearchRef = useRef(opts.onOpenSearch)
  useLayoutEffect(() => {
    pathOwnerRef.current = opts.pathOwner
    onOpenSearchRef.current = opts.onOpenSearch
  }, [opts.pathOwner, opts.onOpenSearch])
  const startRenameRef = useRef(opts.startRename)
  startRenameRef.current = opts.startRename
  const requestDeleteRef = useRef(opts.requestDelete)
  requestDeleteRef.current = opts.requestDelete
  const requestDeleteAllRef = useRef(opts.requestDeleteAll)
  requestDeleteAllRef.current = opts.requestDeleteAll
  const activateNodeRef = useRef(opts.activateNode)
  activateNodeRef.current = opts.activateNode
  const moveSelectionRef = useRef(opts.moveSelection)
  moveSelectionRef.current = opts.moveSelection
  const toggleDirRef = useRef(opts.toggleDir)
  toggleDirRef.current = opts.toggleDir
  const scrollToIndexRef = useRef(opts.scrollToIndex)
  scrollToIndexRef.current = opts.scrollToIndex
  const activeWorktreeIdRef = useRef(opts.activeWorktreeId)
  activeWorktreeIdRef.current = opts.activeWorktreeId
  const clipboardRef = useRef(opts.clipboard)
  useLayoutEffect(() => {
    clipboardRef.current = opts.clipboard
  }, [opts.clipboard])

  useEffect(() => {
    const renameShortcut = createFileExplorerRenameShortcut(keybindings)
    const findFocusedIndex = (): number | null =>
      findFileExplorerFocusedIndex(opts.containerRef.current, rowProjectionRef.current)

    const focusInExplorer = (): boolean =>
      opts.containerRef.current?.contains(document.activeElement) === true

    const rowFocus = createFileExplorerRowFocusController(
      () => opts.containerRef.current,
      focusInExplorer
    )
    const focusRowAtIndex = (index: number): void => {
      rowFocus.focusRowAtIndex(index)
      const mounted = opts.containerRef.current?.querySelector(`[data-index="${index}"] button`)
      if (!mounted) {
        // Not mounted yet: keep focus on the tree so the next keys still reach it.
        opts.treeRef.current?.focus({ preventScroll: true })
      }
    }

    const isDirExpanded = (path: string): boolean => expandedPathsRef.current.has(path)

    const resolveKeyTarget = (): TreeNode | null =>
      fileExplorerKeyTarget(rowProjectionRef.current, findFocusedIndex(), selectedNodeRef.current)

    const onKeyDown = (e: KeyboardEvent): void => {
      if (!rightSidebarOpen || rightSidebarTab !== 'explorer' || inlineInputRef.current) {
        return
      }
      const platform = getShortcutPlatform()
      if (
        tryHandleFileExplorerFindShortcut({
          event: e,
          platform,
          keybindings,
          containerRef: opts.containerRef,
          onOpenSearch: onOpenSearchRef.current
        })
      ) {
        return
      }
      if (
        rightSidebarExplorerView !== 'files' ||
        shouldIgnoreFileExplorerKeyTarget(e.target) ||
        !focusInExplorer()
      ) {
        return
      }

      const { inTree, isFileRowOrViewport, renameSticky } = getFileExplorerRowKeyFocus(
        opts.treeRef.current
      )
      const bareEnter = isFileExplorerBareEnter(e, platform)
      const node = resolveKeyTarget()
      if (renameSticky && renameShortcut.matches(e, platform)) {
        e.preventDefault()
        renameSticky()
        return
      }
      // Leave native Enter on buttons such as Retry and unbound sticky folders.
      if (inTree && !isFileRowOrViewport && bareEnter) {
        return
      }

      // Undo and dotfiles toggle own the whole shell, including Radix’s scrollbar sibling outside the viewport.
      if (
        tryHandleFileExplorerDotfilesShortcut({
          event: e,
          platform,
          keybindings,
          activeWorktreeId: activeWorktreeIdRef.current,
          containerRef: opts.containerRef
        })
      ) {
        return
      }
      if (tryHandleFileExplorerUndoRedo(e, platform, keybindings)) {
        return
      }

      if (
        isFileRowOrViewport &&
        node &&
        !node.outsideProject &&
        renameShortcut.matches(e, platform)
      ) {
        e.preventDefault()
        startRenameRef.current(node)
        return
      }
      if (
        applyFileExplorerNavigation(
          {
            rowProjection: rowProjectionRef.current,
            activeWorktreeId: activeWorktreeIdRef.current,
            selectedNode: selectedNodeRef.current,
            isExpanded: isDirExpanded,
            canToggleDirectories: canToggleDirectoriesRef.current,
            findFocusedIndex,
            handlers: {
              moveSelection: moveSelectionRef.current,
              toggleDir: toggleDirRef.current,
              scrollToIndex: scrollToIndexRef.current,
              focusRowAtIndex
            }
          },
          e
        )
      ) {
        return
      }

      if (tryHandleFileExplorerSearchShortcut(e, onOpenSearchRef.current)) {
        return
      }
      if (isFileRowOrViewport && node && e.key === ' ' && !e.shiftKey) {
        e.preventDefault()
        activateNodeRef.current(node)
        return
      }

      if (keybindingMatchesAction('fileExplorer.delete', e, platform, keybindings)) {
        const selectedNodes = rowProjectionRef.current.getRowsByPaths(selectedPathsRef.current)
        const targets = selectedNodes.length > 0 ? selectedNodes : node ? [node] : []
        const deletableNodes = targets.filter((target) => !target.outsideProject)
        if (deletableNodes.length > 0) {
          e.preventDefault()
          requestDeleteAllRef.current(deletableNodes)
        }
        return
      }

      if (
        tryHandleFileExplorerTreeKeys(e, {
          inTree,
          platform,
          keybindings,
          clipboard: clipboardRef.current,
          target: node,
          rowProjection: rowProjectionRef.current,
          moveSelection: moveSelectionRef.current,
          focusRowAtIndex,
          scrollToIndex: scrollToIndexRef.current
        })
      ) {
        return
      }

      const wantsCopyRelativePath = keybindingMatchesAction(
        'fileExplorer.copyRelativePath',
        e,
        platform,
        keybindings
      )
      const wantsCopyPath = keybindingMatchesAction(
        'fileExplorer.copyPath',
        e,
        platform,
        keybindings
      )
      if (wantsCopyRelativePath || wantsCopyPath) {
        const selectedNodes = rowProjectionRef.current.getRowsByPaths(selectedPathsRef.current)
        const fallbackNodes = selectedNodes.length > 0 ? selectedNodes : node ? [node] : []
        if (fallbackNodes.length > 0) {
          e.preventDefault()
          window.api.ui.writeClipboardText(
            formatFileExplorerPathsForClipboard(
              fallbackNodes,
              wantsCopyRelativePath ? 'relative' : 'absolute',
              pathOwnerRef.current
            )
          )
          return
        }
      }

      if (
        node &&
        isFileRowOrViewport &&
        platform === 'win32' &&
        bareEnter &&
        !e.defaultPrevented &&
        !e.isComposing
      ) {
        e.preventDefault()
        activateNodeRef.current(node)
      }
    }

    addAppKeyListener('keydown', onKeyDown)
    return () => {
      rowFocus.cancel()
      removeAppKeyListener('keydown', onKeyDown)
      renameShortcut.dispose()
    }
  }, [
    keybindings,
    rightSidebarExplorerView,
    rightSidebarOpen,
    rightSidebarTab,
    opts.containerRef,
    opts.treeRef
  ])
}
