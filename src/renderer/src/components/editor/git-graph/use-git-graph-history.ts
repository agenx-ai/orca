import { useEffect } from 'react'
import { useStore } from 'zustand'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useGitGraphScope } from '@/lib/source-control/graph/git-graph-tab'
import { gitGraphHistoryForTab } from './git-graph-tab-controllers'
import { readGitGraphFilter, writeGitGraphFilter } from './git-graph-filter-state'
import type {
  GitHistoryRefs,
  GitHistoryResult
} from '../../../../../shared/git/history/git-history-types'

export function gitGraphFilterSupported(result?: GitHistoryResult): boolean | undefined {
  return result ? result.refs !== undefined : undefined
}

export function useGitGraphHistory(worktreeId: string, tabId: string) {
  const controller = gitGraphHistoryForTab(worktreeId, tabId)
  const host = controller.executionHostId
  const filter = useAppStoreKey('gitGraphFiltersByWorktree', (gitGraphFiltersByWorktree) =>
    readGitGraphFilter(gitGraphFiltersByWorktree, worktreeId, host)
  )
  const hostScope = useGitGraphScope(worktreeId, host)
  const view = useStore(controller.view)
  useEffect(() => controller.attach(), [controller])

  return {
    ...view,
    filter,
    // Like the controller: no host, no routing to whichever copy is active.
    scope: host ? hostScope : null,
    controller,
    changeFilter: (refs: GitHistoryRefs) =>
      writeGitGraphFilter(worktreeId, host, Array.isArray(refs) ? [...new Set(refs)].sort() : refs),
    refresh: controller.refresh,
    loadMore: controller.loadMore,
    reveal: controller.reveal
  }
}
