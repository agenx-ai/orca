import React, { useLayoutEffect, useRef } from 'react'
import { useSidebarResize } from '@/hooks/useSidebarResize'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import {
  SCM_PANE_HEADER_PX,
  SCM_PANE_KEYBOARD_STEP_PX,
  SCM_PANE_MIN_BODY_PX,
  resizeScmPanePair,
  scmSashRange,
  type ScmGrowPaneSize,
  type ScmSashPair
} from './scm-pane-layout'
import type { ScmPaneId } from '@/lib/source-control/scm-view/scm-layout-persistence'

type PairElements = { upper: HTMLElement; lower: HTMLElement }
type PairSizes = { upper: ScmGrowPaneSize; lower: ScmGrowPaneSize }
type DragStart = { elements: PairElements; sizes: PairSizes; flexGrow: [string, string] }

function paneElements(sash: HTMLElement, pair: ScmSashPair): PairElements | null {
  const find = (id: ScmPaneId): HTMLElement | null =>
    sash.parentElement?.querySelector<HTMLElement>(`:scope > [data-scm-pane-id="${id}"]`) ?? null
  const upper = find(pair.upper)
  const lower = find(pair.lower)
  return upper && lower ? { upper, lower } : null
}

function bodyPx(pane: HTMLElement): number {
  return Math.max(0, pane.offsetHeight - SCM_PANE_HEADER_PX)
}

function measurePair(elements: PairElements, grow: { upper: number; lower: number }): PairSizes {
  return {
    upper: { bodyPx: bodyPx(elements.upper), grow: grow.upper },
    lower: { bodyPx: bodyPx(elements.lower), grow: grow.lower }
  }
}

function hasRoom(sizes: PairSizes): boolean {
  return sizes.upper.bodyPx + sizes.lower.bodyPx > 2 * SCM_PANE_MIN_BODY_PX
}

function nextGrow(sizes: PairSizes, upperBodyPx: number): { upper: number; lower: number } {
  return resizeScmPanePair({ ...sizes, upperBodyPx, minBodyPx: SCM_PANE_MIN_BODY_PX })
}

/** Drags the boundary between a pair of growing panes; the pair keeps its combined height.
 *  Mount it keyed by layout key and pair, so a change mid-drag unmounts it and cancels the drag. */
export function ScmPaneSash({
  pair,
  grow,
  disabled,
  onResize,
  onReset
}: {
  pair: ScmSashPair
  /** The pair's current grow. */
  grow: { upper: number; lower: number }
  /** Set while the stack is squeezed to fit its headers. */
  disabled: boolean
  onResize: (grow: { upper: number; lower: number }) => void
  /** Double-click returns every pane to its default weight. */
  onReset: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const dragRef = useRef<DragStart | null>(null)
  const handleRef = useRef<HTMLDivElement | null>(null)

  const restoreDrag = (): void => {
    const start = dragRef.current
    dragRef.current = null
    if (start) {
      start.elements.upper.style.flexGrow = start.flexGrow[0]
      start.elements.lower.style.flexGrow = start.flexGrow[1]
    }
  }

  const syncAria = (sizes: PairSizes | null): void => {
    const handle = handleRef.current
    if (!handle || !sizes) {
      return
    }
    const range = scmSashRange(sizes.upper.bodyPx, sizes.lower.bodyPx, SCM_PANE_MIN_BODY_PX)
    handle.setAttribute('aria-valuenow', String(sizes.upper.bodyPx))
    handle.setAttribute('aria-valuemin', String(range.min))
    handle.setAttribute('aria-valuemax', String(range.max))
    handle.setAttribute('aria-disabled', String(disabled || !hasRoom(sizes)))
  }

  const measureCurrent = (): PairSizes | null => {
    const sash = containerRef.current
    const elements = sash ? paneElements(sash, pair) : null
    return elements ? measurePair(elements, grow) : null
  }

  const { containerRef, onResizeStart, isResizing } = useSidebarResize<HTMLDivElement>({
    axis: 'y',
    isOpen: true,
    width: 0,
    minWidth: SCM_PANE_MIN_BODY_PX,
    maxWidth: Infinity,
    deltaSign: 1,
    // Committed from onResizeEnd, which also sees drags that end where they started.
    setWidth: () => {},
    measureStartSize: (sash) => {
      const elements = paneElements(sash, pair)
      if (!elements) {
        return 0
      }
      const sizes = measurePair(elements, grow)
      dragRef.current = {
        elements,
        sizes,
        flexGrow: [elements.upper.style.flexGrow, elements.lower.style.flexGrow]
      }
      return sizes.upper.bodyPx
    },
    measureMaxSize: () => {
      const sizes = dragRef.current?.sizes
      return sizes
        ? scmSashRange(sizes.upper.bodyPx, sizes.lower.bodyPx, SCM_PANE_MIN_BODY_PX).max
        : 0
    },
    applyRenderedSize: (_sash, size) => {
      const start = dragRef.current
      if (!start) {
        return
      }
      const next = nextGrow(start.sizes, size)
      start.elements.upper.style.flexGrow = String(next.upper)
      start.elements.lower.style.flexGrow = String(next.lower)
      syncAria(measurePair(start.elements, next))
    },
    onResizeEnd: (movedTo) => {
      const start = dragRef.current
      if (!start) {
        return
      }
      if (movedTo === null) {
        restoreDrag()
        return
      }
      dragRef.current = null
      onResize(nextGrow(start.sizes, movedTo))
    }
  })

  // Unmounting mid-drag (layout key or pair changed) puts the panes back without saving. A layout
  // cleanup runs before React writes the panes' new styles, so those win over the restored values.
  useLayoutEffect(() => () => restoreDrag(), [])

  useLayoutEffect(() => {
    if (!dragRef.current) {
      syncAria(measureCurrent())
    }
  })

  const startResize = (event: React.MouseEvent): void => {
    const sizes = measureCurrent()
    if (disabled || !sizes || !hasRoom(sizes)) {
      return
    }
    // The drag overlay covers the handle after the first press, so onDoubleClick never fires.
    if (event.detail >= 2) {
      event.preventDefault()
      onReset()
      return
    }
    onResizeStart(event)
  }

  return (
    <div ref={containerRef} data-scm-pane-sash="" className="relative h-0 shrink-0">
      <div
        ref={handleRef}
        role="separator"
        tabIndex={disabled ? -1 : 0}
        aria-orientation="horizontal"
        aria-label={t('sourceControl.panes.resize', 'Resize panes')}
        // VS Code's sash: a 4px band on the boundary, lit on hover, drag and keyboard focus.
        className={cn(
          'absolute inset-x-0 -top-0.5 z-10 h-1 cursor-row-resize bg-transparent outline-none transition-colors hover:bg-ring hover:delay-150 focus-visible:bg-ring aria-disabled:cursor-default aria-disabled:hover:bg-transparent',
          isResizing && 'bg-ring'
        )}
        onMouseDown={startResize}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
            return
          }
          event.preventDefault()
          const sizes = measureCurrent()
          if (disabled || !sizes || !hasRoom(sizes)) {
            return
          }
          const step =
            event.key === 'ArrowDown' ? SCM_PANE_KEYBOARD_STEP_PX : -SCM_PANE_KEYBOARD_STEP_PX
          onResize(nextGrow(sizes, sizes.upper.bodyPx + step))
        }}
      />
    </div>
  )
}
