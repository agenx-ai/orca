import { useLayoutEffect } from 'react'
import {
  loadScmWorkspaceLayout,
  saveScmWorkspaceLayout,
  type ScmPaneId
} from '@/lib/source-control/scm-view/scm-layout-persistence'

const SAVE_DELAY_MS = 200

function savePaneScrollTop(scopeKey: string, paneId: ScmPaneId, scrollTop: number): void {
  const saved = loadScmWorkspaceLayout(scopeKey).paneScrollTops ?? {}
  saveScmWorkspaceLayout(scopeKey, { paneScrollTops: { ...saved, [paneId]: scrollTop } })
}

function subscribePaneScroll(
  element: HTMLElement,
  layoutKey: string,
  paneId: ScmPaneId
): () => void {
  const saved = loadScmWorkspaceLayout(layoutKey).paneScrollTops?.[paneId] ?? 0
  let target: number | null = saved > 0 ? saved : null
  let persisted = saved
  let programmatic: number | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let dirty = false
  let latest = saved
  let contentObserver: MutationObserver | null = null
  let sizeObserver: ResizeObserver | null = null

  const stopRestoring = (): void => {
    target = null
    contentObserver?.disconnect()
    contentObserver = null
    sizeObserver?.disconnect()
    sizeObserver = null
  }

  const flush = (): void => {
    timer = null
    if (!dirty) {
      return
    }
    dirty = false
    if (latest === persisted) {
      return
    }
    persisted = latest
    savePaneScrollTop(layoutKey, paneId, latest)
  }

  const restore = (): void => {
    if (target === null || element.clientHeight === 0) {
      return
    }
    const max = Math.max(0, element.scrollHeight - element.clientHeight)
    const next = Math.min(target, max)
    if (Math.abs(element.scrollTop - next) > 0.5) {
      programmatic = next
      element.scrollTop = next
    }
    if (max >= target) {
      stopRestoring()
    }
  }

  const onScroll = (): void => {
    // A hidden (collapsed) body can reset scrollTop; that is not a user scroll.
    if (element.clientHeight === 0) {
      return
    }
    if (programmatic !== null && Math.abs(element.scrollTop - programmatic) <= 1) {
      programmatic = null
      return
    }
    if (target !== null) {
      const max = Math.max(0, element.scrollHeight - element.clientHeight)
      const clamped = Math.min(target, max)
      // Clamping while content is still empty/short is not user input; keep restoring.
      if (Math.abs(element.scrollTop - clamped) <= 1) {
        programmatic = null
        return
      }
    }
    programmatic = null
    stopRestoring()
    latest = element.scrollTop
    if (!dirty && latest === persisted) {
      return
    }
    dirty = true
    timer ??= setTimeout(flush, SAVE_DELAY_MS)
  }

  element.addEventListener('scroll', onScroll, { passive: true })
  if (target !== null) {
    // Child changes, virtualized style.height updates and uncollapsing all re-attempt restore.
    contentObserver = new MutationObserver(restore)
    contentObserver.observe(element, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style']
    })
    sizeObserver = new ResizeObserver(restore)
    sizeObserver.observe(element)
    restore()
  } else if (element.scrollTop > 0) {
    // Reused DOM across workspaces must reset to top when the new scope has no saved offset.
    programmatic = 0
    element.scrollTop = 0
  }

  return () => {
    element.removeEventListener('scroll', onScroll)
    contentObserver?.disconnect()
    sizeObserver?.disconnect()
    if (timer !== null) {
      clearTimeout(timer)
    }
    flush()
  }
}

/**
 * Restores and persists a pane's scroll offset under the workspace layout key. A saved offset
 * survives an empty or short list at mount: browser clamping during pending restore is ignored,
 * and the target is re-applied as content grows until reached or the user scrolls elsewhere.
 */
export function useScmPaneScrollTop(
  element: HTMLElement | null,
  layoutKey: string,
  paneId: ScmPaneId
): void {
  useLayoutEffect(
    () => (element ? subscribePaneScroll(element, layoutKey, paneId) : undefined),
    [element, layoutKey, paneId]
  )
}
