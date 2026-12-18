import type React from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { useCallback, useState } from 'react'
import { CLOSE_ALL_CONTEXT_MENUS_EVENT } from '@/lib/overlay-interaction/close-all-context-menus'
import type { InlineInput } from '../mutations/file-explorer-inline-input-row'

const FILE_EXPLORER_ROW_SELECTOR = '[data-file-explorer-row]'

function isInsideFileExplorerRow(target: EventTarget | null): boolean {
  const element =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null
  return element?.closest(FILE_EXPLORER_ROW_SELECTOR) != null
}

type UseFileExplorerBackgroundMenuResult = {
  bgMenuOpen: boolean
  setBgMenuOpen: Dispatch<SetStateAction<boolean>>
  bgMenuPoint: { x: number; y: number }
  handleExplorerBackgroundContextMenuCapture: (event: React.MouseEvent<HTMLDivElement>) => void
  handleExplorerBackgroundDoubleClick: (event: React.MouseEvent<HTMLDivElement>) => void
}

export function useFileExplorerBackgroundMenu({
  worktreePath,
  displayDepth = 0,
  inlineInput,
  startNew
}: {
  displayDepth?: number
  worktreePath: string | null
  inlineInput: InlineInput | null
  startNew: (type: 'file' | 'folder', parentPath: string, depth: number) => void
}): UseFileExplorerBackgroundMenuResult {
  const [bgMenuOpen, setBgMenuOpen] = useState(false)
  const [bgMenuPoint, setBgMenuPoint] = useState({ x: 0, y: 0 })

  const handleExplorerBackgroundContextMenuCapture = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (isInsideFileExplorerRow(event.target)) {
        return
      }
      event.preventDefault()
      window.dispatchEvent(new Event(CLOSE_ALL_CONTEXT_MENUS_EVENT))
      setBgMenuPoint({ x: event.clientX, y: event.clientY })
      setBgMenuOpen(true)
    },
    []
  )

  const handleExplorerBackgroundDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (!worktreePath || inlineInput) {
        return
      }
      if (isInsideFileExplorerRow(event.target)) {
        return
      }
      startNew('file', worktreePath, displayDepth)
    },
    [inlineInput, startNew, worktreePath, displayDepth]
  )

  return {
    bgMenuOpen,
    setBgMenuOpen,
    bgMenuPoint,
    handleExplorerBackgroundContextMenuCapture,
    handleExplorerBackgroundDoubleClick
  }
}
