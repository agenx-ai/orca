import type { SearchResult } from '../../../../../../shared/file-search/code-search-types'
import type { FileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'

/** The selected results row: a file row when `matchIndex` is null. */
export type FileSearchActiveRow = { filePath: string; matchIndex: number | null }

/** The inputs that produced `results`; replace is allowed only while the fields still equal them. */
export type FileSearchBatchInputs = {
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  useRegex: boolean
  includePattern: string
  excludePattern: string
}

export type FileSearchWorktreeState = {
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  useRegex: boolean
  includePattern: string
  excludePattern: string
  replaceText: string
  preserveCase: boolean
  replaceOpen: boolean
  activeRow: FileSearchActiveRow | null
  results: SearchResult | null
  resultOwner: FileSearchResultOwner | null
  resultInputs?: FileSearchBatchInputs | null
  error?: string | null
  loading: boolean
  collapsedFiles: Set<string>
  seedRequestId?: number
  focusRequestId?: number
}
