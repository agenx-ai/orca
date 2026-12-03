import { useState } from 'react'
import {
  loadScmDefaultView,
  loadScmViewsFilesLayout,
  loadScmWorkspaceLayout,
  saveScmDefaultView,
  saveScmViewsFilesLayout,
  saveScmWorkspaceLayout,
  type ScmViewsLayout
} from '@/lib/source-control/scm-view/scm-layout-persistence'
import type { ScmViewsFilesLayout } from '@/lib/source-control/scm-view/scm-views-files-layout'
import { DEFAULT_SCM_VIEW_ID, isScmViewId, type ScmViewId } from './scm-view-registry'

type Stored = { scopeKey: string | null; persistKey: string | null; layout: ScmViewsLayout }

function loadViews(scopeKey: string | null, persistKey: string | null): Stored {
  return {
    scopeKey,
    persistKey,
    layout: persistKey ? (loadScmWorkspaceLayout(persistKey).views ?? {}) : {}
  }
}

function readDefaultView(): ScmViewId {
  const stored = loadScmDefaultView()
  return isScmViewId(stored) ? stored : DEFAULT_SCM_VIEW_ID
}

export type ScmViewsState = {
  viewId: ScmViewId
  defaultViewId: ScmViewId
  filesLayout: ScmViewsFilesLayout
  selectView: (id: ScmViewId) => void
  setAsDefault: (id: ScmViewId) => void
  setFilesLayout: (layout: ScmViewsFilesLayout) => void
}

/**
 * The views pane's current view, saved per workspace. Until the workspace's host is known
 * (`persistKey` null) it lasts only while that workspace (`scopeKey`) stays open.
 * A workspace that never picked a view shows the device-wide default.
 */
export function useScmViewsState(
  scopeKey: string | null,
  persistKey: string | null
): ScmViewsState {
  const [stored, setStored] = useState(() => loadViews(scopeKey, persistKey))
  const [defaultViewId, setDefaultViewId] = useState(readDefaultView)
  const [filesLayout, setFilesLayoutState] = useState(loadScmViewsFilesLayout)
  let layout = stored.layout
  if (stored.scopeKey !== scopeKey || stored.persistKey !== persistKey) {
    const next = loadViews(scopeKey, persistKey)
    layout = next.layout
    setStored(next)
  }
  const update = (patch: ScmViewsLayout): void => {
    const next = { ...layout, ...patch }
    setStored({ scopeKey, persistKey, layout: next })
    if (persistKey) {
      saveScmWorkspaceLayout(persistKey, { views: next })
    }
  }
  return {
    viewId: isScmViewId(layout.current) ? layout.current : defaultViewId,
    defaultViewId,
    filesLayout,
    selectView: (id) => update({ current: id }),
    setAsDefault: (id) => {
      setDefaultViewId(id)
      saveScmDefaultView(id)
    },
    setFilesLayout: (next) => {
      setFilesLayoutState(next)
      saveScmViewsFilesLayout(next)
    }
  }
}
