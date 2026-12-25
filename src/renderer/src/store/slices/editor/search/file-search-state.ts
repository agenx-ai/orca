import type { FileSearchWorktreeState } from '../types/file-search-worktree-state'
import {
  readPersistedFileSearchFields,
  type FileSearchPersistenceScope
} from './file-search-persistence'

const DEFAULT_FILE_SEARCH_STATE = {
  query: '',
  caseSensitive: false,
  wholeWord: false,
  useRegex: false,
  includePattern: '',
  excludePattern: '',
  replaceText: '',
  preserveCase: false,
  replaceOpen: false,
  activeRow: null,
  results: null,
  resultOwner: null,
  loading: false,
  error: null,
  collapsedFiles: new Set<string>()
} satisfies Omit<FileSearchWorktreeState, 'seedRequestId' | 'focusRequestId'>

/** A worktree's first search state starts from the inputs it had in this profile before the last restart. */
export function defaultFileSearchState(
  scope?: FileSearchPersistenceScope
): FileSearchWorktreeState {
  return {
    ...DEFAULT_FILE_SEARCH_STATE,
    ...readPersistedFileSearchFields(scope),
    collapsedFiles: new Set<string>()
  }
}
