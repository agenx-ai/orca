import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { DropdownMenuCheckboxItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/class-names'
import {
  loadScmWorkspaceLayout,
  saveScmWorkspaceLayout,
  type ScmPaneId,
  type ScmPaneLayoutState
} from '@/lib/source-control/scm-view/scm-layout-persistence'
import {
  EMPTY_SCM_PANE_LAYOUT,
  SCM_PANE_HEADER_PX,
  SCM_PANE_MIN_BODY_PX,
  resolveScmPaneLayout,
  scmPaneFitScale,
  scmSashPairs,
  type ResolvedScmPane
} from './scm-pane-layout'
import { ScmPaneCollapsedContext } from './scm-pane-collapsed'
import { ScmPaneHeader } from './scm-pane-header'
import { subscribeScmPaneReveal } from './scm-pane-reveal'
import { ScmPaneSash } from './scm-pane-sash'
import { useScmPaneScrollTop } from './use-scm-pane-scroll'

export type ScmPaneSpec = {
  id: ScmPaneId
  /** May change while mounted, e.g. the third pane names its current view. */
  title: React.ReactNode
  /** Muted text after the title, as VS Code shows a view's description. */
  description?: React.ReactNode
  /** Header icon buttons, shown while the pane is hovered or focused. */
  actions?: React.ReactNode
  /**
   * Header controls shown even while collapsed (e.g. the views pane's icon strip); with
   * `hideActionsUntilRevealed` they take no room until revealed, like the other actions.
   */
  persistentActions?: React.ReactNode
  /** The header's actions take no room until revealed (see ScmPaneHeader). */
  hideActionsUntilRevealed?: boolean
  /** Items for the pane's "…" menu; the pane visibility toggles follow them. */
  menu?: React.ReactNode
  /** Used until the user shows or hides the pane. Defaults to true. */
  visibleByDefault?: boolean
  /** Controlled visibility: the menu toggles call onVisibleChange instead of saving. */
  visible?: boolean
  onVisibleChange?: (visible: boolean) => void
  /** Fixed body height (see scmLockedBodyPx); null or absent lets the pane grow and drag. */
  lockedBodyPx?: number | null
  /** The pane's content scrolls itself (Changes), so the stack leaves its body's offset alone. */
  managesOwnScroll?: boolean
  children: React.ReactNode
}

function loadPanes(layoutKey: string): ScmPaneLayoutState {
  return loadScmWorkspaceLayout(layoutKey).panes ?? EMPTY_SCM_PANE_LAYOUT
}

function paneVisible(spec: ScmPaneSpec, layout: ScmPaneLayoutState): boolean {
  if (spec.visible !== undefined) {
    return spec.visible
  }
  const hidden = layout.hidden[spec.id]
  return hidden === undefined ? (spec.visibleByDefault ?? true) : !hidden
}

/** `scale` < 1 squeezes locked bodies and minimum bodies so every header stays on screen. */
function paneStyle(pane: ResolvedScmPane, scale: number): React.CSSProperties {
  if (pane.mode === 'header') {
    return { flex: 'none' }
  }
  if (pane.mode === 'locked') {
    return { flex: 'none', height: SCM_PANE_HEADER_PX + pane.bodyPx * scale }
  }
  // The header is the basis, so free space splits between bodies by grow.
  return {
    flex: `${pane.grow} 1 ${SCM_PANE_HEADER_PX}px`,
    minHeight: SCM_PANE_HEADER_PX + SCM_PANE_MIN_BODY_PX * scale
  }
}

function useElementHeight(): [React.RefObject<HTMLDivElement | null>, number | null] {
  const ref = useRef<HTMLDivElement | null>(null)
  const [height, setHeight] = useState<number | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) {
      return
    }
    const observer = new ResizeObserver(() => setHeight(element.clientHeight))
    observer.observe(element)
    setHeight(element.clientHeight)
    return () => observer.disconnect()
  }, [])
  return [ref, height]
}

