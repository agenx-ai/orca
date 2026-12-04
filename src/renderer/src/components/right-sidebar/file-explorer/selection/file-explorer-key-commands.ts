import { keybindingMatchesAction } from '../../../../../../shared/keybindings/matching'
import type { KeybindingOverrides } from '../../../../../../shared/keybindings/types'
import type { FileExplorerClipboardCommands } from '../mutations/use-file-explorer-clipboard-commands'
import { getFileExplorerRowLabel } from '../tree/file-explorer-compact-rows'
import type { FileExplorerRowProjection } from '../tree/file-explorer-row-projection'
import type { TreeNode } from '../tree/file-explorer-types'
import type { SelectionMode } from './file-explorer-keyboard-navigation'
import {
  appendFileExplorerTypeNavigationKey,
  findFileExplorerTypeNavigationIndex,
  isFileExplorerTypeNavigationKey,
  type FileExplorerTypeNavigationBuffer
} from './file-explorer-type-navigation'

/** Virtual-row index of the focused row; inline rename has no TreeNode and falls back to the row above. */
export function findFileExplorerFocusedIndex(
  container: HTMLElement | null,
  rowProjection: FileExplorerRowProjection
): number | null {
  const el = document.activeElement
  if (!el || !container?.contains(el)) {
    return null
  }
  const raw = el.closest<HTMLElement>('[data-index]')?.dataset.index
  if (raw === undefined) {
    return null
  }
  const idx = Number(raw)
  if (rowProjection.getRowAtIndex(idx) === null) {
    return idx > 0 ? idx - 1 : null
  }
  return idx
}

/** The focused row, except that a compact row's selected segment stands in for the row's last folder. */
export function fileExplorerKeyTarget(
  rowProjection: FileExplorerRowProjection,
  focusedIndex: number | null,
  selectedNode: TreeNode | null
): TreeNode | null {
  if (
    selectedNode &&
    focusedIndex !== null &&
    rowProjection.getIndexByPath(selectedNode.path) === focusedIndex
  ) {
    return selectedNode
  }
  return (focusedIndex !== null ? rowProjection.getRowAtIndex(focusedIndex) : null) ?? selectedNode
}

export type FileExplorerKeyClipboard = Pick<FileExplorerClipboardCommands, 'cut' | 'copy' | 'paste'>
// One explorer tree holds keyboard focus at a time, so one typed prefix serves them all.
let typeNavigationBuffer: FileExplorerTypeNavigationBuffer | null = null

function tryHandleFileExplorerClipboardShortcut(args: {
  event: KeyboardEvent
  platform: NodeJS.Platform
  keybindings: KeybindingOverrides
  clipboard: FileExplorerKeyClipboard | undefined
  target: TreeNode | null
}): boolean {
  const { event, platform, keybindings, clipboard, target } = args
  const action = clipboard
    ? (['cut', 'copy', 'paste'] as const).find((name) =>
        keybindingMatchesAction(`fileExplorer.${name}`, event, platform, keybindings)
      )
    : undefined
  if (!clipboard || !action) {
    return false
  }
  event.preventDefault()
  clipboard[action](target)
  return true
}

type TypeNavigationContext = {
  /** Focus is in the tree viewport or one of its rows, not the toolbar or filter around it. */
  inTree: boolean
  rowProjection: FileExplorerRowProjection
  /** The focused row (or selection); type navigation searches from it. */
  target: TreeNode | null
  moveSelection: (targetPath: string, mode: SelectionMode) => void
  focusRowAtIndex: (index: number) => void
  scrollToIndex: (index: number) => void
}

/** Cut/Copy/Paste shortcuts, then printable keys for type-to-navigate; returns whether the key was taken. */
export function tryHandleFileExplorerTreeKeys(
  e: KeyboardEvent,
  ctx: TypeNavigationContext & {
    platform: NodeJS.Platform
    keybindings: KeybindingOverrides
    clipboard: FileExplorerKeyClipboard | undefined
  }
): boolean {
  return (
    tryHandleFileExplorerClipboardShortcut({ ...ctx, event: e }) ||
    applyFileExplorerTypeNavigation(ctx, e)
  )
}

/** Printable keys jump to the next visible row whose label starts with what was typed. */
function applyFileExplorerTypeNavigation(ctx: TypeNavigationContext, e: KeyboardEvent): boolean {
  if (!ctx.inTree || e.defaultPrevented || e.isComposing || !isFileExplorerTypeNavigationKey(e)) {
    return false
  }
  const { rowProjection: rows, target: current } = ctx
  typeNavigationBuffer = appendFileExplorerTypeNavigationKey(
    typeNavigationBuffer,
    e.key,
    Date.now()
  )
  const index = findFileExplorerTypeNavigationIndex({
    text: typeNavigationBuffer.text,
    currentIndex: current ? rows.getIndexByPath(current.path) : null,
    count: rows.getVisibleCount(),
    getLabel: (i) => {
      const row = rows.getRowAtIndex(i)
      return row ? getFileExplorerRowLabel(row) : null
    }
  })
  const target = index === null ? null : rows.getRowAtIndex(index)
  if (index === null || !target) {
    return false
  }
  e.preventDefault()
  ctx.moveSelection(target.path, 'replace')
  // A far row mounts only once scrolled to; focusing it first would drop focus out of the tree.
  ctx.scrollToIndex(index)
  requestAnimationFrame(() => ctx.focusRowAtIndex(index))
  return true
}
