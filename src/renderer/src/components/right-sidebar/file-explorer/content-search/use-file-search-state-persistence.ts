import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import type { FileSearchWorktreeState } from '@/store/slices/editor/types/file-search-worktree-state'
import { writePersistedFileSearchFields } from '@/store/slices/editor/search/file-search-persistence'

/** Restores a worktree's search inputs on first show and saves them as they change, per Orca profile. */
export function useFileSearchStatePersistence(
  worktreeId: string | null,
  searchState: FileSearchWorktreeState | null | undefined
): void {
  const profileId = useAppStore((s) => s.activeOrcaProfileId)
  // Declared before useFileSearchScope so its first run sees the restored query and searches.
  useEffect(() => {
    const state = useAppStore.getState()
    if (worktreeId && profileId && !state.fileSearchStateByWorktree[worktreeId]) {
      state.updateFileSearchState(worktreeId, {})
    }
  }, [profileId, worktreeId])

  const hydrated = Boolean(searchState)
  const query = searchState?.query ?? ''
  const caseSensitive = searchState?.caseSensitive ?? false
  const wholeWord = searchState?.wholeWord ?? false
  const useRegex = searchState?.useRegex ?? false
  const includePattern = searchState?.includePattern ?? ''
  const excludePattern = searchState?.excludePattern ?? ''
  const replaceText = searchState?.replaceText ?? ''
  const preserveCase = searchState?.preserveCase ?? false
  const replaceOpen = searchState?.replaceOpen ?? false
  useEffect(() => {
    if (!worktreeId || !hydrated || !profileId) {
      return
    }
    writePersistedFileSearchFields(
      { profileId, worktreeId },
      {
        query,
        caseSensitive,
        wholeWord,
        useRegex,
        includePattern,
        excludePattern,
        replaceText,
        preserveCase,
        replaceOpen
      }
    )
  }, [
    profileId,
    worktreeId,
    hydrated,
    query,
    caseSensitive,
    wholeWord,
    useRegex,
    includePattern,
    excludePattern,
    replaceText,
    preserveCase,
    replaceOpen
  ])
}
