import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { translate } from '@/i18n/i18n'
import { RuntimeRpcDeadlineError } from '@/runtime/rpc/calls/abortable-runtime-environment-call'
import { getConnectionId } from '@/lib/workspace/ownership/connection-context'
import type { FileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import {
  getRuntimeFileSearchRejectedField,
  type RuntimeFileSearchRejectedField
} from '@/runtime/files/search/runtime-file-search-bounds'
import { searchRuntimeFiles } from '@/runtime/files/search/runtime-file-search-client'
import { useAppStore } from '@/store/index'
import type {
  FileSearchActiveRow,
  FileSearchBatchInputs,
  FileSearchError
} from '@/store/slices/editor/types/file-search-worktree-state'
import type { SearchResult } from '../../../../../../shared/file-search/code-search-types'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { sameBatchInputs, type FileSearchRequestSnapshot } from './file-search-request-snapshot'
import { overlayDirtySearchBuffers } from './search-dirty-buffer-results'

const SEARCH_MAX_RESULTS = 2000

export function getTextSearchTimeoutMessage(): string {
  return translate('fileSearch.textTimedOut', 'Search timed out')
}

export function getTextSearchTooLongMessage(field: RuntimeFileSearchRejectedField): string {
  switch (field) {
    case 'includePattern':
      return translate('fileSearch.includePatternTooLong', 'Include pattern is too long')
    case 'excludePattern':
      return translate('fileSearch.excludePatternTooLong', 'Exclude pattern is too long')
    case 'query':
      return translate('fileSearch.textTooLong', 'Search text is too long')
  }
}

export type UpdateSearchState = (updates: {
  query?: string
  error?: FileSearchError | null
  loading?: boolean
  results?: SearchResult | null
  resultOwner?: FileSearchResultOwner | null
  resultInputs?: FileSearchBatchInputs | null
  activeRow?: FileSearchActiveRow | null
}) => void

export async function runFileSearchRuntimeRequest({
  activeWorktreeId,
  worktreePath,
  runtimeEnvironmentId,
  resultOwner,
  snapshot,
  signal,
  canPublish,
  updateActiveSearchState
}: {
  activeWorktreeId: string
  worktreePath: string
  runtimeEnvironmentId: string | null
  resultOwner: FileSearchResultOwner
  snapshot: FileSearchRequestSnapshot
  signal: AbortSignal
  canPublish: () => boolean
  updateActiveSearchState: UpdateSearchState
}): Promise<void> {
  const { query } = snapshot
  try {
    const connectionId = getConnectionId(activeWorktreeId) ?? undefined
    const dispatchRejectedField = getRuntimeFileSearchRejectedField({
      query,
      includePattern: snapshot.includePattern || undefined,
      excludePattern: snapshot.excludePattern || undefined
    })
    if (dispatchRejectedField) {
      if (canPublish()) {
        updateActiveSearchState({
          error: {
            kind: 'input-limit',
            message: getTextSearchTooLongMessage(dispatchRejectedField)
          },
          results: null,
          resultOwner: null
        })
      }
      return
    }
    const results = await searchRuntimeFiles(
      {
        target: runtimeTargetForOwnerEnvironment(runtimeEnvironmentId),
        worktreeId: activeWorktreeId,
        worktreePath,
        connectionId
      },
      {
        query,
        rootPath: worktreePath,
        caseSensitive: snapshot.caseSensitive,
        wholeWord: snapshot.wholeWord,
        useRegex: snapshot.useRegex,
        includePattern: snapshot.includePattern || undefined,
        excludePattern: snapshot.excludePattern || undefined,
        maxResults: SEARCH_MAX_RESULTS
      },
      signal
    )
    if (canPublish()) {
      const previous = useAppStore.getState().fileSearchStateByWorktree[activeWorktreeId]
      updateActiveSearchState({
        results: overlayDirtySearchBuffers(results, resultOwner, {
          ...snapshot,
          maxResults: SEARCH_MAX_RESULTS
        }),
        resultOwner,
        resultInputs: snapshot,
        // A new query or option set starts F4 and the selection from the top.
        ...(sameBatchInputs(previous?.resultInputs, snapshot) ? {} : { activeRow: null })
      })
    }
  } catch (err) {
    if (signal.aborted) {
      return
    }
    const timedOut = err instanceof RuntimeRpcDeadlineError
    if (!timedOut) {
      console.error('Search failed:', err)
    }
    if (canPublish()) {
      updateActiveSearchState({
        results: null,
        error: timedOut
          ? { kind: 'deadline', message: getTextSearchTimeoutMessage() }
          : (readIpcErrorDetail(err) ??
            translate('fileSearch.failed', 'Search failed. Try again.')),
        resultOwner
      })
    }
  }
}