/** A pane body; its scroll offset persists unless the pane's content scrolls itself. */
function ScmPaneBody({
  bodyId,
  layoutKey,
  paneId,
  collapsed,
  managesOwnScroll,
  children
}: {
  bodyId: string
  layoutKey: string
  paneId: ScmPaneId
  collapsed: boolean
  managesOwnScroll: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  useScmPaneScrollTop(managesOwnScroll ? null : element, layoutKey, paneId)
  return (
    <div
      id={bodyId}
      ref={setElement}
      className={cn('scrollbar-sleek min-h-0 flex-1 overflow-auto', collapsed && 'hidden')}
    >
      <ScmPaneCollapsedContext.Provider value={collapsed}>
        {children}
      </ScmPaneCollapsedContext.Provider>
    </div>
  )
}

/** Vertically stacked, collapsible, resizable panes; the stack never scrolls, each body does.
 *  Collapse, visibility and sizes persist under `layoutKey` (see scmLayoutScopeKey). */
export function ScmPaneStack({
  layoutKey,
  panes,
  className
}: {
  layoutKey: string
  panes: readonly ScmPaneSpec[]
  className?: string
}): React.JSX.Element {
  const idPrefix = useId()
  const [stackRef, stackHeight] = useElementHeight()
  const [stored, setStored] = useState(() => ({ key: layoutKey, layout: loadPanes(layoutKey) }))
  let layout = stored.layout
  if (stored.key !== layoutKey) {
    layout = loadPanes(layoutKey)
    setStored({ key: layoutKey, layout })
  }

  const update = (next: ScmPaneLayoutState): void => {
    setStored({ key: layoutKey, layout: next })
    saveScmWorkspaceLayout(layoutKey, { panes: next })
  }

  const specs = new Map(panes.map((spec) => [spec.id, spec]))
  const visibleIds = new Set(panes.filter((spec) => paneVisible(spec, layout)).map((s) => s.id))
  // An empty stack would have no menu to bring a pane back.
  if (visibleIds.size === 0 && panes.length > 0) {
    visibleIds.add(panes[0].id)
  }
  const resolved = resolveScmPaneLayout(
    panes.map((spec) => ({
      id: spec.id,
      visible: visibleIds.has(spec.id),
      collapsed: layout.collapsed[spec.id] ?? false,
      lockedBodyPx: spec.lockedBodyPx ?? null
    })),
    layout.grow
  )
  const pairs = scmSashPairs(resolved)
  const growOf = new Map(
    resolved.flatMap((pane) => (pane.mode === 'grow' ? [[pane.id, pane.grow] as const] : []))
  )
  const scale =
    stackHeight === null ? 1 : scmPaneFitScale(resolved, stackHeight, SCM_PANE_MIN_BODY_PX)

  const setVisible = (spec: ScmPaneSpec, visible: boolean): void => {
    if (spec.visible !== undefined) {
      spec.onVisibleChange?.(visible)
      return
    }
    update({ ...layout, hidden: { ...layout.hidden, [spec.id]: !visible } })
  }

  const reveal = (id: ScmPaneId): void => {
    const spec = specs.get(id)
    if (!spec) {
      return
    }
    if (spec.visible === false) {
      spec.onVisibleChange?.(true)
    }
    const shown = spec.visible !== undefined || visibleIds.has(id)
    if (shown && !layout.collapsed[id]) {
      return
    }
    update({
      ...layout,
      collapsed: { ...layout.collapsed, [id]: false },
      hidden: shown ? layout.hidden : { ...layout.hidden, [id]: false }
    })
  }
  const revealRef = useRef(reveal)
  useLayoutEffect(() => {
    revealRef.current = reveal
  })
  useEffect(() => subscribeScmPaneReveal((id) => revealRef.current(id)), [])

  const visibilityItems = panes.map((spec) => {
    const visible = visibleIds.has(spec.id)
    const controlledWithoutHandler = spec.visible !== undefined && !spec.onVisibleChange
    return (
      <DropdownMenuCheckboxItem
        key={spec.id}
        checked={visible}
        // The last visible pane holds the only menu that can bring the others back.
        disabled={controlledWithoutHandler || (visible && resolved.length === 1)}
        onCheckedChange={(checked) => setVisible(spec, checked === true)}
      >
        {spec.title}
      </DropdownMenuCheckboxItem>
    )
  })

  return (
    <div
      ref={stackRef}
      data-scm-pane-stack=""
      className={cn('flex h-full min-h-0 flex-col overflow-hidden', className)}
    >
      {resolved.map((pane, index) => {
        const spec = specs.get(pane.id)
        if (!spec) {
          return null
        }
        const collapsed = pane.mode === 'header'
        const bodyId = `${idPrefix}-${pane.id}`
        const pair = index > 0 ? pairs[index - 1] : null
        return (
          <React.Fragment key={pane.id}>
            {pair ? (
              <ScmPaneSash
                // A new layout key or pair remounts the sash, cancelling a drag in progress.
                key={`${layoutKey}\0${pair.upper}\0${pair.lower}`}
                pair={pair}
                grow={{ upper: growOf.get(pair.upper) ?? 0, lower: growOf.get(pair.lower) ?? 0 }}
                disabled={scale < 1}
                onResize={(grow) =>
                  update({
                    ...layout,
                    grow: { ...layout.grow, [pair.upper]: grow.upper, [pair.lower]: grow.lower }
                  })
                }
                onReset={() => update({ ...layout, grow: {} })}
              />
            ) : null}
            <div
              data-scm-pane-id={pane.id}
              className="group/scm-pane flex min-h-0 flex-col"
              style={paneStyle(pane, scale)}
            >
              <ScmPaneHeader
                title={spec.title}
                description={spec.description}
                collapsed={collapsed}
                bodyId={bodyId}
                first={index === 0}
                actions={spec.actions}
                persistentActions={spec.persistentActions}
                hideActionsUntilRevealed={spec.hideActionsUntilRevealed}
                menu={
                  <>
                    {spec.menu ? (
                      <>
                        {spec.menu}
                        <DropdownMenuSeparator />
                      </>
                    ) : null}
                    {visibilityItems}
                  </>
                }
                onToggleCollapsed={() =>
                  update({ ...layout, collapsed: { ...layout.collapsed, [pane.id]: !collapsed } })
                }
              />
              {/* Collapsed bodies stay mounted so scroll position and selection survive. */}
              <ScmPaneBody
                bodyId={bodyId}
                layoutKey={layoutKey}
                paneId={pane.id}
                collapsed={collapsed}
                managesOwnScroll={spec.managesOwnScroll === true}
              >
                {spec.children}
              </ScmPaneBody>
            </div>
          </React.Fragment>
        )
      })}
    </div>
  )
}
