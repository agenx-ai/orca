import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { addAppKeyListener, removeAppKeyListener } from '@/lib/keyboard/app-keyboard-router'
import {
  keybindingMatchesAction,
  keybindingMatchesInput
} from '../../../../../../shared/keybindings/matching'
import {
  ModifierDoubleTapDetector,
  toModifierDoubleTapEvent
} from '../../../../../../shared/keybindings/modifier-double-tap-detector'
import { isDoubleTapBinding } from '../../../../../../shared/keybindings/normalization'
import type { KeybindingOverrides } from '../../../../../../shared/keybindings/types'
import {
  fileExplorerHasRedo,
  fileExplorerHasUndo,
  redoFileExplorer,
  undoFileExplorer
} from '../mutations/fileExplorerUndoRedo'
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

const stickyRenames = new WeakMap<Element, () => void>()

export function registerFileExplorerStickyRename(
  button: HTMLButtonElement,
  rename: () => void
): () => void {
  stickyRenames.set(button, rename)
  return () => {
    stickyRenames.delete(button)
  }
}

export function getFileExplorerRowKeyFocus(tree: HTMLDivElement | null): {
  inTree: boolean
  isFileRowOrViewport: boolean
  renameSticky: (() => void) | undefined
} {
  const focused = document.activeElement
  const inTree = !!focused && tree?.contains(focused) === true
  return {
    inTree,
    isFileRowOrViewport:
      inTree && (focused === tree || focused.matches('[data-index] [data-file-explorer-row]')),
    renameSticky: inTree ? stickyRenames.get(focused) : undefined
  }
}

export function isFileExplorerBareEnter(event: KeyboardEvent, platform: NodeJS.Platform): boolean {
  return keybindingMatchesInput('Enter', event, platform)
}

export function createFileExplorerRenameShortcut(keybindings: KeybindingOverrides) {
  const detector = keybindings['fileExplorer.rename']?.some(isDoubleTapBinding)
    ? new ModifierDoubleTapDetector()
    : null
  const reset = (): void => detector?.reset()
  const process = (event: KeyboardEvent, type: 'keyDown' | 'keyUp') =>
    detector?.process(
      toModifierDoubleTapEvent({
        type,
        code: event.code,
        key: event.key,
        shift: event.shiftKey,
        control: event.ctrlKey,
        alt: event.altKey,
        meta: event.metaKey,
        isAutoRepeat: event.repeat
      }),
      event.timeStamp
    )
  const onKeyUp = (event: KeyboardEvent): void => {
    process(event, 'keyUp')
  }
  if (detector) {
    addAppKeyListener('keyup', onKeyUp)
    window.addEventListener('blur', reset, true)
  }
  return {
    matches(event: KeyboardEvent, platform: NodeJS.Platform): boolean {
      if (event.defaultPrevented || event.isComposing) {
        reset()
        return false
      }
      const detected = process(event, 'keyDown')
      return keybindingMatchesAction(
        'fileExplorer.rename',
        detected ? { doubleTapModifier: detected.modifier } : event,
        platform,
        keybindings
      )
    },
    dispose(): void {
      if (detector) {
        removeAppKeyListener('keyup', onKeyUp)
        window.removeEventListener('blur', reset, true)
      }
    }
  }
}

export function tryHandleFileExplorerUndoRedo(
  e: KeyboardEvent,
  platform: NodeJS.Platform,
  keybindings: KeybindingOverrides
): boolean {
  const wantUndo =
    keybindingMatchesAction('fileExplorer.undo', e, platform, keybindings) && fileExplorerHasUndo()
  const wantRedo =
    keybindingMatchesAction('fileExplorer.redo', e, platform, keybindings) && fileExplorerHasRedo()
  if (wantUndo || wantRedo) {
    e.preventDefault()
    const run = wantRedo ? redoFileExplorer() : undoFileExplorer()
    void run.catch((err: unknown) => {
      toast.error(
        readIpcErrorDetail(err) ??
          translate(
            'auto.components.right.sidebar.useFileExplorerKeys.8adb953095',
            'Operation failed'
          )
      )
    })
    return true
  }
  return false
}

export type FileExplorerKeyClipboard = Pick<FileExplorerClipboardCommands, 'cut' | 'copy' | 'paste'>
// One explorer tree holds keyboard focus at a time, so one typed prefix serves them all.
let typeNavigationBuffer: FileExplorerTypeNavigationBuffer | null = null

function tryHandleFileExplorerClipboardShortcut(args: {
  inTree: boolean
  event: KeyboardEvent
  platform: NodeJS.Platform
  keybindings: KeybindingOverrides
  clipboard: FileExplorerKeyClipboard | undefined
  target: TreeNode | null
}): boolean {
  const { inTree, event, platform, keybindings, clipboard, target } = args
  if (event.defaultPrevented || event.isComposing || !clipboard) {
    return false
  }
  const action = (['cut', 'copy', 'paste'] as const).find((name) =>
    keybindingMatchesAction(`fileExplorer.${name}`, event, platform, keybindings)
  )
  if (!action) {
    return false
  }
  event.preventDefault()
  if (action === 'paste') {
    if (event.repeat) {
      return true
    }
    clipboard.paste(target, { allowOsPaste: inTree })
    return true
  }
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
