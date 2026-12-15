import { useAppStore } from '@/store/index'
import { isFileSearchResultOwnerCurrent } from '@/lib/files/search/file-search-result-owner'
import {
  getExecutionHostIdForWorktree,
  runtimeEnvironmentIdOrLocalUnlessTwin
} from '@/lib/workspace/ownership/worktree-runtime-owner'
import { openMatchResult } from './search-match-open'
import { stepSearchMatch } from './search-result-navigation'

const revealRafRef: React.RefObject<number | null> = { current: null }
const revealInnerRafRef: React.RefObject<number | null> = { current: null }

/** F4 / Shift+F4: select and open the next or previous match of the active workspace's search; false without results. */
export function navigateActiveFileSearchMatch(direction: 1 | -1): boolean {
  const state = useAppStore.getState()
  const worktreeId = state.activeWorktreeId
  const search = worktreeId ? state.fileSearchStateByWorktree[worktreeId] : undefined
  if (
    !worktreeId ||
    !search?.results ||
    search.active === false ||
    search.loading ||
    !search.query.trim()
  ) {
    return false
  }
  const worktreePath =
    state.getKnownWorktreeById(worktreeId, state.activeWorkspaceExecutionHostId ?? undefined)
      ?.path ?? null
  if (
    !isFileSearchResultOwnerCurrent(
      search.resultOwner,
      worktreeId,
      worktreePath,
      runtimeEnvironmentIdOrLocalUnlessTwin(state, worktreeId),
      getExecutionHostIdForWorktree(state, worktreeId)
    )
  ) {
    return false
  }
  const position = stepSearchMatch(search.results, search.activeRow, direction)
  if (!position) {
    return false
  }
  const fileResult = search.results.files[position.fileIndex]
  const collapsedFiles = new Set(search.collapsedFiles)
  // Like VS Code, stepping into a collapsed file expands it.
  const expanded = collapsedFiles.delete(fileResult.filePath)
  state.updateFileSearchState(worktreeId, {
    activeRow: { filePath: fileResult.filePath, matchIndex: position.matchIndex },
    ...(expanded ? { collapsedFiles } : {})
  })
  openMatchResult({
    resultOwner: search.resultOwner,
    fileResult,
    match: fileResult.matches[position.matchIndex],
    openFile: state.openFile,
    setMarkdownViewMode: state.setMarkdownViewMode,
    setPendingEditorReveal: state.setPendingEditorReveal,
    revealRafRef,
    revealInnerRafRef
  })
  return true
}
