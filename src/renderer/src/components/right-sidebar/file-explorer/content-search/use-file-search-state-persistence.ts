import { useEffect } from 'react'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { FileSearchWorktreeState } from '@/store/slices/editor/types/file-search-worktree-state'
import { writePersistedFileSearchFields } from '@/store/slices/editor/search/file-search-persistence'

/** Restores a worktree's search inputs on first show and saves them as they change, per Orca profile. */
export function useFileSearchStatePersistence(
  worktreeId: string | null,
  searchState: FileSearchWorktreeState | null | undefined,
  liveQuery?: string
): void {
  const profileId = useAppStoreKey('activeOrcaProfileId')
  const hydrated = Boolean(searchState)
  // Why: a filename-only draft is never written to searchState.query, but the query box still persists.
  const query = liveQuery || (searchState?.query ?? '')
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
