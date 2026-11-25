import { useCallback, useMemo } from 'react'
import { create } from 'zustand'
import { useAppStore } from '@/store/index'
import {
  loadScmWorkspaceLayout,
  saveScmWorkspaceLayout
} from '@/lib/source-control/scm-view/scm-layout-persistence'
import {
  selectScmPersistKey,
  selectScmScopeKey
} from '@/lib/source-control/scm-view/scm-view-store'
import type { GitContributorScope } from '../../../../../../../../shared/git/contributors/git-contributor'

// Shared by the header switch and every repository's list; keyed by workspace (selectScmScopeKey).
const useChosenScopes = create<{ chosen: Record<string, GitContributorScope> }>(() => ({
  chosen: {}
}))

/**
 * The Contributors view's scope for the active workspace: Current Branch (`head`) unless the
 * workspace chose All Branches. Saved in the workspace's layout once its host is known.
 */
export function useContributorsScope(): [
  GitContributorScope,
  (scope: GitContributorScope) => void
] {
  const scopeKey = useAppStore(selectScmScopeKey)
  const persistKey = useAppStore(selectScmPersistKey)
  const chosen = useChosenScopes((state) => (scopeKey ? state.chosen[scopeKey] : undefined))
  const persisted = useMemo(
    () => (persistKey ? loadScmWorkspaceLayout(persistKey).contributorsScope : undefined),
    [persistKey]
  )
  const setScope = useCallback(
    (scope: GitContributorScope): void => {
      if (scopeKey) {
        useChosenScopes.setState((state) => ({ chosen: { ...state.chosen, [scopeKey]: scope } }))
      }
      if (persistKey) {
        saveScmWorkspaceLayout(persistKey, { contributorsScope: scope })
      }
    },
    [persistKey, scopeKey]
  )
  return [chosen ?? persisted ?? 'head', setScope]
}
