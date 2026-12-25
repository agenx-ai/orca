import { useAppStore } from '@/store'
import { composeWorktreeHostIdentity } from '../../../../../shared/worktree/host-qualified-identity'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type {
  GitHistoryRefs,
  GitHistoryResult
} from '../../../../../shared/git/history/git-history-types'

type GitGraphFilters = Record<string, GitHistoryRefs> | undefined

/** One worktree id can be listed on several hosts; each host's graph keeps its own filter. */
export function gitGraphFilterKey(
  worktreeId: string,
  executionHostId: ExecutionHostId | undefined
): string {
  return executionHostId ? composeWorktreeHostIdentity(executionHostId, worktreeId) : worktreeId
}

/** A filter saved before keys carried hosts stays under the bare worktree id until the host sets its own. */
export function readGitGraphFilter(
  filters: GitGraphFilters,
  worktreeId: string,
  executionHostId: ExecutionHostId | undefined
): GitHistoryRefs {
  return filters?.[gitGraphFilterKey(worktreeId, executionHostId)] ?? filters?.[worktreeId] ?? 'all'
}

export function writeGitGraphFilter(
  worktreeId: string,
  executionHostId: ExecutionHostId | undefined,
  refs: GitHistoryRefs
): void {
  useAppStore.setState((state) => ({
    gitGraphFiltersByWorktree: {
      ...state.gitGraphFiltersByWorktree,
      [gitGraphFilterKey(worktreeId, executionHostId)]: refs
    }
  }))
}

/** Drops branches the host no longer has from the filter that requested them. */
export function adoptResolvedGitGraphFilter(
  worktreeId: string,
  executionHostId: ExecutionHostId | undefined,
  filter: GitHistoryRefs,
  result: GitHistoryResult | undefined
): void {
  const refs = result?.resolvedRefs
  if (Array.isArray(filter) && refs && JSON.stringify(filter) !== JSON.stringify(refs)) {
    writeGitGraphFilter(worktreeId, executionHostId, refs.length ? refs : 'head')
  }
}
