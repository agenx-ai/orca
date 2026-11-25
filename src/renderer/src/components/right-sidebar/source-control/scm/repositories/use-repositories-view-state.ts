import { useState } from 'react'
import {
  loadScmWorkspaceLayout,
  saveScmWorkspaceLayout,
  type ScmRepoSort
} from '@/lib/source-control/scm-view/scm-layout-persistence'

/** VS Code's scm.repositories.visible default. */
export const DEFAULT_REPOSITORIES_VISIBLE = 10

type View = { key: string | null; sort: ScmRepoSort; visibleRows: number }

function loadView(key: string | null): View {
  const layout = key ? loadScmWorkspaceLayout(key) : {}
  return {
    key,
    sort: layout.repoSort ?? 'discovery',
    visibleRows: layout.repositoriesVisible ?? DEFAULT_REPOSITORIES_VISIBLE
  }
}

/** Sort order and fitted row count, saved per workspace (session only until its host is known). */
export function useRepositoriesViewState(persistKey: string | null): {
  sort: ScmRepoSort
  visibleRows: number
  setSort: (sort: ScmRepoSort) => void
  setVisibleRows: (rows: number) => void
} {
  const [stored, setStored] = useState(() => loadView(persistKey))
  let view = stored
  if (stored.key !== persistKey) {
    view = loadView(persistKey)
    setStored(view)
  }
  return {
    sort: view.sort,
    visibleRows: view.visibleRows,
    setSort: (sort) => {
      setStored({ ...view, sort })
      if (persistKey) {
        saveScmWorkspaceLayout(persistKey, { repoSort: sort })
      }
    },
    setVisibleRows: (visibleRows) => {
      setStored({ ...view, visibleRows })
      if (persistKey) {
        saveScmWorkspaceLayout(persistKey, { repositoriesVisible: visibleRows })
      }
    }
  }
}
