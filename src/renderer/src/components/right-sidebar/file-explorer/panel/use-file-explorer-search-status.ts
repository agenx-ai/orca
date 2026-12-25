import { useAppStoreKey } from '@/store/use-app-store-keys'

export function useFileExplorerSearchStatus(activeWorktreeId: string | null): {
  searchActive: boolean
  hasPendingSearchTrigger: boolean
  hasActiveSearchFilters: boolean
} {
  // Search results cover the tree; treat that like the old search view so hidden tree work pauses.
  const searchActive = useAppStoreKey('fileSearchStateByWorktree', (fileSearchStateByWorktree) =>
    activeWorktreeId ? fileSearchStateByWorktree[activeWorktreeId]?.active === true : false
  )
  const hasPendingSearchTrigger = useAppStoreKey(
    'fileSearchStateByWorktree',
    (fileSearchStateByWorktree) => {
      const state = activeWorktreeId ? fileSearchStateByWorktree[activeWorktreeId] : undefined
      return state?.seedRequestId !== undefined || state?.focusRequestId !== undefined
    }
  )
  const hasActiveSearchFilters = useAppStoreKey(
    'fileSearchStateByWorktree',
    (fileSearchStateByWorktree) => {
      const state = activeWorktreeId ? fileSearchStateByWorktree[activeWorktreeId] : undefined
      return Boolean(state?.includePattern.trim() || state?.excludePattern.trim())
    }
  )
  return { searchActive, hasPendingSearchTrigger, hasActiveSearchFilters }
}
