import { useEffect, useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { useAppStore } from '@/store/index'
import { APP_MENU_PASTE_EVENT } from '@/lib/clipboard/menu/app-menu-paste'
import { APP_MENU_SELECTION_ACTION_EVENT } from '@/lib/app-commands/app-menu-selection-actions'
import { isEditableTarget } from '@/lib/text-input/focus/editable-target'
import type { InlineInput } from '../mutations/file-explorer-inline-input-row'
import type { FileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import {
  fileExplorerKeyTarget,
  findFileExplorerFocusedIndex,
  type FileExplorerKeyClipboard
} from './file-explorer-key-commands'

/** macOS sends Cmd+V, and the Edit menu its Copy and Paste, through the app menu, so the tree never sees a keydown. */
export function useFileExplorerAppMenuClipboard(opts: {
  treeRef: RefObject<HTMLDivElement | null>
  rowProjection: FileExplorerRowProjection
  selectedNode: TreeNode | null
  inlineInput: InlineInput | null
  clipboard: FileExplorerKeyClipboard
}): void {
  const latest = useRef(opts)
  useLayoutEffect(() => {
    latest.current = opts
  })

  useEffect(() => {
    const resolveTarget = (): { node: TreeNode | null } | null => {
      const { treeRef, rowProjection, selectedNode, inlineInput } = latest.current
      const { rightSidebarOpen, rightSidebarTab, rightSidebarExplorerView } = useAppStore.getState()
      const active = document.activeElement
      if (
        !rightSidebarOpen ||
        rightSidebarTab !== 'explorer' ||
        rightSidebarExplorerView !== 'files' ||
        inlineInput ||
        !active ||
        !treeRef.current?.contains(active) ||
        isEditableTarget(active)
      ) {
        return null
      }
      const focusedIndex = findFileExplorerFocusedIndex(treeRef.current, rowProjection)
      return { node: fileExplorerKeyTarget(rowProjection, focusedIndex, selectedNode) }
    }
    const onPaste = (event: Event): void => {
      const target = event.defaultPrevented ? null : resolveTarget()
      if (!target) {
        return
      }
      event.preventDefault()
      latest.current.clipboard.paste(target.node)
    }
    const onSelectionAction = (event: Event): void => {
      if (event.defaultPrevented || !(event instanceof CustomEvent) || event.detail !== 'copy') {
        return
      }
      const target = resolveTarget()
      if (!target) {
        return
      }
      event.preventDefault()
      latest.current.clipboard.copy(target.node)
    }
    window.addEventListener(APP_MENU_PASTE_EVENT, onPaste)
    window.addEventListener(APP_MENU_SELECTION_ACTION_EVENT, onSelectionAction)
    return () => {
      window.removeEventListener(APP_MENU_PASTE_EVENT, onPaste)
      window.removeEventListener(APP_MENU_SELECTION_ACTION_EVENT, onSelectionAction)
    }
  }, [])
}
